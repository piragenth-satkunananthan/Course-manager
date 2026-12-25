package dev.piragenth.coursemanager.ui.attendance

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.AttendancePage
import dev.piragenth.coursemanager.api.CourseAttendance
import dev.piragenth.coursemanager.api.Occurrence
import dev.piragenth.coursemanager.ui.Badge
import dev.piragenth.coursemanager.ui.Card
import dev.piragenth.coursemanager.ui.Choice
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.Frame
import dev.piragenth.coursemanager.ui.Loaded
import dev.piragenth.coursemanager.ui.MainScaffold
import dev.piragenth.coursemanager.ui.NotLoaded
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.WebsiteLink
import dev.piragenth.coursemanager.ui.courseColour
import dev.piragenth.coursemanager.ui.deadlines.CourseChoice
import dev.piragenth.coursemanager.ui.deadlines.Details
import dev.piragenth.coursemanager.ui.openWebsite
import dev.piragenth.coursemanager.ui.theme.Colour
import dev.piragenth.coursemanager.ui.timetable.ClassRow
import dev.piragenth.coursemanager.ui.timetable.key
import kotlinx.coroutines.launch

/** The scrolling part of Attendance, for tests. */
const val ATTENDANCE_LIST = "attendance"

/** The website's Attendance page: each Course's rate, and the classes so far with their marks. */
@Composable
fun AttendanceScreen(model: StudentViewModel, frame: Frame, details: Details) {
    DisposableEffect(model) {
        model.openAttendance()
        onDispose(model::closeAttendance)
    }
    MainScaffold(stringResource(R.string.attendance), model, frame) { loaded ->
        val page = loaded.attendance
        if (page != null) Classes(page, loaded, model, details)
        else Box(Modifier.fillMaxSize().padding(16.dp)) {
            NotLoaded(model, R.string.attendance_needs_connection, R.string.attendance_not_loaded, waiting = model.loading || model.problem == null)
        }
    }
}

@Composable
private fun Classes(page: AttendancePage, loaded: Loaded, model: StudentViewModel, details: Details) {
    var all by rememberSaveable { mutableStateOf(false) }
    var courseId by rememberSaveable { mutableStateOf<String?>(null) }
    val words = DateWords(LocalResources.current, loaded.twelveHour)
    val courses = page.courses.mapNotNull { a -> loaded.courses.find { it.id == a.courseId } }
    val course = courses.find { it.id == courseId } // null too when it has been archived meanwhile
    // The server sends only classes that can be marked. The phone's clock may be wrong, so it has no say in it.
    val ofCourse = page.occurrences.filter { course == null || it.courseCode == course.code }
    val toMark = ofCourse.filter { it.attendance == null }
    val shown = if (all) ofCourse else toMark
    LazyColumn(
        Modifier.fillMaxSize().testTag(ATTENDANCE_LIST),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (page.courses.isEmpty()) {
            item("no courses") {
                val context = LocalContext.current
                Column {
                    Text(stringResource(R.string.attendance_no_courses), color = Colour.MutedForeground.value)
                    WebsiteLink(stringResource(R.string.add_course_on_website)) { context.openWebsite("/courses") }
                }
            }
            return@LazyColumn
        }
        item("filters") {
            Column {
                Choice(listOf(false to R.string.to_mark, true to R.string.all), all) { all = it }
                CourseChoice(courses, course) { courseId = it?.id }
            }
        }
        items(page.courses.filter { course == null || it.courseId == course.id }, { "course ${it.courseId}" }) { CourseCard(it) }
        item("assumes") { Small(stringResource(R.string.attendance_assumes)) }
        if (!all && toMark.isNotEmpty()) item("mark all") { MarkAll(toMark.size, course?.id, course?.code, model) }
        if (shown.isEmpty()) {
            item("none") {
                Text(stringResource(if (all) R.string.attendance_none else R.string.attendance_caught_up), color = Colour.MutedForeground.value)
            }
        }
        for ((date, classes) in shown.groupBy(Occurrence::date)) {
            item("day $date") {
                Text(
                    words.dayHeading(date, model.today),
                    Modifier.padding(top = 8.dp).semantics { heading() },
                    color = Colour.MutedForeground.value,
                    style = MaterialTheme.typography.labelLarge,
                )
            }
            items(classes, { "class ${it.key}" }) { ClassRow(it, model, words, saved = false) { details.open(it) } }
        }
    }
}

/** "Attendance: 44% · min 80% · The minimum can't be reached", with a word and an icon when it is close or too low. */
@Composable
private fun CourseCard(a: CourseAttendance) {
    val context = LocalContext.current
    Card {
        Row(Modifier.height(IntrinsicSize.Min)) {
            Box(Modifier.width(4.dp).fillMaxHeight().background(courseColour(a.colour).value))
            Column(Modifier.weight(1f).padding(12.dp, 8.dp)) {
                Column(Modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(a.courseCode, style = MaterialTheme.typography.titleSmall)
                    val rate = a.ratePercent?.let { stringResource(R.string.percent, it) } ?: stringResource(R.string.no_marks)
                    val miss = a.canMiss?.let { if (it < 0) stringResource(R.string.minimum_unreachable) else stringResource(R.string.can_miss, it) }
                    Text(
                        listOfNotNull(stringResource(R.string.attendance_rate, rate, a.minPercent), miss).joinToString(" · "),
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    when (a.state) {
                        "amber" -> Badge(R.drawable.ic_triangle_alert, stringResource(R.string.attendance_close), Colour.Warning, Colour.WarningSubtle)
                        "red" -> Badge(R.drawable.ic_circle_x, stringResource(R.string.attendance_below), Colour.Destructive, Colour.DestructiveSubtle)
                    }
                }
                if (a.needsGroupPick) WebsiteLink(stringResource(R.string.pick_group)) { context.openWebsite("/courses/${a.courseId}") }
            }
        }
    }
}

/**
 * The server marks every class it knows of, not a list from the phone. So what it has now is loaded first, and the question
 * has that number. The question goes when its Course does: a yes for one Course must never become a yes for all.
 */
@Composable
private fun MarkAll(count: Int, courseId: String?, code: String?, model: StudentViewModel) {
    val scope = rememberCoroutineScope()
    var asking by remember(courseId) { mutableStateOf(false) }
    Button({ scope.launch { if (model.loadNow()) asking = true } }, Modifier.heightIn(min = 48.dp), enabled = model.canMarkAll) { Text(stringResource(R.string.mark_all)) }
    if (!asking) return
    AlertDialog(
        onDismissRequest = { asking = false },
        title = {
            Text(
                if (code == null) pluralStringResource(R.plurals.mark_all_title, count, count)
                else pluralStringResource(R.plurals.mark_all_title_course, count, count, code),
            )
        },
        text = { Text(stringResource(R.string.mark_all_text)) },
        dismissButton = { TextButton({ asking = false }) { Text(stringResource(R.string.cancel)) } },
        confirmButton = {
            TextButton(
                onClick = {
                    asking = false
                    model.markAllPresent(courseId)
                },
                enabled = model.canMarkAll,
            ) { Text(stringResource(R.string.mark_all_confirm)) }
        },
    )
}
