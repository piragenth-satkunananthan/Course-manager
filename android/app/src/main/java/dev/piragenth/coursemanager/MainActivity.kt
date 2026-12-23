package dev.piragenth.coursemanager

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import dev.piragenth.coursemanager.ui.App
import dev.piragenth.coursemanager.ui.theme.AppTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val parts = (application as CourseManager).parts
        setContent { AppTheme { App(parts) } }
    }
}
