package dev.piragenth.coursemanager.ui.courses

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.Course
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.api.NoteSummary
import dev.piragenth.coursemanager.api.WeeklyClass
import dev.piragenth.coursemanager.ui.Badge
import dev.piragenth.coursemanager.ui.Card
import dev.piragenth.coursemanager.ui.CourseRoute
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.Frame
import dev.piragenth.coursemanager.ui.Loaded
import dev.piragenth.coursemanager.ui.MainScaffold
import dev.piragenth.coursemanager.ui.NotLoaded
import dev.piragenth.coursemanager.ui.NoteRoute
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.WebsiteLink
import dev.piragenth.coursemanager.ui.courseColour
import dev.piragenth.coursemanager.ui.deadlines.DeadlineGroup
import dev.piragenth.coursemanager.ui.deadlines.DeadlineRow
import dev.piragenth.coursemanager.ui.deadlines.Details
import dev.piragenth.coursemanager.ui.deadlines.Part
import dev.piragenth.coursemanager.ui.deadlines.groupDeadlines
import dev.piragenth.coursemanager.ui.deadlines.kind
import dev.piragenth.coursemanager.ui.deadlines.localDate
import dev.piragenth.coursemanager.ui.home.Heading
import dev.piragenth.coursemanager.ui.inColombo
import dev.piragenth.coursemanager.ui.openWebsite
import dev.piragenth.coursemanager.ui.theme.Colour
import dev.piragenth.coursemanager.ui.timetable.kindIcon
import dev.piragenth.coursemanager.ui.timetable.kindName
import java.time.DayOfWeek
import java.time.format.TextStyle
import java.util.Locale

/** The scrolling part of a Course's page, for tests. */
const val COURSE = "course"

/** One Course: its details, weekly classes, Deadlines and Notes. It is changed on the website. */
@Composable
fun CourseScreen(id: String, model: StudentViewModel, frame: Frame, details: Details) {
    DisposableEffect(id) {
        model.openCourse(id)
        onDispose { model.closeCourse(id) }
    }
    MainScaffold(stringResource(R.string.course), model, frame) { loaded ->
        val course = loaded.everyCourse.find { it.id == id }
        when {
            course != null -> CoursePage(course, loaded, model, frame, details)
            loaded.saved -> Box(Modifier.fillMaxSize().padding(16.dp)) { NotLoaded(model, R.string.course_needs_connection, R.string.part_not_loaded) }
            else -> Box(Modifier.fillMaxSize().padding(16.dp)) { Text(stringResource(R.string.course_gone)) }
        }
    }
}

@Composable
private fun CoursePage(course: Course, loaded: Loaded, model: StudentViewModel, frame: Frame, details: Details) {
    val words = DateWords(LocalResources.current, loaded.twelveHour)
    val archived = course !in loaded.courses
    val page = loaded.course?.takeIf { it.id == course.id }
    LazyColumn(
        Modifier.fillMaxSize().testTag(COURSE),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item("details") { CourseDetails(course, archived, loaded) { frame.onOpen(CourseRoute(it.id)) } }
        item("classes") { Heading(stringResource(R.string.weekly_classes)) }
        if (page == null) notLoaded("classes", model)
        else {
            if (page.classes.isEmpty()) none("classes") { stringResource(R.string.no_weekly_classes) }
            items(page.classes, { "class ${it.id}" }) { WeeklyClassRow(it, words) }
        }
        item("deadlines") { Heading(stringResource(R.string.deadlines)) }
        if (archived) {
            if (page == null) notLoaded("deadlines", model)
            else {
                if (page.archived.isEmpty()) none("deadlines") { stringResource(R.string.no_archived_deadlines) }
                items(page.archived, { "${it.type} ${it.item.id}" }) { ArchivedDeadline(it, words) }
            }
        } else {
            val deadlines = toDo(course, loaded, model)
            if (deadlines.isEmpty()) none("deadlines") { stringResource(R.string.no_deadlines_for, course.code) }
            items(deadlines, { "${it.type} ${it.item.id}" }) { DeadlineRow(it, model, words) { details.open(it) } }
        }
        item("notes") { Heading(stringResource(R.string.notes)) }
        if (page == null) notLoaded("notes", model)
        else {
            if (page.notes.isEmpty()) none("notes") { stringResource(R.string.no_notes) }
            items(page.notes, { "note ${it.id}" }) { NoteRow(it, words) { frame.onOpen(NoteRoute(it.id)) } }
        }
        item("add note") {
            OutlinedButton({ model.addNote(course) }, Modifier.heightIn(min = 48.dp), enabled = model.canChange) {
                Icon(painterResource(R.drawable.ic_plus), null, Modifier.padding(end = 8.dp).size(20.dp))
                Text(stringResource(R.string.add_note))
            }
        }
        item("open notes") {
            val context = LocalContext.current
            WebsiteLink(stringResource(R.string.open_notes)) { context.openWebsite("/courses/${course.id}/notes") }
        }
    }
}

private fun LazyListScope.notLoaded(what: String, model: StudentViewModel) = item("$what not loaded") {
    NotLoaded(model, R.string.part_needs_connection, R.string.part_not_loaded, waiting = model.loading || model.problem == null)
}

private fun LazyListScope.none(what: String, text: @Composable () -> String) = item("no $what") { Text(text(), color = Colour.MutedForeground.value) }

