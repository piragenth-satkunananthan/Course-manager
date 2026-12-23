package dev.piragenth.coursemanager.ui.settings

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.reminders.PhoneReminders

/** Why the app wants to show notifications, before Android asks: once after each sign-in. Back means "Not now". */
@Composable
fun ReminderQuestion(reminders: PhoneReminders) {
    val state by reminders.state.collectAsStateWithLifecycle()
    val askAndroid = rememberAskAndroid(reminders)
    if (state?.run { on && !asked } != true) return
    AlertDialog(
        onDismissRequest = { reminders.answered(false) },
        title = { Text(stringResource(R.string.reminders_ask)) },
        text = { Text(stringResource(R.string.reminders_ask_text), Modifier.verticalScroll(rememberScrollState())) },
        dismissButton = { TextButton({ reminders.answered(false) }) { Text(stringResource(R.string.not_now)) } },
        confirmButton = {
            TextButton({
                reminders.answered(true)
                askAndroid()
            }) { Text(stringResource(R.string.reminders_continue)) }
        },
    )
}

/** Android's own question, when it is needed. [onRefused] when Android still doesn't show the reminders after it. */
@Composable
fun rememberAskAndroid(reminders: PhoneReminders, onRefused: () -> Unit = {}): () -> Unit {
    val launcher = rememberLauncherForActivityResult(RequestPermission()) {
        if (!reminders.allowed) onRefused()
        reminders.opened()
    }
    return { if (!reminders.allowed) launcher.launch(Manifest.permission.POST_NOTIFICATIONS) }
}
