package dev.piragenth.coursemanager.ui.home

import androidx.annotation.DrawableRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.AutoChange
import dev.piragenth.coursemanager.api.ClassToday
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.api.DeadlineItem
import dev.piragenth.coursemanager.api.LowAttendance
import dev.piragenth.coursemanager.api.SourceMessage
import dev.piragenth.coursemanager.ui.COLOMBO
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.inColombo
import dev.piragenth.coursemanager.ui.theme.Colour
import java.time.Instant
import java.time.LocalDate

@Composable
private fun Card(modifier: Modifier = Modifier, border: Colour = Colour.Border, content: @Composable () -> Unit) {
    Surface(
        modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.medium,
        color = Colour.Card.value,
        contentColor = Colour.CardForeground.value,
        border = BorderStroke(1.dp, border.value),
        content = content,
    )
}

/** Always an icon and a word, never the colour alone. */
@Composable
private fun Badge(@DrawableRes icon: Int, text: String, colour: Colour, background: Colour) {
    Row(
        Modifier.background(background.value, MaterialTheme.shapes.small).padding(horizontal = 8.dp, vertical = 2.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(painterResource(icon), null, Modifier.size(12.dp), tint = colour.value)
        Text(text, color = colour.value, style = MaterialTheme.typography.labelMedium)
    }
}

@Composable
private fun Small(text: String, modifier: Modifier = Modifier) =
    Text(text, modifier, color = Colour.MutedForeground.value, style = MaterialTheme.typography.bodyMedium)

/** The Course's colour; a colour this version doesn't know is slate. The Course code always stands beside it. */
private fun courseColour(name: String) = when (name) {
    "blue" -> Colour.CourseBlue
    "violet" -> Colour.CourseViolet
    "pink" -> Colour.CoursePink
    "orange" -> Colour.CourseOrange
    "cyan" -> Colour.CourseCyan
    "olive" -> Colour.CourseOlive
    else -> Colour.CourseSlate
}

/** A word the app doesn't know, as the server sent it: "guest_talk" is "Guest talk". */
private fun unknownWord(word: String) = word.replace('_', ' ').replaceFirstChar { it.uppercase() }

// --- Deadlines ---

@Composable
internal fun DeadlineRow(deadline: Deadline, submitted: Boolean, ticking: Boolean, now: Instant, words: DateWords, onTick: () -> Unit) {
    val item = deadline.item
    val today = now.inColombo().toLocalDate()
    Card {
        Row(Modifier.height(IntrinsicSize.Min)) {
            Box(Modifier.width(4.dp).fillMaxHeight().background(courseColour(item.courseColour).value))
            // Read as one sentence; the tick beside it is a control of its own.
            Column(
                Modifier.weight(1f).heightIn(min = 56.dp).semantics(mergeDescendants = true) {}.padding(horizontal = 12.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.Center,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    val icon = if (deadline.isAssignment) R.drawable.ic_file_text else R.drawable.ic_graduation_cap
                    Icon(painterResource(icon), null, Modifier.size(16.dp), tint = Colour.MutedForeground.value)
                    Small("${item.courseCode} · ${kind(deadline)}")
                }
                Text(item.title, color = if (submitted) Colour.MutedForeground.value else Colour.CardForeground.value, style = MaterialTheme.typography.titleSmall)
                Small(whenLine(deadline, today, words))
                DeadlineBadge(deadline, submitted, now, today)
            }
            if (deadline.isAssignment) {
                val label = stringResource(R.string.mark_submitted, item.title)
                Checkbox(
                    submitted,
                    { onTick() },
                    Modifier.align(Alignment.CenterVertically).size(48.dp).semantics { contentDescription = label },
                    enabled = !ticking,
                )
            }
        }
    }
}

@Composable
private fun kind(deadline: Deadline) = when (deadline.type) {
    Deadline.ASSIGNMENT -> stringResource(R.string.assignment)
    Deadline.EXAM -> stringResource(R.string.exam)
    else -> unknownWord(deadline.type)
}

@Composable
private fun whenLine(deadline: Deadline, today: LocalDate, words: DateWords): String {
    val item = deadline.item
    val date = item.localDate ?: return stringResource(R.string.date_tba)
    return if (item.dueDate != null) words.due(stringResource(R.string.due), date, item.dueTime, stringResource(R.string.time_not_announced), today)
    else words.due(stringResource(R.string.on), date, item.startTime, stringResource(R.string.time_tba), today)
}

/** The day it falls on, in Colombo. */
internal val DeadlineItem.localDate get() = dueDate ?: date

@Composable
private fun DeadlineBadge(deadline: Deadline, submitted: Boolean, now: Instant, today: LocalDate) {
    val item = deadline.item
    Column(Modifier.padding(top = 4.dp)) {
        when {
            !deadline.isAssignment ->
                if (item.localDate == null) Badge(R.drawable.ic_calendar_clock, stringResource(R.string.tba), Colour.MutedForeground, Colour.Muted)
            submitted -> Badge(R.drawable.ic_circle_check, stringResource(R.string.submitted), Colour.Success, Colour.SuccessSubtle)
            item.dueAt != null && item.dueAt < now -> Badge(R.drawable.ic_circle_alert, stringResource(R.string.overdue), Colour.Destructive, Colour.DestructiveSubtle)
            item.dueDate == today -> Badge(R.drawable.ic_clock, stringResource(R.string.due_today), Colour.Warning, Colour.WarningSubtle)
            item.dueDate == today.plusDays(1) -> Badge(R.drawable.ic_clock, stringResource(R.string.due_tomorrow), Colour.Warning, Colour.WarningSubtle)
        }
    }
}

// --- Today's classes ---

@Composable
internal fun ClassRow(session: ClassToday, now: Instant, words: DateWords) {
    val starts = session.date.atTime(session.startTime).atZone(COLOMBO).toInstant()
    val ends = session.date.atTime(session.endTime).atZone(COLOMBO).toInstant()
    val started = !session.cancelled && starts <= now
    Card {
        Row(
            Modifier.height(IntrinsicSize.Min).heightIn(min = 56.dp).semantics(mergeDescendants = true) {}.padding(12.dp, 8.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            val from = words.time(session.startTime)
            val to = words.time(session.endTime)
            val times = stringResource(R.string.from_to, from, to)
            Column(Modifier.widthIn(min = 48.dp).clearAndSetSemantics { contentDescription = times }) {
                Text(from, style = MaterialTheme.typography.labelLarge)
                Small(to)
            }
            Box(Modifier.width(4.dp).fillMaxHeight().background(courseColour(session.colour).value, MaterialTheme.shapes.small))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    val colour = if (session.cancelled) Colour.MutedForeground.value else Colour.CardForeground.value
                    Icon(painterResource(kindIcon(session.kind)), null, Modifier.size(16.dp), tint = colour)
                    Text(
                        "${session.courseCode} ${classKind(session.kind)}",
                        color = colour,
                        textDecoration = if (session.cancelled) TextDecoration.LineThrough else null,
                        style = MaterialTheme.typography.titleSmall,
                    )
                }
                val place = listOfNotNull(session.location, session.sessionGroupName)
                if (place.isNotEmpty()) Small(place.joinToString(" · "))
                ClassBadges(session, started && now < ends, started, words)
            }
        }
    }
}

