package dev.piragenth.coursemanager.ui.deadlines

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.ui.Badge
import dev.piragenth.coursemanager.ui.Card
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.courseColour
import dev.piragenth.coursemanager.ui.inColombo
import dev.piragenth.coursemanager.ui.theme.Colour
import dev.piragenth.coursemanager.ui.unknownWord
import java.time.Instant

@Composable
internal fun DeadlineRow(deadline: Deadline, model: StudentViewModel, words: DateWords, onOpen: () -> Unit) {
    val item = deadline.item
    val now = model.now
    val submitted = model.isSubmitted(item)
    Card {
        Row(Modifier.height(IntrinsicSize.Min)) {
            Box(Modifier.width(4.dp).fillMaxHeight().background(courseColour(item.courseColour).value))
            // Read as one sentence, and opens the details; the tick beside it is a control of its own.
            Column(
                Modifier
                    .weight(1f)
                    .fillMaxHeight()
                    .clickable(onClickLabel = stringResource(R.string.see_details), role = Role.Button, onClick = onOpen)
                    .heightIn(min = 56.dp)
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.Center,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    val icon = if (deadline.isAssignment) R.drawable.ic_file_text else R.drawable.ic_graduation_cap
                    Icon(painterResource(icon), null, Modifier.size(16.dp), tint = Colour.MutedForeground.value)
                    Small("${item.courseCode} · ${kind(deadline)}")
                }
                Text(item.title, color = if (submitted) Colour.MutedForeground.value else Colour.CardForeground.value, style = MaterialTheme.typography.titleSmall)
                Small(whenLine(deadline, now, words))
                val badge = if (submitted) DeadlineBadge.Submitted else deadline.badge(now)
                if (badge != null) Box(Modifier.padding(top = 4.dp)) { DeadlineBadge(badge) }
            }
            if (deadline.isAssignment) {
                val label = stringResource(R.string.mark_submitted, item.title)
                Checkbox(
                    submitted,
                    { model.tick(item) },
                    Modifier.align(Alignment.CenterVertically).size(48.dp).semantics { contentDescription = label },
                    enabled = model.canChange && !model.isChanging(item),
                )
            }
        }
    }
}

@Composable
internal fun kind(deadline: Deadline) = when (deadline.type) {
    Deadline.ASSIGNMENT -> stringResource(R.string.assignment)
    Deadline.EXAM -> stringResource(R.string.exam)
    else -> unknownWord(deadline.type)
}

@Composable
internal fun whenLine(deadline: Deadline, now: Instant, words: DateWords): String {
    val item = deadline.item
    val today = now.inColombo().toLocalDate()
    val date = item.localDate ?: return stringResource(R.string.date_tba)
    return if (item.dueDate != null) words.due(stringResource(R.string.due), date, item.dueTime, stringResource(R.string.time_not_announced), today)
    else words.due(stringResource(R.string.on), date, item.startTime, stringResource(R.string.time_tba), today)
}

@Composable
private fun DeadlineBadge(badge: DeadlineBadge) = when (badge) {
    DeadlineBadge.Submitted -> Badge(R.drawable.ic_circle_check, stringResource(R.string.submitted), Colour.Success, Colour.SuccessSubtle)
    DeadlineBadge.Overdue -> Badge(R.drawable.ic_circle_alert, stringResource(R.string.overdue), Colour.Destructive, Colour.DestructiveSubtle)
    DeadlineBadge.DueToday -> Badge(R.drawable.ic_clock, stringResource(R.string.due_today), Colour.Warning, Colour.WarningSubtle)
    DeadlineBadge.DueTomorrow -> Badge(R.drawable.ic_clock, stringResource(R.string.due_tomorrow), Colour.Warning, Colour.WarningSubtle)
    DeadlineBadge.Tba -> Badge(R.drawable.ic_calendar_clock, stringResource(R.string.tba), Colour.MutedForeground, Colour.Muted)
}
