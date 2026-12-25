package studio.health.bridge

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.HealthConnectFeatures
import androidx.health.connect.client.permission.HealthPermission
import androidx.work.*
import kotlinx.coroutines.CancellationException
import java.util.concurrent.TimeUnit

object SyncSchedule {
    val intervals = listOf(1L, 5L, 15L, 30L, 60L, 120L, 360L)
    const val workName = "health-studio-sync"
    const val backgroundPermission = HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND

    fun backgroundAvailable(context: Context): Boolean = runCatching {
        HealthConnectClient.getSdkStatus(context) == HealthConnectClient.SDK_AVAILABLE &&
            HealthConnectClient.getOrCreate(context).features.getFeatureStatus(
                HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_IN_BACKGROUND
            ) == HealthConnectFeatures.FEATURE_STATUS_AVAILABLE
    }.getOrDefault(false)

    fun schedule(context: Context, minutes: Long) {
        val request = PeriodicWorkRequestBuilder<HealthSyncWorker>(minutes, TimeUnit.MINUTES)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(workName, ExistingPeriodicWorkPolicy.UPDATE, request)
    }

    fun cancel(context: Context) {
        WorkManager.getInstance(context).cancelUniqueWork(workName)
    }
}

class HealthSyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val prefs = applicationContext.getSharedPreferences("settings", 0)
        if (!prefs.getBoolean("background", false)) return Result.success()
        return try {
            check(SyncSchedule.backgroundAvailable(applicationContext)) { "Фоновое чтение недоступно" }
            val client = HealthConnectClient.getOrCreate(applicationContext)
            check(client.permissionController.getGrantedPermissions().contains(SyncSchedule.backgroundPermission)) {
                "Нет разрешения на фоновое чтение"
            }
            SyncRepository.sync(applicationContext, prefs.getString("address", "").orEmpty(), prefs.getString("token", "").orEmpty())
            Result.success()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            prefs.edit().putString("lastError", SyncRepository.errorText(e)).apply()
            Result.success()
        }
    }
}
