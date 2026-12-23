package dev.piragenth.coursemanager.ui.deadlines

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.Course
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.Frame
import dev.piragenth.coursemanager.ui.Loaded
import dev.piragenth.coursemanager.ui.MainScaffold
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.WebsiteLink
import dev.piragenth.coursemanager.ui.openWebsite
import dev.piragenth.coursemanager.ui.theme.Colour

/** The scrolling part of Deadlines, for tests. */
const val DEADLINES_LIST = "deadlines"

/** All Assignments or Exams, with the website's filters and groups. */
@Composable
fun DeadlinesScreen(model: StudentViewModel, frame: Frame) {
    MainScaffold(stringResource(R.string.deadlines), model, frame) { loaded -> Lists(loaded, model) }
}

@Composable
private fun Lists(loaded: Loaded, model: StudentViewModel) {
    var exams by rememberSaveable { mutableStateOf(false) }
    var submitted by rememberSaveable { mutableStateOf(false) }
    var courseId by rememberSaveable { mutableStateOf<String?>(null) }
    val course = loaded.courses.find { it.id == courseId } // null too when it has been archived meanwhile
    val words = DateWords(LocalResources.current, loaded.twelveHour)
    val details = rememberDetails()

    val all = if (exams) loaded.exams.map { Deadline(Deadline.EXAM, it) }
    else loaded.assignments.filter { it.submitted == submitted }.map { Deadline(Deadline.ASSIGNMENT, it) }
    val shown = all.filter { course == null || it.item.courseId == course.id }

    LazyColumn(
        Modifier.fillMaxSize().testTag(DEADLINES_LIST),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 88.dp) /* clear of the add button */,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item("filters") {
            Column {
                Choice(listOf(false to R.string.assignments, true to R.string.exams), exams) { exams = it }
                if (!exams) Choice(listOf(false to R.string.to_do, true to R.string.submitted), submitted) { submitted = it }
                if (loaded.courses.isNotEmpty()) CourseChoice(loaded.courses, course) { courseId = it?.id }
            }
        }
        if (shown.isEmpty()) item("none") { Nothing(loaded, exams, submitted, course) }
        for ((group, deadlines) in groupDeadlines(shown, model.now, loaded.weekStart)) {
            item(group.name) { GroupHeading(group, deadlines.size) }
            items(deadlines, { "${it.type} ${it.item.id}" }) { DeadlineRow(it, model, words) { details.open(it) } }
        }
    }
    DeadlineDetails(details, loaded, model, words)
}

/** One of two, as chips: they wrap when the text is large. */
@Composable
private fun Choice(options: List<Pair<Boolean, Int>>, chosen: Boolean, onChoose: (Boolean) -> Unit) {
    FlowRow(Modifier.selectableGroup(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for ((value, label) in options) {
            FilterChip(
                value == chosen,
                { onChoose(value) },
                { Text(stringResource(label)) },
                Modifier.semantics { role = Role.RadioButton },
                leadingIcon = if (value == chosen) ({ ChosenIcon() }) else null,
            )
        }
    }
}

/** What is chosen isn't shown by colour alone. */
@Composable
private fun ChosenIcon() = Icon(painterResource(R.drawable.ic_check), null, Modifier.size(18.dp))

@Composable
private fun CourseChoice(courses: List<Course>, chosen: Course?, onChoose: (Course?) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        FilterChip(
            chosen != null,
            { open = true },
            { Text(chosen?.code ?: stringResource(R.string.all_courses)) },
            Modifier.semantics { role = Role.DropdownList },
            leadingIcon = if (chosen != null) ({ ChosenIcon() }) else null,
            trailingIcon = { Icon(painterResource(R.drawable.ic_chevron_down), null, Modifier.size(18.dp)) },
        )
        DropdownMenu(open, { open = false }) {
            for (course in listOf(null) + courses) {
                DropdownMenuItem(
                    { Text(course?.code ?: stringResource(R.string.all_courses)) },
                    onClick = {
                        open = false
                        onChoose(course)
                    },
                )
            }
        }
    }
}

@Composable
private fun GroupHeading(group: DeadlineGroup, count: Int) {
    val name = when (group) {
        DeadlineGroup.Overdue -> R.string.overdue
        DeadlineGroup.ThisWeek -> R.string.this_week
        DeadlineGroup.Later -> R.string.later
        DeadlineGroup.Tba -> R.string.date_tba
        DeadlineGroup.Earlier -> R.string.earlier
    }
    Text(
        "${stringResource(name)} ($count)",
        Modifier.padding(top = 16.dp).semantics { heading() },
        color = if (group == DeadlineGroup.Overdue) Colour.Destructive.value else Colour.Foreground.value,
        style = MaterialTheme.typography.titleLarge,
    )
}

/** The website's words for an empty list. */
@Composable
private fun Nothing(loaded: Loaded, exams: Boolean, submitted: Boolean, course: Course?) {
    val context = LocalContext.current
    Column(Modifier.padding(top = 16.dp)) {
        if (loaded.courses.isEmpty()) {
            Text(stringResource(R.string.no_courses), color = Colour.MutedForeground.value)
            WebsiteLink(stringResource(R.string.add_course_on_website)) { context.openWebsite("/courses") }
            return@Column
        }
        val what = stringResource(if (exams) R.string.none_exams else if (submitted) R.string.none_submitted else R.string.none_to_do)
        val none = if (course == null) stringResource(R.string.none, what) else stringResource(R.string.none_for_course, what, course.code)
        val hint = stringResource(if (submitted && !exams) R.string.submitted_show_here else R.string.new_ones_show_here)
        Text("$none $hint", color = Colour.MutedForeground.value)
    }
}
