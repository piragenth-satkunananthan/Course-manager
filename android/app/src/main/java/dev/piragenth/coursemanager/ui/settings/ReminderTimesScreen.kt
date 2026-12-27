package dev.piragenth.coursemanager.ui.settings

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleStartEffect
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.ReminderField
import dev.piragenth.coursemanager.api.ReminderSettings
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.FormNotice
import dev.piragenth.coursemanager.ui.Loading
import dev.piragenth.coursemanager.ui.Notice
import dev.piragenth.coursemanager.ui.NoticeAction
import dev.piragenth.coursemanager.ui.Pick
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.problemText
import dev.piragenth.coursemanager.ui.theme.Colour
import java.time.LocalTime

// The website's choices (src/shared/schemas/settings.ts).
private val HALF_HOURS = List(48) { LocalTime.MIDNIGHT.plusMinutes(it * 30L) }
private val DIGEST_TIMES = HALF_HOURS.filter { it in LocalTime.of(5, 0)..LocalTime.of(11, 0) }
private val FINAL = listOf(1, 2, 4, 8, 24)
private val SECOND = listOf(null, 24, 48, 168)

@Composable
fun ReminderTimesScreen(model: ReminderTimesViewModel, onUnsaved: (Boolean) -> Unit, onBack: () -> Unit) {
    val snackbar = remember { SnackbarHostState() }
    val scroll = rememberScrollState()
    var leaving by remember { mutableStateOf(false) }
    val leave = { if (model.saving) Unit else if (model.chosen.isNotEmpty()) leaving = true else onBack() }
    val unsaved = model.saving || model.chosen.isNotEmpty()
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
                Text(stringResource(R.string.reminder_settings), Modifier.weight(1f).padding(vertical = 8.dp).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
            }
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { bars ->
        val settings = model.settings
        if (settings == null && model.problem == null) {
            Loading(Modifier.padding(bars))
            return@Scaffold
        }
        Column(Modifier.padding(bars).verticalScroll(scroll).padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            val problem = model.problem
            val notice = model.notice
            if (problem != null) {
                Notice(problemText(problem), Colour.Destructive, Colour.DestructiveSubtle, action = NoticeAction(stringResource(R.string.try_again), onClick = model::load))
            } else if (notice != null) {
                val text = if (notice is FormNotice.Refused) notice.text ?: stringResource(R.string.something_wrong) else stringResource(R.string.settings_no_answer)
                Notice(text, Colour.Destructive, Colour.DestructiveSubtle)
            }
            if (settings != null) Times(model, settings)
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

@Composable
private fun Times(model: ReminderTimesViewModel, settings: ReminderSettings) {
    val words = DateWords(LocalResources.current, settings.defaults.twelveHour)
    val times = settings.notify
    val off = stringResource(R.string.off)

    @Composable
    fun at(time: LocalTime?) = if (time == null) off else stringResource(R.string.at_time, words.time(time))

    @Composable
    fun ahead(hours: Int?) = when {
        hours == null -> off
        hours == 168 -> stringResource(R.string.week_before)
        hours < 24 || hours % 24 != 0 -> pluralStringResource(R.plurals.hours_before, hours, hours)
        else -> pluralStringResource(R.plurals.days_before, hours / 24, hours / 24)
    }

    fun error(field: String) = model.errors[field]
    Small(stringResource(R.string.reminder_settings_text))
    Pick(
        R.string.daily_digest, at(times.digestTime.takeIf { times.digestOn }), (listOf(null) + DIGEST_TIMES).map { it to at(it) },
        error("digestTime") ?: error("digestOn"), model.canChange,
    ) { time -> model.choose(ReminderField.Digest) { if (time == null) it.copy(digestOn = false) else it.copy(digestOn = true, digestTime = time) } }
    Pick(R.string.final_reminder, ahead(times.reminderHours), FINAL.map { it to ahead(it) }, error("reminderHours"), model.canChange) { hours ->
        model.choose(ReminderField.Final) { it.copy(reminderHours = hours) }
    }
    Pick(R.string.second_reminder, ahead(times.secondReminderHours), SECOND.map { it to ahead(it) }, error("secondReminderHours"), model.canChange) { hours ->
        model.choose(ReminderField.Second) { it.copy(secondReminderHours = hours) }
    }
    val allDay = (listOf(null) + HALF_HOURS).map { it to (it?.let(words::time) ?: off) }
    Pick(R.string.quiet_start, times.quietStart?.let(words::time) ?: off, allDay, error("quietStart"), model.canChange) { time ->
        model.choose(ReminderField.Quiet) { it.copy(quietStart = time) }
    }
    Pick(R.string.quiet_end, times.quietEnd?.let(words::time) ?: off, allDay, error("quietEnd"), model.canChange) { time ->
        model.choose(ReminderField.Quiet) { it.copy(quietEnd = time) }
    }
    Small(stringResource(R.string.quiet_hours_text))
    Button(
        model::save,
        Modifier.fillMaxWidth().heightIn(min = 48.dp),
        enabled = model.canChange && model.chosen.isNotEmpty(),
        shape = MaterialTheme.shapes.medium,
    ) { Text(stringResource(if (model.saving) R.string.saving else R.string.save_reminder_settings)) }
}
