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
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.Course
import dev.piragenth.coursemanager.ui.Card
import dev.piragenth.coursemanager.ui.CourseRoute
import dev.piragenth.coursemanager.ui.Fold
import dev.piragenth.coursemanager.ui.Frame
import dev.piragenth.coursemanager.ui.Loaded
import dev.piragenth.coursemanager.ui.MainScaffold
import dev.piragenth.coursemanager.ui.NotLoaded
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.WebsiteLink
import dev.piragenth.coursemanager.ui.courseColour
import dev.piragenth.coursemanager.ui.home.Heading
import dev.piragenth.coursemanager.ui.openWebsite
import dev.piragenth.coursemanager.ui.theme.Colour

/** The scrolling part of Courses, for tests. */
const val COURSES_LIST = "courses"

/** Every Course under its Semester, and the archived ones. They are added and changed on the website. */
@Composable
fun CoursesScreen(model: StudentViewModel, frame: Frame) {
    MainScaffold(stringResource(R.string.courses), model, frame) { loaded ->
        // Names aren't kept on the phone (A9).
        if (loaded.saved) Box(Modifier.fillMaxSize().padding(16.dp)) { NotLoaded(model, R.string.courses_need_connection, R.string.part_not_loaded) }
        else CourseList(loaded) { frame.onOpen(CourseRoute(it.id)) }
    }
}

@Composable
private fun CourseList(loaded: Loaded, onOpen: (Course) -> Unit) {
    var archivedOpen by rememberSaveable { mutableStateOf(false) }
    val archived = loaded.everyCourse - loaded.courses.toSet()
    LazyColumn(
        Modifier.fillMaxSize().testTag(COURSES_LIST),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (loaded.courses.isEmpty()) {
            item("no courses") {
                val context = LocalContext.current
                Column {
                    Text(stringResource(R.string.no_courses), color = Colour.MutedForeground.value)
                    WebsiteLink(stringResource(R.string.add_course_on_website)) { context.openWebsite("/courses") }
                }
            }
        }
        for (semester in loaded.semesters.sortedByDescending { it.isCurrent }) {
            val courses = loaded.courses.filter { it.semesterId == semester.id }
            if (courses.isEmpty()) continue
            item("semester ${semester.id}") { Heading(semester.name) }
            items(courses, { it.id }) { CourseRow(it, loaded, semester = null) { onOpen(it) } }
        }
        if (archived.isEmpty()) return@LazyColumn
        item("archived") { Fold(stringResource(R.string.archived_count, archived.size), archivedOpen) { archivedOpen = !archivedOpen } }
        if (archivedOpen) {
            items(archived, { it.id }) { course -> CourseRow(course, loaded, loaded.semesters.find { it.id == course.semesterId }?.name) { onOpen(course) } }
        }
    }
}

@Composable
private fun CourseRow(course: Course, loaded: Loaded, semester: String?, onOpen: () -> Unit) {
    val practicalOf = loaded.everyCourse.find { it.id == course.practicalOfCourseId }
    Card {
        Row(
            Modifier.height(IntrinsicSize.Min).clickable(onClickLabel = stringResource(R.string.see_details), role = Role.Button, onClick = onOpen),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.width(4.dp).fillMaxHeight().background(courseColour(course.colour).value))
            Column(Modifier.weight(1f).heightIn(min = 56.dp).padding(12.dp, 8.dp), verticalArrangement = Arrangement.Center) {
                Text("${course.code} ${course.name}", style = MaterialTheme.typography.titleSmall)
                if (practicalOf != null) Small(stringResource(R.string.practical_of, practicalOf.code))
                if (course.lecturerName != null) Small(course.lecturerName)
                if (semester != null) Small(semester)
            }
            Icon(painterResource(R.drawable.ic_chevron_right), null, Modifier.padding(end = 12.dp).size(20.dp), tint = Colour.MutedForeground.value)
        }
    }
}
