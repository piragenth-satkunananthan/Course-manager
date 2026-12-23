package dev.piragenth.coursemanager

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import dev.piragenth.coursemanager.reminders.Taps
import dev.piragenth.coursemanager.reminders.reminderTap
import dev.piragenth.coursemanager.ui.App
import dev.piragenth.coursemanager.ui.theme.AppTheme

class MainActivity : ComponentActivity() {
    private val taps by viewModels<Taps>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) intent.reminderTap()?.let(taps::add)
        val parts = (application as CourseManager).parts
        setContent { AppTheme { App(parts) } }
    }

    /** The app was already open. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.reminderTap()?.let(taps::add)
    }
}
