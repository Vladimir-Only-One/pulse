package studio.health.bridge

import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.*
import androidx.health.connect.client.request.AggregateGroupByDurationRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.time.*

object SyncRepository {
    val permissions = setOf(
        HealthPermission.getReadPermission(StepsRecord::class),
        HealthPermission.getReadPermission(ActiveCaloriesBurnedRecord::class),
        HealthPermission.getReadPermission(HeartRateRecord::class)
    )
    val oxygenPermission = HealthPermission.getReadPermission(OxygenSaturationRecord::class)
    val requestedPermissions = permissions + oxygenPermission
    private val lock = Mutex()

    suspend fun sync(context: android.content.Context, base: String, secret: String, recentOnly: Boolean = false): Int = lock.withLock {
        val settings = context.getSharedPreferences("settings", 0)
        val nextRead = settings.getLong("nextHealthRead", 0L)
        if (System.currentTimeMillis() < nextRead) {
            error("Health Connect: следующая попытка после " + java.text.DateFormat.getDateTimeInstance().format(java.util.Date(nextRead)))
        }
        require(base.startsWith("http://") || base.startsWith("https://")) { "Укажи адрес сервера" }
        require(secret.isNotBlank()) { "Укажи код доступа" }
        check(HealthConnectClient.getSdkStatus(context) == HealthConnectClient.SDK_AVAILABLE) { "Health Connect недоступен" }
        val client = HealthConnectClient.getOrCreate(context)
        check(client.permissionController.getGrantedPermissions().containsAll(permissions)) { "Сначала разреши чтение" }
        withContext(Dispatchers.IO) {
            val prefs = context.getSharedPreferences("settings", 0)
            val token = if (secret.length == 6 && secret.all { it.isDigit() }) exchangePin(base, secret) else secret
            val days = try {
                readDays(client, recentOnly, client.permissionController.getGrantedPermissions().contains(oxygenPermission)).also {
                    settings.edit().remove("nextHealthRead").remove("quotaFailures").apply()
                }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                if (isQuotaError(e)) {
                    val failures = (settings.getInt("quotaFailures", 0) + 1).coerceAtMost(7)
                    val delayMs = (30L * 60_000L * (1L shl (failures - 1))).coerceAtMost(24L * 60 * 60_000)
                    settings.edit().putInt("quotaFailures", failures)
                        .putLong("nextHealthRead", System.currentTimeMillis() + delayMs).apply()
                }
                throw e
            }
            val connection = URL("$base/api/days").openConnection() as HttpURLConnection
            try {
                connection.requestMethod = "POST"
                connection.connectTimeout = 10000
                connection.readTimeout = 15000
                connection.instanceFollowRedirects = false
                connection.doOutput = true
                connection.setRequestProperty("Authorization", "Bearer $token")
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(days.toString().toByteArray(Charsets.UTF_8)) }
                check(connection.responseCode in 200..299) { "Сервер ответил ${connection.responseCode}" }
                prefs.edit().putString("address", base).putString("token", token)
                    .putLong("lastSuccess", System.currentTimeMillis()).putString("lastError", "").apply()
                days.length()
            } finally { connection.disconnect() }
        }
    }

    private fun isQuotaError(e: Throwable): Boolean = generateSequence(e) { it.cause }
        .take(8).any { it.message?.let { message ->
            message.contains("quota", ignoreCase = true) || message.contains("rate limit", ignoreCase = true)
        } == true }

    fun errorText(e: Exception): String = if (isQuotaError(e))
        "Health Connect ограничил запросы. Повторная попытка будет после паузы."
    else "Ошибка: ${e.message ?: "проверь соединение"}"
    private fun exchangePin(base: String, pin: String): String {
        val connection = URL("$base/api/pair").openConnection() as HttpURLConnection
        try {
            connection.requestMethod = "POST"
            connection.connectTimeout = 10000
            connection.readTimeout = 10000
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json")
            val payload = JSONObject().put("code", pin).toString().toByteArray(Charsets.UTF_8)
            connection.outputStream.use { it.write(payload) }
            val response = connection.responseCode
            val stream = if (response in 200..299) connection.inputStream else connection.errorStream
            val body = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            if (response !in 200..299) {
                val message = runCatching { JSONObject(body).optString("error") }.getOrNull()
                error(message?.takeIf { it.isNotBlank() } ?: "Сервер ответил $response")
            }
            return JSONObject(body).getString("token")
        } finally { connection.disconnect() }
    }

    private suspend fun readDays(client: HealthConnectClient, recentOnly: Boolean, readOxygen: Boolean): JSONArray {
        val zone = ZoneId.systemDefault()
        val today = LocalDate.now(zone)
        val first = today.minusDays(if (recentOnly) 0 else 3)
        val endDate = today.plusDays(1)
        val buckets = client.aggregateGroupByDuration(AggregateGroupByDurationRequest(
            metrics = setOf(StepsRecord.COUNT_TOTAL,
                ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL, HeartRateRecord.BPM_AVG),
            timeRangeFilter = TimeRangeFilter.between(
                first.atStartOfDay(zone).toInstant(), endDate.atStartOfDay(zone).toInstant()
            ),
            timeRangeSlicer = Duration.ofHours(1)
        ))
        val stepsByDate = mutableMapOf<LocalDate, Long>()
        val caloriesByDate = mutableMapOf<LocalDate, Double>()
        val hearts = mutableMapOf<LocalDate, JSONArray>()
        val samples = mutableMapOf<LocalDate, MutableList<Pair<Instant, Long>>>()
        var pageToken: String? = null
        val seenTokens = mutableSetOf<String>()
        do {
            val page = client.readRecords(ReadRecordsRequest(
                recordType = HeartRateRecord::class,
                timeRangeFilter = TimeRangeFilter.between(first.atStartOfDay(zone).toInstant(), endDate.atStartOfDay(zone).toInstant()),
                pageToken = pageToken
            ))
            for (record in page.records) for (sample in record.samples) {
                val date = sample.time.atZone(zone).toLocalDate()
                if (!date.isBefore(first) && !date.isAfter(today) && sample.beatsPerMinute in 20..250) {
                    samples.getOrPut(date) { mutableListOf() }.add(sample.time to sample.beatsPerMinute)
                }
            }
            pageToken = page.pageToken?.takeIf { it.isNotEmpty() }
            if (pageToken != null && !seenTokens.add(pageToken)) {
                error("Health Connect повторил токен страницы. Чтение остановлено.")
            }
        } while (!pageToken.isNullOrEmpty())
        val oxygen = mutableMapOf<LocalDate, JSONArray>()
        if (readOxygen) {
            var oxygenToken: String? = null
            val oxygenTokens = mutableSetOf<String>()
            do {
                val page = client.readRecords(ReadRecordsRequest(
                    recordType = OxygenSaturationRecord::class,
                    timeRangeFilter = TimeRangeFilter.between(first.atStartOfDay(zone).toInstant(), endDate.atStartOfDay(zone).toInstant()),
                    pageToken = oxygenToken
                ))
                for (record in page.records) {
                    val date = record.time.atZone(zone).toLocalDate()
                    val value = record.percentage.value
                    if (!date.isBefore(first) && !date.isAfter(today) && value in 0.0..100.0)
                        oxygen.getOrPut(date) { JSONArray() }.put(JSONObject().put("time", record.time.toString()).put("percent", value))
                }
                oxygenToken = page.pageToken?.takeIf { it.isNotEmpty() }
                if (oxygenToken != null && !oxygenTokens.add(oxygenToken)) error("Health Connect повторил токен страницы кислорода")
            } while (!oxygenToken.isNullOrEmpty())
        }
        for (bucket in buckets) {
            val date = bucket.startTime.atZone(zone).toLocalDate()
            val totals = bucket.result
            totals[StepsRecord.COUNT_TOTAL]?.let { stepsByDate[date] = (stepsByDate[date] ?: 0L) + it }
            totals[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.inKilocalories?.let {
                caloriesByDate[date] = (caloriesByDate[date] ?: 0.0) + it
            }
            totals[HeartRateRecord.BPM_AVG]?.let { bpm ->
                if (bpm in 20..250) hearts.getOrPut(date) { JSONArray() }
                    .put(JSONObject().put("time", bucket.startTime.toString()).put("bpm", bpm))
            }
        }
        val result = JSONArray()
        for (offset in (if (recentOnly) 0 else 3) downTo 0) {
            val date = today.minusDays(offset.toLong())
            val heart = hearts[date] ?: JSONArray()
            val steps = stepsByDate[date]
            val calories = caloriesByDate[date]
            if (steps != null || calories != null || heart.length() > 0 || !samples[date].isNullOrEmpty() || (oxygen[date]?.length() ?: 0) > 0) {
                val entry = JSONObject().put("date", date.toString()).put("steps", steps ?: 0L)
                    .put("calories", calories ?: 0.0).put("heart", heart)
                    .put("heartSamples", JSONArray().apply {
                        for ((time, bpm) in samples[date].orEmpty().distinct().sortedBy { it.first }) {
                            put(JSONObject().put("time", time.toString()).put("bpm", bpm))
                        }
                    })
                entry.put("oxygenStatus", if (!readOxygen) "permission_required" else
                    if ((oxygen[date]?.length() ?: 0) > 0) "available" else "empty")
                if (readOxygen) entry.put("oxygenSamples", oxygen[date] ?: JSONArray())
                result.put(entry)
            }
        }
        if (result.length() == 0) error("В Health Connect нет данных за 4 дня")
        return result
    }
}