@DrawableRes
private fun kindIcon(kind: String) = when (kind) {
    "tutorial" -> R.drawable.ic_users
    "lab" -> R.drawable.ic_flask_conical
    else -> R.drawable.ic_presentation
}

@Composable
private fun classKind(kind: String) = when (kind) {
    "lecture" -> stringResource(R.string.lecture)
    "tutorial" -> stringResource(R.string.tutorial)
    "lab" -> stringResource(R.string.lab)
    else -> unknownWord(kind)
}

@Composable
private fun ClassBadges(session: ClassToday, now: Boolean, started: Boolean, words: DateWords) {
    FlowRow(
        Modifier.padding(top = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (now) Badge(R.drawable.ic_circle_dot, stringResource(R.string.now), Colour.PrimaryForeground, Colour.Primary)
        when (session.status) {
            "cancelled" -> Badge(R.drawable.ic_ban, stringResource(R.string.cancelled), Colour.MutedForeground, Colour.Muted)
            "rescheduled" -> {
                val day = session.originalDate?.takeIf { it != session.date }?.let(words::day)
                val was = listOfNotNull(day, session.originalStartTime?.let(words::time)).joinToString(", ")
                Badge(R.drawable.ic_arrow_right_left, stringResource(R.string.moved_from, was), Colour.Warning, Colour.WarningSubtle)
            }
            "extra" -> Badge(R.drawable.ic_circle_plus, stringResource(R.string.extra_session), Colour.Primary, Colour.PrimarySubtle)
        }
        if (session.onlineLink != null && !session.cancelled) {
            Badge(R.drawable.ic_video, stringResource(R.string.online), Colour.MutedForeground, Colour.Muted)
        }
        if (started) {
            when (session.attendance) {
                "present" -> Badge(R.drawable.ic_circle_check, stringResource(R.string.present), Colour.Success, Colour.SuccessSubtle)
                "absent" -> Badge(R.drawable.ic_circle_x, stringResource(R.string.absent), Colour.Warning, Colour.WarningSubtle)
                "excused" -> Badge(R.drawable.ic_circle_minus, stringResource(R.string.excused), Colour.MutedForeground, Colour.Muted)
            }
        }
    }
}

@Composable
internal fun AttendanceRow(course: LowAttendance) {
    Card(border = Colour.Destructive) {
        Row(Modifier.semantics(mergeDescendants = true) {}.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(painterResource(R.drawable.ic_triangle_alert), null, Modifier.size(20.dp), tint = Colour.Destructive.value)
            val rate = course.ratePercent?.let { stringResource(R.string.percent, it) } ?: stringResource(R.string.no_marks_yet)
            Text(stringResource(R.string.attendance_low, course.courseCode, rate, course.minPercent), style = MaterialTheme.typography.bodyMedium)
        }
    }
}

// --- What the AI changed ---

@Composable
internal fun AutoChangeRow(change: AutoChange, words: DateWords) {
    Card {
        Column(Modifier.padding(12.dp)) {
            Column(Modifier.semantics(mergeDescendants = true) {}) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(painterResource(R.drawable.ic_sparkles), null, Modifier.size(20.dp), tint = Colour.Primary.value)
                    Text(
                        change.summary,
                        color = if (change.undoneAt != null) Colour.MutedForeground.value else Colour.CardForeground.value,
                        textDecoration = if (change.undoneAt != null) TextDecoration.LineThrough else null,
                        style = MaterialTheme.typography.titleSmall,
                    )
                }
                FlowRow(
                    Modifier.padding(top = 4.dp),
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    when (change.risk) {
                        "moved_later" -> Badge(R.drawable.ic_arrow_right_left, stringResource(R.string.moved_later), Colour.Warning, Colour.WarningSubtle)
                        "cancelled" -> Badge(R.drawable.ic_ban, stringResource(R.string.cancelled), Colour.Warning, Colour.WarningSubtle)
                        "timetable" -> Badge(R.drawable.ic_calendar_clock, stringResource(R.string.timetable_changed), Colour.Warning, Colour.WarningSubtle)
                    }
                    if (change.undoneAt != null) Badge(R.drawable.ic_circle_check, stringResource(R.string.undone), Colour.MutedForeground, Colour.Muted)
                }
            }
            change.sources.forEach { Source(it, words) }
        }
    }
}

/** The message a change came from: two lines of it, and the rest when asked. */
@Composable
private fun Source(message: SourceMessage, words: DateWords) {
    var whole by rememberSaveable { mutableStateOf(false) }
    var cut by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.padding(top = 8.dp)) {
        Small(stringResource(R.string.from_message, listOfNotNull(message.groupSubject, message.senderName, words.moment(message.sentAt)).joinToString(" · ")))
        if (message.text == null) return@Column
        Row(Modifier.height(IntrinsicSize.Min).padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.width(2.dp).fillMaxHeight().background(Colour.Border.value))
            Text(
                stringResource(R.string.quote, message.text),
                maxLines = if (whole) Int.MAX_VALUE else 2,
                overflow = TextOverflow.Ellipsis,
                onTextLayout = { if (!whole) cut = it.hasVisualOverflow },
                style = MaterialTheme.typography.bodyMedium,
            )
        }
        if (cut) {
            TextButton({ whole = !whole }, Modifier.heightIn(min = 48.dp)) { Text(stringResource(if (whole) R.string.show_less else R.string.show_more)) }
        }
    }
}
