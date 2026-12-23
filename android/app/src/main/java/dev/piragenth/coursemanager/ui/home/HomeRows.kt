package dev.piragenth.coursemanager.ui.home

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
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
import dev.piragenth.coursemanager.api.LowAttendance
import dev.piragenth.coursemanager.api.SourceMessage
import dev.piragenth.coursemanager.ui.Badge
import dev.piragenth.coursemanager.ui.COLOMBO
import dev.piragenth.coursemanager.ui.Card
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.courseColour
import dev.piragenth.coursemanager.ui.theme.Colour
import dev.piragenth.coursemanager.ui.unknownWord
import java.time.Instant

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
