package dev.piragenth.coursemanager.ui.activity

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.ActivityEvent
import dev.piragenth.coursemanager.api.ActivityItem
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.AutoChange
import dev.piragenth.coursemanager.api.ChatChange
import dev.piragenth.coursemanager.api.ClassFile
import dev.piragenth.coursemanager.api.Course
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.api.OtherEntry
import dev.piragenth.coursemanager.api.PossiblyMissed
import dev.piragenth.coursemanager.api.UnknownCourse
import dev.piragenth.coursemanager.files.FileKind
import dev.piragenth.coursemanager.files.OpenWhenReady
import dev.piragenth.coursemanager.files.OpeningLine
import dev.piragenth.coursemanager.files.StoredFile
import dev.piragenth.coursemanager.ui.Badge
import dev.piragenth.coursemanager.ui.Card
import dev.piragenth.coursemanager.ui.Choice
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.FieldError
import dev.piragenth.coursemanager.ui.Frame
import dev.piragenth.coursemanager.ui.Headline
import dev.piragenth.coursemanager.ui.Loaded
import dev.piragenth.coursemanager.ui.Loading
import dev.piragenth.coursemanager.ui.MainScaffold
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.WebsiteLink
import dev.piragenth.coursemanager.ui.ask.ChatChangeCard
import dev.piragenth.coursemanager.ui.home.AutoChangeRow
import dev.piragenth.coursemanager.ui.home.Source
import dev.piragenth.coursemanager.ui.home.UndoBatch
import dev.piragenth.coursemanager.ui.openWebsite
import dev.piragenth.coursemanager.ui.theme.Colour
import dev.piragenth.coursemanager.ui.unknownWord

/** The scrolling part of Activity, for tests. */
const val ACTIVITY_LIST = "activity"

/** The website's Activity Log: what the AI changed, and what it wasn't sure about. */
@Composable
fun ActivityScreen(model: StudentViewModel, frame: Frame) {
    LaunchedEffect(Unit) { model.activity.open() }
    OpenWhenReady(model.opener)
    MainScaffold(stringResource(R.string.activity), model, frame) { loaded -> Entries(loaded, model) }
}

@Composable
private fun Entries(loaded: Loaded, model: StudentViewModel) {
    val log = model.activity
    val words = DateWords(LocalResources.current, loaded.twelveHour)
    val items = log.items
    LazyColumn(
        Modifier.fillMaxSize().testTag(ACTIVITY_LIST),
        state = rememberSaveable(log.filter, saver = LazyListState.Saver) { LazyListState() }, // each filter's list starts at its top
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 88.dp) /* clear of the add button */,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item("filters") { Choice(ActivityFilter.entries.map { it to it.label }, log.filter, log::choose) }
        if (log.problem != null) item("problem") { Problem(loaded, model) }
        else if (items == null) item("loading") { Loading(Modifier.fillMaxWidth().padding(top = 16.dp)) }
        else if (items.isEmpty()) item("none") { Text(stringResource(log.filter.empty), Modifier.padding(top = 8.dp), color = Colour.MutedForeground.value) }
        items(items.orEmpty(), { it.key }) { Entry(it, words, loaded, model) }
        if (log.hasOlder) item("older") { Older(log) }
    }
}

/** What was loaded before stays under it. */
@Composable
private fun Problem(loaded: Loaded, model: StudentViewModel) {
    val log = model.activity
    val offline = log.problem == ApiResult.NoConnection
    val showing = log.items != null
    if (offline && showing && model.problem != null) return // the notice at the top says it
    Column(Modifier.padding(top = 8.dp)) {
        Text(
            stringResource(if (!showing && (offline || loaded.saved)) R.string.activity_needs_connection else R.string.activity_not_loaded),
            color = Colour.MutedForeground.value,
        )
        // The notice at the top has the same button.
        if (model.problem == null) TextButton(log::load, Modifier.heightIn(min = 48.dp)) { Text(stringResource(R.string.try_again)) }
    }
}

