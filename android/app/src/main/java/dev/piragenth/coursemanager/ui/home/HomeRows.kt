package dev.piragenth.coursemanager.ui.home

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
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.AutoChange
import dev.piragenth.coursemanager.api.LowAttendance
import dev.piragenth.coursemanager.api.SourceMessage
import dev.piragenth.coursemanager.ui.Badge
import dev.piragenth.coursemanager.ui.Card
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.theme.Colour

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
internal fun Source(message: SourceMessage, words: DateWords) {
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
