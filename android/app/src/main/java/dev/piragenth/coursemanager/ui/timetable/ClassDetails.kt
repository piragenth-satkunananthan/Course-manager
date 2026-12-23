package dev.piragenth.coursemanager.ui.timetable

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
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
            if (o.onlineLink != null && !o.cancelled) {
                Small(stringResource(R.string.online_class), Modifier.padding(top = 12.dp))
                WebsiteLink(stringResource(R.string.open_zoom)) { context.openLink(o.onlineLink) }
                o.onlineLinkFrom?.let { Source(it, words) }
            }
            Recording(o)
            WebsiteLink(stringResource(R.string.edit_on_website)) { context.openWebsite("/timetable?view=day&date=${o.date}") }
        }
    }
}

@Composable
private fun Marks(o: Occurrence, model: StudentViewModel) {
    Text(stringResource(R.string.attendance), Modifier.padding(top = 16.dp).semantics { heading() }, style = MaterialTheme.typography.titleSmall)
    MarkChips(o, model)
    if (!model.canChange) Small(stringResource(R.string.changes_need_connection))
    // The sheet covers the bar at the bottom, so what went wrong is said here too.
    val message = model.message
    if (message is Message.NotSaved || message is Message.MarkUnsure) {
        Notice(text(message), Colour.Destructive, Colour.DestructiveSubtle, Modifier.padding(top = 8.dp))
    }
}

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