@Composable
private fun Older(log: ActivityLog) {
    Column {
        when (log.olderProblem) {
            null -> Unit
            ApiResult.NoConnection -> FieldError(stringResource(R.string.no_connection))
            else -> FieldError(stringResource(R.string.something_wrong))
        }
        TextButton(log::older, Modifier.heightIn(min = 48.dp), enabled = !log.loadingOlder) { Text(stringResource(R.string.show_older)) }
    }
}

@Composable
private fun Entry(item: ActivityItem, words: DateWords, loaded: Loaded, model: StudentViewModel) = when (item) {
    is AutoChange -> AutoChangeRow(item, words, model, inActivity = true)
    is ClassFile -> ClassFileRow(item, words, model)
    is ChatChange -> ChatChangeCard(item, words, model)
    is PossiblyMissed -> PossiblyMissedRow(item, words, model)
    is UnknownCourse -> UnknownCourseRow(item, words, loaded, model)
    is ActivityEvent -> Told(item.text ?: unknownWord(item.kind), quiet = item.kind in QUIET)
    is OtherEntry -> Told(item.text ?: unknownWord(item.type), quiet = false)
}

/** Events that need nothing from the Student. */
private val QUIET = setOf("file_saved", "recording_done", "message_reread")

/** A sentence of the server's. */
@Composable
private fun Told(text: String, quiet: Boolean) = Entry {
    if (quiet) Headline(R.drawable.ic_circle_alert, Colour.MutedForeground, text) else Headline(R.drawable.ic_triangle_alert, Colour.Warning, text)
}

@Composable
private fun Entry(content: @Composable ColumnScope.() -> Unit) = Card { Column(Modifier.padding(12.dp), content = content) }

/** What only the website can do. */
@Composable
private fun ColumnScope.OnWebsite(text: String, page: String, model: StudentViewModel) {
    val context = LocalContext.current
    Column(Modifier.align(Alignment.End)) {
        WebsiteLink(text) {
            model.toWebsite()
            context.openWebsite(page)
        }
    }
}

@Composable
private fun ClassFileRow(file: ClassFile, words: DateWords, model: StudentViewModel) = Entry {
    val changes = file.changes.size
    val found = listOfNotNull(
        if (changes > 0) pluralStringResource(R.plurals.file_changes, changes, changes) else stringResource(R.string.nothing_to_change),
        if (file.otherRows > 0) pluralStringResource(R.plurals.other_rows, file.otherRows, file.otherRows) else null,
    )
    Headline(
        R.drawable.ic_file_text, if (changes > 0) Colour.Primary else Colour.MutedForeground,
        stringResource(R.string.file_read, file.fileName, found.joinToString(", ")),
    ) { if (file.truncated) Small(stringResource(R.string.file_long), Modifier.padding(top = 4.dp)) }
    file.changes.firstOrNull()?.sources?.forEach { Source(it, words) }
    if (file.fileId != null) {
        val stored = StoredFile(FileKind.ClassFile, file.fileId, file.fileName)
        OutlinedButton({ model.opener.open(stored) }, Modifier.padding(top = 8.dp).heightIn(min = 48.dp)) { Text(stringResource(R.string.open_file)) }
        OpeningLine(model.opener, stored)
    }
    val open = file.changes.count { it.undoneAt == null }
    if (open > 1) UndoBatch(file.changes.first().batchId, open, fromFile = true, model)
    Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (change in file.changes) AutoChangeRow(change, words, model, inActivity = true, inFile = true)
    }
}