/** What is still to do. Submitted ones and past Exams are in Deadlines. */
private fun toDo(course: Course, loaded: Loaded, model: StudentViewModel): List<Deadline> {
    val all = loaded.assignments.filter { !it.submitted }.map { Deadline(Deadline.ASSIGNMENT, it) } +
        loaded.exams.map { Deadline(Deadline.EXAM, it) }
    return groupDeadlines(all.filter { it.item.courseId == course.id }, model.now, loaded.weekStart).filterKeys { it != DeadlineGroup.Earlier }.values.flatten()
}

@Composable
private fun CourseDetails(course: Course, archived: Boolean, loaded: Loaded, onOpen: (Course) -> Unit) {
    val context = LocalContext.current
    Card {
        Row(Modifier.height(IntrinsicSize.Min)) {
            Box(Modifier.width(4.dp).fillMaxHeight().background(courseColour(course.colour).value))
            Column(Modifier.weight(1f).padding(12.dp)) {
                Text("${course.code} ${course.name}", Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                if (archived) Box(Modifier.padding(top = 4.dp)) { Badge(R.drawable.ic_archive, stringResource(R.string.archived), Colour.MutedForeground, Colour.Muted) }
                Part(R.string.lecturer, course.lecturerName)
                Part(R.string.session_group, course.sessionGroups.find { it.id == course.mySessionGroupId }?.name)
                Part(R.string.nicknames, course.nicknames.joinToString { it.nickname })
                val theory = loaded.everyCourse.find { it.id == course.practicalOfCourseId }
                if (theory != null) CourseLink(stringResource(R.string.practical_of, theory.code)) { onOpen(theory) }
                for (practical in loaded.everyCourse.filter { it.practicalOfCourseId == course.id }) {
                    CourseLink(stringResource(R.string.practical_course, practical.code)) { onOpen(practical) }
                }
                WebsiteLink(stringResource(R.string.edit_on_website)) { context.openWebsite("/courses/${course.id}") }
            }
        }
    }
}

@Composable
private fun CourseLink(text: String, onClick: () -> Unit) = TextButton(onClick, Modifier.heightIn(min = 48.dp)) { Text(text) }

@Composable
private fun WeeklyClassRow(c: WeeklyClass, words: DateWords) {
    Card {
        Row(Modifier.semantics(mergeDescendants = true) {}.padding(12.dp, 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(painterResource(kindIcon(c.kind)), null, Modifier.size(20.dp), tint = Colour.MutedForeground.value)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                // A number that is no day of the week is left out: DayOfWeek would crash on it.
                val day = if (c.weekday in 1..7) DayOfWeek.of(c.weekday).getDisplayName(TextStyle.FULL, Locale.UK) else ""
                Text(
                    stringResource(R.string.weekly_class, day, words.time(c.startTime), words.time(c.endTime), kindName(c.kind)).trim(),
                    color = if (c.otherSessionGroup) Colour.MutedForeground.value else Colour.CardForeground.value,
                    style = MaterialTheme.typography.titleSmall,
                )
                val more = listOfNotNull(rhythm(c), dates(c, words), c.location, c.sessionGroupName)
                if (more.isNotEmpty()) Small(more.joinToString(" · "))
                if (c.otherSessionGroup) Badge(R.drawable.ic_users, stringResource(R.string.other_session_group), Colour.MutedForeground, Colour.Muted)
            }
        }
    }
}

@Composable
private fun rhythm(c: WeeklyClass) = when {
    c.repeatEveryWeeks > 1 -> stringResource(R.string.every_n_weeks, c.repeatEveryWeeks, c.startsWeek)
    c.startsWeek > 1 -> stringResource(R.string.from_week, c.startsWeek)
    else -> null
}

@Composable
private fun dates(c: WeeklyClass, words: DateWords): String? {
    val from = c.effectiveFrom
    val until = c.effectiveUntil
    if (from != null && until != null && until < from) return stringResource(R.string.never_met)
    return listOfNotNull(
        from?.let { stringResource(R.string.from_date, words.dayOfMonth(it)) },
        until?.let { stringResource(R.string.until_date, words.dayOfMonth(it)) },
    ).joinToString(" ").ifEmpty { null }
}

/** Nothing to tick or open, and never Overdue: an archived Course has nothing left to do. */
@Composable
private fun ArchivedDeadline(deadline: Deadline, words: DateWords) {
    val item = deadline.item
    Card {
        Column(Modifier.semantics(mergeDescendants = true) {}.padding(12.dp, 8.dp)) {
            Text(item.title, style = MaterialTheme.typography.titleSmall)
            Small("${kind(deadline)} · ${item.localDate?.let(words::dayAndYear) ?: stringResource(R.string.date_tba)}")
            if (item.submitted) Small(stringResource(R.string.submitted))
        }
    }
}

@Composable
private fun NoteRow(note: NoteSummary, words: DateWords, onOpen: () -> Unit) {
    Card {
        Column(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onOpen).heightIn(min = 48.dp).padding(12.dp, 8.dp)) {
            Text(note.title, style = MaterialTheme.typography.titleSmall)
            val files = note.attachmentCount
            val attached = if (files > 0) pluralStringResource(R.plurals.attachments_count, files, files) else null
            val from = if (note.fromWhatsApp) stringResource(R.string.from_whatsapp) else null
            Small(listOfNotNull(from, attached, words.dayOfMonth(note.updatedAt.inColombo().toLocalDate())).joinToString(" · "))
        }
    }
}
