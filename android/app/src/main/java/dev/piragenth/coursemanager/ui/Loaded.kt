package dev.piragenth.coursemanager.ui

import dev.piragenth.coursemanager.api.AttendanceKey
import dev.piragenth.coursemanager.api.AttendancePage
import dev.piragenth.coursemanager.api.AttendanceToday
import dev.piragenth.coursemanager.api.AutoChange
import dev.piragenth.coursemanager.api.Course
import dev.piragenth.coursemanager.api.Dashboard
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.api.DeadlineItem
import dev.piragenth.coursemanager.api.NoteSummary
import dev.piragenth.coursemanager.api.Occurrence
import dev.piragenth.coursemanager.api.OffDay
import dev.piragenth.coursemanager.api.Semester
import dev.piragenth.coursemanager.api.Settings
import dev.piragenth.coursemanager.api.WeeklyClass
import dev.piragenth.coursemanager.session.DeadlineRef
import dev.piragenth.coursemanager.session.SavedClass
import dev.piragenth.coursemanager.session.SavedCopy
import dev.piragenth.coursemanager.session.SavedCourse
import dev.piragenth.coursemanager.session.SavedDay
import dev.piragenth.coursemanager.session.SavedDeadline
import dev.piragenth.coursemanager.ui.deadlines.isOverdue
import dev.piragenth.coursemanager.ui.deadlines.localDate
import dev.piragenth.coursemanager.ui.timetable.key
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.temporal.TemporalAdjusters

/** One day of the timetable. [due] only names the Deadlines: what is shown comes from the lists, so a change is seen here too. */
data class Day(val classes: List<Occurrence>, val offDay: OffDay?, val due: List<DeadlineRef>)

/** What only an open Course shows. Never saved. [archived]: its Deadlines, newest first, when the Course is archived; those are in no other list. */
data class CoursePage(val id: String, val classes: List<WeeklyClass>, val notes: List<NoteSummary>, val archived: List<Deadline>)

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
    /** The month of [at], and that of the day the timetable shows. */
    val days: Map<LocalDate, Day>,
    val saved: Boolean = false,
    /** Archived ones too, in the server's order. Never saved, like the rest below. */
    val everyCourse: List<Course> = emptyList(),
    val semesters: List<Semester> = emptyList(),
    /** Only while Attendance is open. */
    val attendance: AttendancePage? = null,
    /** Only while a Course is open. */
    val course: CoursePage? = null,
) {
    val twelveHour get() = settings.defaults.timeFormat == "12h"
    val weekStart get() = if (settings.defaults.weekStart == "sunday") DayOfWeek.SUNDAY else DayOfWeek.MONDAY

    /** Yesterday's classes are never shown as today's. */
    fun isFromToday(now: Instant) = at.inColombo().toLocalDate() == now.inColombo().toLocalDate()

    /** Every day of it is here. Beside another month it may have only its first or last days, and the rest would look free. */
    fun hasMonth(month: YearMonth) = (1..month.lengthOfMonth()).all { month.atDay(it) in days }

    /** The 6 weeks that show [month], as the server sends them. */
    fun grid(month: YearMonth): List<LocalDate> {
        val first = month.atDay(1).with(TemporalAdjusters.previousOrSame(weekStart))
        return List(42) { first.plusDays(it.toLong()) }
    }

    /** With what has become overdue since. */
    fun overdue(now: Instant) = dashboard.overdue + dashboard.upcoming.filter { it.isOverdue(now) }

    /** Without what has become overdue, or an Exam whose day is over. */
    fun upcoming(now: Instant): List<Deadline> {
        val today = now.inColombo().toLocalDate()
        return dashboard.upcoming.filter { d -> !d.isOverdue(now) && d.item.localDate.let { it == null || it >= today } }
    }

    fun find(type: String, id: String): DeadlineItem? = (if (type == Deadline.ASSIGNMENT) assignments else exams).find { it.id == id }
        ?: (dashboard.overdue + dashboard.upcoming).find { it.type == type && it.item.id == id }?.item

    /** Today's classes: the dashboard's, or the timetable's once those are yesterday's. The saved copy has only the timetable's. Null when the day isn't there. */
    fun today(now: Instant): Day? {
        val day = days[now.inColombo().toLocalDate()]
        return if (isFromToday(now) && !saved) Day(dashboard.todaySessions, dashboard.todayOffDay, day?.due.orEmpty()) else day
    }

    /** Without what has been deleted, or moved to another day, since. Those of an archived Course are nowhere in the app. */
    fun due(date: LocalDate): List<Deadline> = days[date]?.due.orEmpty().mapNotNull { (type, id) ->
        find(type, id)?.takeIf { it.localDate == date }?.let { Deadline(type, it) }
    }

    /** The class whose [key] is written like this. */
    fun occurrence(key: String): Occurrence? =
        days.values.firstNotNullOfOrNull { day -> day.classes.find { it.key.toString() == key } }
            ?: (dashboard.todaySessions + attendance?.occurrences.orEmpty()).find { it.key.toString() == key }

    /** With the Attendance mark the server has now; null when it was cleared. */
    fun marked(key: AttendanceKey, status: String?): Loaded {
        fun List<Occurrence>.updated() = map { if (it.key == key) it.copy(attendance = status) else it }
        return copy(
            dashboard = dashboard.copy(todaySessions = dashboard.todaySessions.updated()),
            days = days.mapValues { (_, day) -> day.copy(classes = day.classes.updated()) },
            attendance = attendance?.run { copy(occurrences = occurrences.updated()) },
        )
    }

    /** With [item] as the server has it now. A new one is among Home's dated ones after the next load. */
    fun with(type: String, item: DeadlineItem): Loaded {
        fun List<Deadline>.updated() = map { if (it.type == type && it.item.id == item.id) it.copy(item = item) else it }
        fun List<DeadlineItem>.updated() = if (any { it.id == item.id }) map { if (it.id == item.id) item else it } else this + item
        if (type == Deadline.ASSIGNMENT) return copy(
            dashboard = dashboard.copy(overdue = dashboard.overdue.updated(), upcoming = dashboard.upcoming.updated()),
            assignments = assignments.updated(),
        )
        return copy(
            dashboard = dashboard.copy(
                upcoming = dashboard.upcoming.updated().filter { it.isAssignment || it.item.date != null },
                tbaExams = dashboard.tbaExams.updated().filter { it.date == null },
            ),
            exams = exams.updated(),
        )
    }

    /** Without the Deadline that was deleted. */
    fun without(type: String, id: String): Loaded {
        fun List<Deadline>.others() = filterNot { it.type == type && it.item.id == id }
        fun List<DeadlineItem>.others(of: String) = filterNot { type == of && it.id == id }
        return copy(
            dashboard = dashboard.copy(
                overdue = dashboard.overdue.others(),
                upcoming = dashboard.upcoming.others(),
                tbaExams = dashboard.tbaExams.others(Deadline.EXAM),
            ),
            assignments = assignments.others(Deadline.ASSIGNMENT),
            exams = exams.others(Deadline.EXAM),
        )
    }

    /** With an Auto Change as the server has it now. */
    fun changed(change: AutoChange): Loaded {
        fun List<AutoChange>.updated() = map { if (it.id == change.id) change else it }
        return copy(
            dashboard = dashboard.copy(highlightedChanges = dashboard.highlightedChanges.updated(), recentAutoChanges = dashboard.recentAutoChanges.updated()),
        )
    }

    fun toSaved() = SavedCopy(
        version = SavedCopy.VERSION,
        at = at,
        timeFormat = settings.defaults.timeFormat,
        weekStart = settings.defaults.weekStart,
        dueSoonDays = dashboard.dueSoonDays,
        sections = dashboard.sections,
        courses = courses.map { SavedCourse(it.id, it.code, it.colour) },
        days = days.map { (date, day) -> SavedDay(date, day.offDay?.kind, day.classes.map(::toSaved), day.due) },
        overdue = dashboard.overdue.map { toSaved(it.type, it.item) },
        upcoming = dashboard.upcoming.map { toSaved(it.type, it.item) },
        tbaExams = dashboard.tbaExams.map { toSaved(Deadline.EXAM, it) },
        assignments = assignments.map { toSaved(Deadline.ASSIGNMENT, it) },
        exams = exams.map { toSaved(Deadline.EXAM, it) },
    )
}

