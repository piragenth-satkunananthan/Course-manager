package dev.piragenth.coursemanager.ui.deadlines

import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.api.DeadlineItem
import dev.piragenth.coursemanager.ui.COLOMBO
import dev.piragenth.coursemanager.ui.inColombo
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalTime
import java.time.temporal.TemporalAdjusters

// The website's rules (src/lib/deadline-groups.ts, deadline-date.ts), worked out on the phone because a saved copy is read
// at a later time than it was made. Both are tested with tests/deadline-cases.json: change them together.

/** The day it falls on, in Colombo. An Exam's may be to be announced. */
val DeadlineItem.localDate get() = dueDate ?: date

/** An Assignment not submitted, whose due moment (the server's: 23:59 when it has no time) has passed. */
fun Deadline.isOverdue(now: Instant) = isAssignment && !item.submitted && item.dueAt != null && item.dueAt < now

enum class DeadlineBadge { Submitted, Overdue, DueToday, DueTomorrow, Tba }

fun Deadline.badge(now: Instant): DeadlineBadge? {
    val today = now.inColombo().toLocalDate()
    return when {
        !isAssignment -> DeadlineBadge.Tba.takeIf { item.localDate == null }
        item.submitted -> DeadlineBadge.Submitted
        isOverdue(now) -> DeadlineBadge.Overdue
        item.localDate == today -> DeadlineBadge.DueToday
        item.localDate == today.plusDays(1) -> DeadlineBadge.DueTomorrow
        else -> null
    }
}

enum class DeadlineGroup { Overdue, ThisWeek, Later, Tba, Earlier }

/** Every group that has something, in the website's order. "This week" is today until the last day of the Student's week. */
fun groupDeadlines(deadlines: List<Deadline>, now: Instant, weekStart: DayOfWeek): Map<DeadlineGroup, List<Deadline>> {
    val today = now.inColombo().toLocalDate()
    val weekEnd = today.with(TemporalAdjusters.nextOrSame(weekStart.minus(1)))
    val groups = deadlines.groupBy {
        val date = it.item.localDate
        when {
            it.isOverdue(now) -> DeadlineGroup.Overdue
            date == null -> DeadlineGroup.Tba
            date < today -> DeadlineGroup.Earlier // submitted Assignments and held Exams
            date <= weekEnd -> DeadlineGroup.ThisWeek
            else -> DeadlineGroup.Later
        }
    }
    return DeadlineGroup.entries.filter { it in groups }.associateWith { group ->
        val soonest = groups.getValue(group).sortedBy(::moment)
        if (group == DeadlineGroup.Earlier) soonest.reversed() else soonest
    }
}

/** An Exam with no time counts as 23:59 on its day. */
private fun moment(deadline: Deadline): Instant =
    deadline.item.dueAt ?: deadline.item.localDate?.atTime(LocalTime.of(23, 59))?.atZone(COLOMBO)?.toInstant() ?: Instant.MAX
