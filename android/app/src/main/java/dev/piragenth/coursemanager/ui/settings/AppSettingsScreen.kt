package dev.piragenth.coursemanager.ui.settings

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.piragenth.coursemanager.BuildConfig
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.reminders.PhoneReminders
import dev.piragenth.coursemanager.reminders.REMINDERS_CHANNEL
import dev.piragenth.coursemanager.reminders.notifications
import dev.piragenth.coursemanager.ui.Notice
import dev.piragenth.coursemanager.ui.NoticeAction
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.openWebsite
import dev.piragenth.coursemanager.ui.theme.Colour

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AppSettingsScreen(model: AppSettingsViewModel, onReminderSettings: () -> Unit, onRecordingSettings: () -> Unit, onBack: () -> Unit) {
    val context = LocalContext.current
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.app_settings), Modifier.semantics { heading() }) },
                navigationIcon = {
                    IconButton(onClick = onBack) { Icon(painterResource(R.drawable.ic_arrow_left), stringResource(R.string.back)) }
                },
            )
        },
    ) { bars ->
        Column(
            Modifier.padding(bars).verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Reminders(model.reminders)
            ActionButton(R.drawable.ic_clock, stringResource(R.string.reminder_settings), onClick = onReminderSettings)
            ActionButton(R.drawable.ic_video, stringResource(R.string.recording_settings), onClick = onRecordingSettings)
            ActionButton(R.drawable.ic_external_link, stringResource(R.string.open_website)) { context.openWebsite() }
            ActionButton(
                R.drawable.ic_log_out,
                stringResource(if (model.pending) R.string.signing_out else R.string.sign_out),
                enabled = !model.pending,
                onClick = model::signOut,
            )
            Text(
                stringResource(R.string.version, BuildConfig.VERSION_NAME),
                color = Colour.MutedForeground.value,
                style = MaterialTheme.typography.bodyMedium,
            )
        }
    }
    if (model.failed) SignOutFailed(model)
}

/** On only when a reminder would really show. */
@Composable
private fun Reminders(reminders: PhoneReminders) {
    val context = LocalContext.current
    val state = reminders.state.collectAsStateWithLifecycle().value ?: return
    var refused by rememberSaveable { mutableStateOf(false) }
    val askAndroid = rememberAskAndroid(reminders, onRefused = { refused = true })
    val on = state.on && state.allowed
    Row(
        Modifier
            .fillMaxWidth()
            .toggleable(on, role = Role.Switch) {
                refused = false
                reminders.switch(it)
                if (it) askAndroid()
            }
            .heightIn(min = 48.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f).padding(end = 16.dp)) {
            Text(stringResource(R.string.phone_reminders))
            Small(stringResource(R.string.phone_reminders_text))
        }
        Switch(on, onCheckedChange = null)
    }
    if (refused && !on) {
        Notice(
            stringResource(R.string.reminders_blocked),
            Colour.Warning,
            Colour.WarningSubtle,
            action = NoticeAction(stringResource(R.string.open_phone_settings)) { context.openReminderSettings() },
        )
    }
}

/** Android's page for the app's notifications, or for the reminders alone when only those are blocked. */
internal fun Context.openReminderSettings() {
    val page = Intent(if (notifications.areNotificationsEnabled()) Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS else Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
        .putExtra(Settings.EXTRA_CHANNEL_ID, REMINDERS_CHANNEL)
    try {
        startActivity(page)
    } catch (_: ActivityNotFoundException) {
        // A phone without that page: the notice still says where to look.
    }
}

@Composable
private fun ActionButton(icon: Int, text: String, enabled: Boolean = true, onClick: () -> Unit) {
    OutlinedButton(
        onClick,
        Modifier.fillMaxWidth().heightIn(min = 48.dp),
        enabled,
        shape = MaterialTheme.shapes.medium,
        colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.onSurface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
    ) {
        Icon(painterResource(icon), null, Modifier.size(20.dp))
        Spacer(Modifier.width(8.dp))
        Text(text)
    }
}

/** Back or a tap outside keeps the Student signed in. */
@Composable
private fun SignOutFailed(model: AppSettingsViewModel) {
    AlertDialog(
        onDismissRequest = model::staySignedIn,
        title = { Text(stringResource(R.string.sign_out_failed)) },
        text = { Text(stringResource(R.string.sign_out_failed_text), Modifier.verticalScroll(rememberScrollState())) },
        // Both in one slot: given two, Material cuts the second off when large text puts them on two lines.
        confirmButton = {
            Column(horizontalAlignment = Alignment.End) {
                TextButton(model::signOut) { Text(stringResource(R.string.try_again)) }
                TextButton(model::signOutHere) { Text(stringResource(R.string.sign_out_here)) }
            }
        },
    )
}