private fun toSaved(type: String, d: DeadlineItem) =
    SavedDeadline(type, d.id, d.courseId, d.courseCode, d.courseColour, d.title, d.dueDate, d.dueTime, d.date, d.startTime, d.dueAt, d.location, d.status)

private fun toSaved(c: Occurrence) = SavedClass(
    c.classSessionId, c.sessionChangeId, c.kind, c.date, c.startTime, c.endTime, c.location, c.originalDate, c.originalStartTime,
    c.status, c.courseCode, c.colour,
)

fun SavedCopy.toLoaded() = Loaded(
    at = at,
    dashboard = Dashboard(
        overdue = overdue.map(::toDeadline),
        todaySessions = emptyList(), // they are in [days]
        todayOffDay = null,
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
    courses = courses.map {
        Course(
            it.id, semesterId = "", it.code, name = "", lecturerName = null, it.colour, practicalOfCourseId = null, archivedAt = null,
            nicknames = emptyList(), sessionGroups = emptyList(), mySessionGroupId = null,
        )
    },
    settings = Settings(Settings.Defaults(timeFormat, weekStart)),
    days = days.associate { day -> day.date to Day(day.classes.map(::toClass), day.offDayKind?.let { OffDay(it, name = null) }, day.due) },
    saved = true,
)

private fun toDeadline(d: SavedDeadline) = Deadline(d.type, toItem(d))

private fun toItem(d: SavedDeadline) =
    DeadlineItem(d.id, d.courseId, d.courseCode, d.courseColour, d.title, d.dueDate, d.dueTime, d.date, d.startTime, d.dueAt, d.status, d.location)

/** Without what isn't saved. A class of the saved copy can't be changed, so its Course and version aren't asked for. */
private fun toClass(c: SavedClass) = Occurrence(
    c.classSessionId, courseId = "", c.sessionChangeId, sessionChangeVersion = null, c.kind, c.date, c.startTime, c.endTime, c.location, c.originalDate,
    c.originalStartTime, c.status, c.courseCode, c.colour, sessionGroupName = null, attendance = null, onlineLink = null, onlineLinkEvery = false,
    onlineLinkFrom = null, recordingLink = null, recordingError = null,
)
