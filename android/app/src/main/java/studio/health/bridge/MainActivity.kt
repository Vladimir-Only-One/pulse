package studio.health.bridge

import android.os.Bundle
import android.view.WindowManager
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.*
import java.text.DateFormat
import java.util.Date

class MainActivity : ComponentActivity() {
    private val prefs by lazy { getSharedPreferences("settings", MODE_PRIVATE) }
    private lateinit var status: TextView
    private lateinit var address: EditText
    private lateinit var code: EditText
    private lateinit var enabled: CheckBox
    private lateinit var interval: Spinner
    private lateinit var syncButton: Button
    private lateinit var availableIntervals: List<Long>
    private lateinit var modeHint: TextView
    private var changing = false
    private var timer: Job? = null
    private var syncing = false
    private var opened = false
    private val request = registerForActivityResult(
        PermissionController.createRequestPermissionResultContract()
    ) { granted ->
        if (granted.contains(SyncSchedule.backgroundPermission) && pendingEnable) {
            setEnabled(true)
        } else if (pendingEnable) {
            setEnabled(false)
            status.text = "Фоновое разрешение не выдано"
        } else {
            status.text = if (granted.containsAll(SyncRepository.permissions)) "Разрешения получены" else "Нужны разрешения на шаги, калории и пульс"
        }
        pendingEnable = false
    }
    private var pendingEnable = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(32, 40, 32, 24)
        }
        fun label(value: String) = TextView(this).apply { text = value; textSize = 17f; layout.addView(this) }
        label("Health Studio Bridge")
        label("Адрес сервера в локальной сети")
        address = EditText(this).apply { hint = "http://192.168.1.10:3000"; setText(prefs.getString("address", "")); setSingleLine() }
        layout.addView(address)
        label("PIN или ключ доступа")
        code = EditText(this).apply {
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
            setText(prefs.getString("token", "")); setSingleLine()
        }
        layout.addView(code)
        val permit = Button(this).apply { text = "Разрешить чтение Health Connect" }
        layout.addView(permit)
        permit.setOnClickListener {
            if (HealthConnectClient.getSdkStatus(this) == HealthConnectClient.SDK_AVAILABLE) request.launch(SyncRepository.requestedPermissions)
            else status.text = "Health Connect недоступен"
        }
        syncButton = Button(this).apply { text = "Синхронизировать 4 дня" }
        layout.addView(syncButton)
        syncButton.setOnClickListener { syncNow() }
        availableIntervals = SyncSchedule.intervals
        label("Период передачи на сервер")
        interval = Spinner(this).apply {
            adapter = ArrayAdapter(this@MainActivity, android.R.layout.simple_spinner_dropdown_item,
                availableIntervals.map { when (it) {
                    60L -> "1 час"; 120L -> "2 часа"; 360L -> "6 часов"; else -> "$it мин."
                } })
            setSelection(availableIntervals.indexOf(prefs.getLong("interval", 60L)).let { if (it < 0) availableIntervals.indexOf(60L) else it })
        }
        layout.addView(interval)
        enabled = CheckBox(this).apply {
            text = "Автоматическая передача"
            isChecked = prefs.getBoolean("enabled", false)
        }
        layout.addView(enabled)
        modeHint = label("")
        updateModeHint()
        status = label("Ожидание синхронизации")
        showLastStatus()
        enabled.setOnCheckedChangeListener { _, checked ->
            if (!changing) {
                if (!checked) setEnabled(false)
                else if (prefs.getString("token", "").isNullOrBlank()) {
                    setEnabled(false)
                    status.text = "Сначала выполни синхронизацию с сервером"
                } else if (!visibleMode()) {
                    lifecycleScope.launch {
                        try {
                            val granted = HealthConnectClient.getOrCreate(this@MainActivity).permissionController.getGrantedPermissions()
                            if (granted.contains(SyncSchedule.backgroundPermission)) setEnabled(true)
                            else {
                                pendingEnable = true
                                request.launch(SyncRepository.requestedPermissions + SyncSchedule.backgroundPermission)
                            }
                        } catch (e: Exception) {
                            pendingEnable = false
                            setEnabled(false)
                            status.text = SyncRepository.errorText(e)
                        }
                    }
                } else setEnabled(true)
            }
        }
        interval.onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: android.widget.AdapterView<*>?) {}
            override fun onItemSelected(parent: android.widget.AdapterView<*>?, view: android.view.View?, position: Int, id: Long) {
                val minutes = availableIntervals[position]
                if (prefs.getLong("interval", 60L) != minutes) {
                    val wasVisible = visibleMode()
                    prefs.edit().putLong("interval", minutes).apply()
                    updateModeHint()
                    if (enabled.isChecked && wasVisible != visibleMode()) {
                        setEnabled(false)
                        status.text = "Режим изменён. Включи автоматическую передачу снова."
                    } else if (enabled.isChecked) configure()
                }
            }
        }
        setContentView(ScrollView(this).apply { addView(layout) })
    }

    private fun visibleMode(): Boolean =
        prefs.getLong("interval", 60L) < 15L || !SyncSchedule.backgroundAvailable(this)

    private fun updateModeHint() {
        modeHint.text = if (visibleMode())
            "Передача при открытом посреднике. Экран останется включённым. Частые запросы могут ограничиваться Health Connect."
        else "Фоновая передача с разрешением Health Connect. Android может откладывать задания."
    }

    private fun setEnabled(value: Boolean) {
        changing = true
        enabled.isChecked = value
        changing = false
        prefs.edit().putBoolean("enabled", value).apply()
        configure()
    }

    private fun configure() {
        val active = enabled.isChecked
        val background = !visibleMode()
        prefs.edit().putBoolean("background", active && background).apply()
        timer?.cancel()
        if (active && background) {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            SyncSchedule.schedule(this, prefs.getLong("interval", 60L))
            status.text = "Фоновая передача включена"
        } else {
            SyncSchedule.cancel(this)
            if (active) {
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                startVisibleTimer()
                status.text = "Автопередача включена, пока посредник открыт"
            } else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    private fun startVisibleTimer() {
        timer?.cancel()
        timer = lifecycleScope.launch {
            while (isActive) {
                delay(prefs.getLong("interval", 60L) * 60_000L)
                syncNow(recentOnly = true)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        if (!::enabled.isInitialized) return
        if (!syncing) showLastStatus()
        if (enabled.isChecked && !prefs.getBoolean("background", false)) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            startVisibleTimer()
        }
        if (!opened) {
            opened = true
            if (prefs.getString("token", "").isNullOrBlank().not()) syncNow()
        }
    }

    override fun onPause() {
        timer?.cancel()
        super.onPause()
    }

    private fun showLastStatus() {
        val error = prefs.getString("lastError", "").orEmpty()
        val time = prefs.getLong("lastSuccess", 0)
        status.text = when {
            error.isNotBlank() -> error
            time > 0 -> "Последняя передача: " + DateFormat.getDateTimeInstance().format(Date(time))
            else -> "Ожидание синхронизации"
        }
    }

    private fun syncNow(recentOnly: Boolean = false) {
        if (syncing) return
        val base = address.text.toString().trim().trimEnd('/')
        val secret = code.text.toString().trim()
        if (base.isBlank() || secret.isBlank()) {
            status.text = "Укажи адрес и код доступа"; return
        }
        syncing = true
        syncButton.isEnabled = false
        status.text = "Чтение данных…"
        lifecycleScope.launch {
            try {
                val days = SyncRepository.sync(this@MainActivity, base, secret, recentOnly)
                code.setText(prefs.getString("token", ""))
                status.text = "Готово. Передано дней: " + days
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val message = SyncRepository.errorText(e)
                prefs.edit().putString("lastError", message).apply()
                status.text = message
            } finally {
                syncing = false
                syncButton.isEnabled = true
            }
        }
    }
}