@Composable
private fun PossiblyMissedRow(missed: PossiblyMissed, words: DateWords, model: StudentViewModel) = Entry {
    Headline(R.drawable.ic_circle_question_mark, Colour.Warning, stringResource(R.string.might_be_deadline)) {
        if (missed.reason != null) Small(missed.reason, Modifier.padding(top = 4.dp))
    }
    Source(missed.message, words)
    if (missed.fileId != null) {
        val stored = StoredFile(FileKind.ClassFile, missed.fileId, missed.fileName.orEmpty())
        OutlinedButton({ model.opener.open(stored) }, Modifier.padding(top = 8.dp).heightIn(min = 48.dp)) { Text(stringResource(R.string.open_photo)) }
        OpeningLine(model.opener, stored)
    }
    val enabled = model.canChange && !model.isPressed(missed.inboxMessageId)
    val size = Modifier.heightIn(min = 48.dp)
    FlowRow(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
        OutlinedButton({ model.addFrom(missed, Deadline.ASSIGNMENT) }, size, enabled) { Text(stringResource(R.string.add_assignment)) }
        OutlinedButton({ model.addFrom(missed, Deadline.EXAM) }, size, enabled) { Text(stringResource(R.string.add_exam)) }
        TextButton({ model.dismiss(missed) }, size, enabled) { Text(stringResource(R.string.dismiss)) }
    }
}

@Composable
private fun UnknownCourseRow(course: UnknownCourse, words: DateWords, loaded: Loaded, model: StudentViewModel) = Entry {
    val open = course.status == "open"
    Headline(R.drawable.ic_circle_question_mark, Colour.Warning, stringResource(R.string.unknown_course, course.name)) {
        if (open) {
            Small(pluralStringResource(R.plurals.changes_waiting, course.operations, course.operations), Modifier.padding(top = 4.dp))
        } else {
            val status = when (course.status) {
                "added" -> stringResource(R.string.course_added)
                "mapped" -> stringResource(R.string.course_linked)
                "ignored" -> stringResource(R.string.course_ignored)
                else -> unknownWord(course.status)
            }
            Badge(R.drawable.ic_circle_check, status, Colour.MutedForeground, Colour.Muted)
        }
    }
    course.firstMessage?.let { Source(it, words) }
    if (!open) return@Entry
    val semester = loaded.semesters.find { it.isCurrent && it.archivedAt == null }
    if (semester != null) OnWebsite(stringResource(R.string.add_course_there), "/activity?filter=attention", model)
    ResolveButtons(course, loaded.courses.filter { it.semesterId == semester?.id }, model)
}

@Composable
private fun ResolveButtons(unknown: UnknownCourse, courses: List<Course>, model: StudentViewModel) {
    var choosing by remember { mutableStateOf(false) }
    val enabled = model.canChange && !model.isPressed(unknown.id)
    val size = Modifier.heightIn(min = 48.dp)
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
        if (courses.isNotEmpty()) OutlinedButton({ choosing = true }, size, enabled) { Text(stringResource(R.string.nickname_of)) }
        TextButton({ model.ignore(unknown) }, size, enabled) { Text(stringResource(R.string.ignore)) }
    }
    if (choosing) WhichCourse(unknown.name, courses, onClose = { choosing = false }) { model.nicknameOf(unknown, it) }
}

@Composable
private fun WhichCourse(name: String, courses: List<Course>, onClose: () -> Unit, onChoose: (Course) -> Unit) {
    var chosen by remember { mutableStateOf<Course?>(null) }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text(stringResource(R.string.which_course, name)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()).selectableGroup()) {
                Small(stringResource(R.string.nickname_help, name), Modifier.padding(bottom = 8.dp))
                for (course in courses) {
                    Row(
                        Modifier.fillMaxWidth().selectable(course == chosen, role = Role.RadioButton) { chosen = course }.heightIn(min = 48.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        RadioButton(course == chosen, onClick = null)
                        Text("${course.code} ${course.name}")
                    }
                }
            }
        },
        dismissButton = { TextButton(onClose) { Text(stringResource(R.string.cancel)) } },
        confirmButton = {
            TextButton(
                {
                    onClose()
                    chosen?.let(onChoose)
                },
                enabled = chosen != null,
            ) { Text(stringResource(R.string.save)) }
        },
    )
}
