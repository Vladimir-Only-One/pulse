package studio.health.bridge

import android.app.Activity
import android.os.Bundle
import android.widget.TextView

class RationaleActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(TextView(this).apply {
            setPadding(32, 48, 32, 32)
            textSize = 18f
            text = "Health Studio Bridge читает шаги, активные калории и пульс из Health Connect. " +
                "По нажатию кнопки данные за последние 4 дня отправляются на указанный вами сервер. " +
                "Разрешения можно отозвать в Health Connect."
        })
    }
}
