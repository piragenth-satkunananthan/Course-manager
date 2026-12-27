package dev.piragenth.coursemanager.ui.settings

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleStartEffect
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.RecordingChange
import dev.piragenth.coursemanager.ui.FormNotice
import dev.piragenth.coursemanager.ui.Loading
import dev.piragenth.coursemanager.ui.Notice
import dev.piragenth.coursemanager.ui.NoticeAction
import dev.piragenth.coursemanager.ui.Pick
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.TextArea
import dev.piragenth.coursemanager.ui.problemText
import dev.piragenth.coursemanager.ui.theme.Colour

// The website's choices (src/shared/schemas/settings.ts).
private val SMOOTHNESS = listOf(15 to R.string.fps_standard, 25 to R.string.fps_smooth)
private val QUALITY = listOf("small" to R.string.quality_small, "standard" to R.string.quality_standard, "high" to R.string.quality_high)

@Composable
fun RecordingSettingsScreen(model: RecordingSettingsViewModel, onUnsaved: (Boolean) -> Unit, onBack: () -> Unit) {
    val snackbar = remember { SnackbarHostState() }
    val scroll = rememberScrollState()
    val keyboard = LocalSoftwareKeyboardController.current
    var leaving by remember { mutableStateOf(false) }
    val leave = { if (model.saving) Unit else if (model.nameChanged) leaving = true else onBack() }
    val unsaved = model.saving || model.nameChanged
    BackHandler(unsaved, leave)
    DisposableEffect(unsaved) {
        onUnsaved(unsaved)
        onDispose { onUnsaved(false) }
    }
    LifecycleStartEffect(Unit) {
        model.load()
        onStopOrDispose {}
    }
    LaunchedEffect(model.notice) { if (model.notice != null) scroll.animateScrollTo(0) }
    if (model.saved) {
        val saved = stringResource(R.string.saved)
        LaunchedEffect(Unit) {
            snackbar.showSnackbar(saved)
            model.shown()
        }
    }
    Scaffold(
        topBar = {
            // Not a TopAppBar: that has one line, too short for large text.
            Row(Modifier.statusBarsPadding(), verticalAlignment = Alignment.CenterVertically) {
                IconButton(leave) { Icon(painterResource(R.drawable.ic_arrow_left), stringResource(R.string.back)) }
                Text(stringResource(R.string.recording_settings), Modifier.weight(1f).padding(vertical = 8.dp).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
            }
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { bars ->
        val picture = model.picture
        if (picture == null && model.problem == null) {
            Loading(Modifier.padding(bars))
            return@Scaffold
        }
        Column(Modifier.padding(bars).consumeWindowInsets(bars).imePadding().verticalScroll(scroll).padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            val problem = model.problem
            val notice = model.notice
            if (problem != null) {
                Notice(problemText(problem), Colour.Destructive, Colour.DestructiveSubtle, action = NoticeAction(stringResource(R.string.try_again), onClick = model::load))
            } else if (notice != null) {
                val text = if (notice is FormNotice.Refused) notice.text ?: stringResource(R.string.something_wrong) else stringResource(R.string.recording_no_answer)
                Notice(text, Colour.Destructive, Colour.DestructiveSubtle)
            }
            if (picture != null) {
                val smoothness = SMOOTHNESS.map { (fps, name) -> fps to stringResource(name) }
                val quality = QUALITY.map { (value, name) -> value to stringResource(name) }
                Pick(R.string.smoothness, smoothness.find { it.first == picture.fps }?.second, smoothness, null, model.canChange) { model.save(RecordingChange.Part(fps = it)) }
                Pick(R.string.picture_quality, quality.find { it.first == picture.quality }?.second, quality, null, model.canChange) { model.save(RecordingChange.Part(quality = it)) }
                Small(stringResource(R.string.recording_settings_text))
                TextArea(
                    model.name, R.string.zoom_name, error = null, help = stringResource(R.string.zoom_name_text, picture.name), enabled = model.canChange,
                    keyboard = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
                )
                OutlinedButton(
                    onClick = {
                        keyboard?.hide() // or it covers the message
                        model.saveName()
                    },
                    Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    enabled = model.canChange && model.nameChanged,
                    shape = MaterialTheme.shapes.medium,
                ) { Text(stringResource(R.string.save_name)) }
            }
        }
    }
    if (leaving) {
        AlertDialog(
            onDismissRequest = { leaving = false },
            title = { Text(stringResource(R.string.leave_unsaved)) },
            dismissButton = { TextButton({ leaving = false }) { Text(stringResource(R.string.keep_editing)) } },
            confirmButton = { TextButton(onBack) { Text(stringResource(R.string.discard_confirm)) } },
        )
    }
}
