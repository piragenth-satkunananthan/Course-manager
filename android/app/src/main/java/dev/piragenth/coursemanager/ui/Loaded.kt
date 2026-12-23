package dev.piragenth.coursemanager.ui

import dev.piragenth.coursemanager.api.AttendanceToday
import dev.piragenth.coursemanager.api.ClassToday
import dev.piragenth.coursemanager.api.Course
import dev.piragenth.coursemanager.api.Dashboard
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.api.DeadlineItem
import dev.piragenth.coursemanager.api.OffDay
import dev.piragenth.coursemanager.api.Settings
import dev.piragenth.coursemanager.session.SavedClass
import dev.piragenth.coursemanager.session.SavedCopy
import dev.piragenth.coursemanager.session.SavedCourse
import dev.piragenth.coursemanager.session.SavedDeadline
import dev.piragenth.coursemanager.ui.deadlines.isOverdue
import dev.piragenth.coursemanager.ui.deadlines.localDate
import java.time.DayOfWeek
import java.time.Instant

/**
 * All the screens show, asked for at one moment ([at]). [saved]: it is the phone's own copy, which has only the fields of
 * [SavedCopy]. Time goes on after it was loaded, so what depends on it is asked with the time now.
 */
data class Loaded(
    val at: Instant,
    val dashboard: Dashboard,
    /** Deadlines and Courses that aren't archived. */
    val assignments: List<DeadlineItem>,
    val exams: List<DeadlineItem>,
    val courses: List<Course>,
    val settings: Settings,
    val saved: Boolean = false,
) {
    val twelveHour get() = settings.defaults.timeFormat == "12h"
    val weekStart get() = if (settings.defaults.weekStart == "sunday") DayOfWeek.SUNDAY else DayOfWeek.MONDAY

    /** Yesterday's classes are never shown as today's. */
    fun isFromToday(now: Instant) = at.inColombo().toLocalDate() == now.inColombo().toLocalDate()

    /** With what has become overdue since. */
    fun overdue(now: Instant) = dashboard.overdue + dashboard.upcoming.filter { it.isOverdue(now) }

    /** Without what has become overdue, or an Exam whose day is over. */
    fun upcoming(now: Instant): List<Deadline> {
        val today = now.inColombo().toLocalDate()
        return dashboard.upcoming.filter { d -> !d.isOverdue(now) && d.item.localDate.let { it == null || it >= today } }
    }

    fun find(type: String, id: String): DeadlineItem? = (if (type == Deadline.ASSIGNMENT) assignments else exams).find { it.id == id }
        ?: (dashboard.overdue + dashboard.upcoming).find { it.type == type && it.item.id == id }?.item

    /** With the Assignment [item] as the server has it now. A new one is on Home after the next load. */
    fun with(item: DeadlineItem): Loaded {
        fun List<Deadline>.updated() = map { if (it.isAssignment && it.item.id == item.id) it.copy(item = item) else it }
        return copy(
            dashboard = dashboard.copy(overdue = dashboard.overdue.updated(), upcoming = dashboard.upcoming.updated()),
            assignments = if (assignments.any { it.id == item.id }) assignments.map { if (it.id == item.id) item else it } else assignments + item,
        )
    }

    /** Without the Assignment that was deleted. */
    fun without(id: String): Loaded {
        fun List<Deadline>.others() = filterNot { it.isAssignment && it.item.id == id }
        return copy(
            dashboard = dashboard.copy(overdue = dashboard.overdue.others(), upcoming = dashboard.upcoming.others()),
            assignments = assignments.filterNot { it.id == id },
        )
    }

    fun toSaved() = SavedCopy(
        version = SavedCopy.VERSION,
        at = at,
        timeFormat = settings.defaults.timeFormat,
        weekStart = settings.defaults.weekStart,
        dueSoonDays = dashboard.dueSoonDays,
        sections = dashboard.sections,
        offDayKind = dashboard.todayOffDay?.kind,
        courses = courses.map { SavedCourse(it.id, it.code, it.colour) },
        classes = dashboard.todaySessions.map(::toSaved),
        overdue = dashboard.overdue.map { toSaved(it.type, it.item) },
        upcoming = dashboard.upcoming.map { toSaved(it.type, it.item) },
        tbaExams = dashboard.tbaExams.map { toSaved(Deadline.EXAM, it) },
        assignments = assignments.map { toSaved(Deadline.ASSIGNMENT, it) },
        exams = exams.map { toSaved(Deadline.EXAM, it) },
    )
}

private fun toSaved(type: String, d: DeadlineItem) =
    SavedDeadline(type, d.id, d.courseId, d.courseCode, d.courseColour, d.title, d.dueDate, d.dueTime, d.date, d.startTime, d.dueAt, d.location, d.status)

private fun toSaved(c: ClassToday) = SavedClass(
    c.classSessionId, c.sessionChangeId, c.kind, c.date, c.startTime, c.endTime, c.location, c.originalDate, c.originalStartTime,
    c.status, c.courseCode, c.colour,
)

fun SavedCopy.toLoaded() = Loaded(
    at = at,
    dashboard = Dashboard(
        overdue = overdue.map(::toDeadline),
        todaySessions = classes.map(::toClass),
        todayOffDay = offDayKind?.let { OffDay(it, name = null) },
        attendance = AttendanceToday(unmarked = 0, red = emptyList()),
        upcoming = upcoming.map(::toDeadline),
        tbaExams = tbaExams.map(::toItem),
        highlightedChanges = emptyList(),
        recentAutoChanges = emptyList(),
        banners = emptyList(),
        dueSoonDays = dueSoonDays,
        sections = sections,
    ),
    assignments = assignments.map(::toItem),
    exams = exams.map(::toItem),
    courses = courses.map { Course(it.id, semesterId = "", it.code, it.colour, archivedAt = null) },
    settings = Settings(Settings.Defaults(timeFormat, weekStart)),
    saved = true,
)

private fun toDeadline(d: SavedDeadline) = Deadline(d.type, toItem(d))

private fun toItem(d: SavedDeadline) =
    DeadlineItem(d.id, d.courseId, d.courseCode, d.courseColour, d.title, d.dueDate, d.dueTime, d.date, d.startTime, d.dueAt, d.status, d.location)

private fun toClass(c: SavedClass) = ClassToday(
    c.classSessionId, c.sessionChangeId, c.kind, c.date, c.startTime, c.endTime, c.location, c.originalDate, c.originalStartTime,
    c.status, c.courseCode, c.colour, sessionGroupName = null, attendance = null, onlineLink = null,
)
