package dev.piragenth.coursemanager.ui.settings

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.BuildConfig
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.ui.openWebsite
import dev.piragenth.coursemanager.ui.theme.Colour

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AppSettingsScreen(model: AppSettingsViewModel, onBack: () -> Unit) {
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
