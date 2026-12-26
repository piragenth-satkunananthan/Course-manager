package dev.piragenth.coursemanager.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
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
import dev.piragenth.coursemanager.ui.problemText
import dev.piragenth.coursemanager.ui.theme.Colour

// The website's choices (src/shared/schemas/settings.ts).
private val SMOOTHNESS = listOf(15 to R.string.fps_standard, 25 to R.string.fps_smooth)
private val QUALITY = listOf("small" to R.string.quality_small, "standard" to R.string.quality_standard, "high" to R.string.quality_high)

@Composable
fun RecordingSettingsScreen(model: RecordingSettingsViewModel, onBack: () -> Unit) {
    val snackbar = remember { SnackbarHostState() }
    val scroll = rememberScrollState()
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
                IconButton(onBack) { Icon(painterResource(R.drawable.ic_arrow_left), stringResource(R.string.back)) }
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
        Column(Modifier.padding(bars).verticalScroll(scroll).padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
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
            }
        }
    }
}
