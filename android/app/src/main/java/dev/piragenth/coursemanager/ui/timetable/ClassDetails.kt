package dev.piragenth.coursemanager.ui.timetable

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.FlowRowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.Occurrence
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.Loaded
import dev.piragenth.coursemanager.ui.Message
import dev.piragenth.coursemanager.ui.Notice
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.WebsiteLink
import dev.piragenth.coursemanager.ui.deadlines.Details
import dev.piragenth.coursemanager.ui.deadlines.Part
import dev.piragenth.coursemanager.ui.home.IconLine
import dev.piragenth.coursemanager.ui.home.Source
import dev.piragenth.coursemanager.ui.openLink
import dev.piragenth.coursemanager.ui.openWebsite
import dev.piragenth.coursemanager.ui.text
import dev.piragenth.coursemanager.ui.theme.Colour

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ClassDetails(details: Details, loaded: Loaded, model: StudentViewModel, words: DateWords) {
    val o = details.occurrence(loaded) ?: return
    val context = LocalContext.current
    ModalBottomSheet(details::close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(start = 16.dp, end = 16.dp, bottom = 16.dp)) {
            Text(className(o), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
            ClassBadges(o, model, words)
            Part(R.string.`when`, "${words.day(o.date)}, ${stringResource(R.string.from_to, words.time(o.startTime), words.time(o.endTime))}")
            Part(R.string.location, o.location)
            Part(R.string.session_group, o.sessionGroupName)
            if (loaded.saved) Small(stringResource(R.string.class_not_saved), Modifier.padding(top = 12.dp))
            else if (o.canMark(model.now)) Marks(o, model)
            // The saved copy has no links, so there it isn't known whether there is one.
            if (!o.cancelled && !loaded.saved) Online(o, model, words, details::close)
            Recording(o)
            if (!model.canChange) Small(stringResource(R.string.changes_need_connection), Modifier.padding(top = 16.dp))
            Changes(o, model, details::close)
            WebsiteLink(stringResource(R.string.edit_on_website)) { context.openWebsite("/timetable?view=day&date=${o.date}") }
        }
    }
}

@Composable
private fun Marks(o: Occurrence, model: StudentViewModel) {
    Text(stringResource(R.string.attendance), Modifier.padding(top = 16.dp).semantics { heading() }, style = MaterialTheme.typography.titleSmall)
    MarkChips(o, model)
    // The sheet covers the bar at the bottom, so what went wrong is said here too.
    val message = model.message
    if (message is Message.NotSaved || message is Message.MarkUnsure) {
        Notice(text(message), Colour.Destructive, Colour.DestructiveSubtle, Modifier.padding(top = 8.dp))
    }
}

/** Its Zoom link. Once the recorder is done with a class the server refuses another one. */
@Composable
private fun Online(o: Occurrence, model: StudentViewModel, words: DateWords, close: () -> Unit) {
    val context = LocalContext.current
    var removing by rememberSaveable { mutableStateOf(false) }
    val recorded = o.recordingLink != null || o.recordingError != null
    val enabled = model.canChange && !model.isChanging(o)
    fun edit() {
        close()
        model.editLink(o)
    }
    fun remove(every: Boolean) {
        close() // or it covers the message
        model.removeLink(o, every)
    }
    if (o.onlineLink != null) {
        Small(stringResource(R.string.online_class), Modifier.padding(top = 12.dp))
        if (o.onlineLinkEvery) Text(stringResource(R.string.every_week))
        WebsiteLink(stringResource(R.string.open_zoom)) { context.openLink(o.onlineLink) }
        o.onlineLinkFrom?.let { Source(it, words) }
        if (!recorded) Buttons {
            Option(R.string.change_link, enabled, ::edit)
            Option(R.string.remove_link, enabled) { if (o.onlineLinkEvery) removing = true else remove(every = false) }
        }
    } else if (!recorded) {
        Small(stringResource(R.string.no_online_link), Modifier.padding(top = 12.dp))
        Buttons { Option(R.string.add_link, enabled, ::edit) }
    }
    if (!removing) return
    AlertDialog(
        onDismissRequest = { removing = false },
        title = { Text(stringResource(R.string.remove_link_title)) },
        text = {
            Column {
                TextButton({ remove(every = false) }, Modifier.heightIn(min = 48.dp), enabled) { Text(stringResource(R.string.this_class_only)) }
                TextButton({ remove(every = true) }, Modifier.heightIn(min = 48.dp), enabled) { Text(stringResource(R.string.every_class, className(o))) }
            }
        },
        confirmButton = { TextButton({ removing = false }) { Text(stringResource(R.string.cancel)) } },
    )
}

/** What the website lets the Student do with a class in this state. A state from a newer server has nothing here. */
@Composable
private fun Changes(o: Occurrence, model: StudentViewModel, close: () -> Unit) {
    val enabled = model.canChange && !model.isChanging(o)
    /** The sheet goes first, or it covers the form and the message. */
    fun closing(action: (Occurrence) -> Unit) = {
        close()
        action(o)
    }
    val (first, second) = when (o.status) {
        "normal" -> R.string.cancel_class to R.string.reschedule
        "cancelled" -> R.string.restore_class to R.string.reschedule_instead
        "rescheduled" -> R.string.restore_time to R.string.change_time
        "extra" -> R.string.remove_extra to R.string.edit
        else -> return
    }
    Buttons {
        Option(first, enabled, closing(if (o.status == "normal") model::cancelClass else model::restoreClass))
        Option(second, enabled, closing(model::reschedule))
    }
}

@Composable
private fun Buttons(content: @Composable FlowRowScope.() -> Unit) =
    FlowRow(
        Modifier.fillMaxWidth().padding(top = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        content = content,
    )

@Composable
private fun Option(@StringRes label: Int, enabled: Boolean, onClick: () -> Unit) =
    OutlinedButton(onClick, Modifier.heightIn(min = 48.dp), enabled) { Text(stringResource(label)) }

@Composable
private fun Recording(o: Occurrence) {
    val context = LocalContext.current
    if (o.recordingLink == null && o.recordingError == null) return
    Small(stringResource(R.string.recording), Modifier.padding(top = 12.dp))
    if (o.recordingLink != null) WebsiteLink(stringResource(R.string.open_recording)) { context.openLink(o.recordingLink) }
    if (o.recordingError != null) {
        val why = o.recordingError.removePrefix("not recorded: ")
        IconLine(R.drawable.ic_triangle_alert, stringResource(if (o.recordingLink != null) R.string.not_all_recorded else R.string.not_recorded, why), Colour.Warning)
    }
}
