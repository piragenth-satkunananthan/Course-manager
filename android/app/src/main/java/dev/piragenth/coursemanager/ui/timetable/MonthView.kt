package dev.piragenth.coursemanager.ui.timetable

import android.content.res.Resources
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.api.Occurrence
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.Loaded
import dev.piragenth.coursemanager.ui.NotLoaded
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.courseColour
import dev.piragenth.coursemanager.ui.deadlines.isOverdue
import dev.piragenth.coursemanager.ui.home.offDayKind
import dev.piragenth.coursemanager.ui.theme.Colour
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.TextStyle
import java.util.Locale

/** The scrolling part of Month, for tests. */
const val MONTH = "month"

private const val MOST_DOTS = 4
private const val MOST_MARKS = 2

/** The website's month. Seven days fit side by side only from edge to edge, so a day shows dots and icons, and says the rest. */
@Composable
internal fun MonthView(loaded: Loaded, model: StudentViewModel, words: DateWords, onOpen: (LocalDate) -> Unit) {
    val month = YearMonth.from(model.day)
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).testTag(MONTH).padding(bottom = 88.dp) /* clear of the add button */) {
        if (!loaded.hasMonth(month)) {
            Box(Modifier.padding(16.dp)) {
                NotLoaded(model, R.string.month_needs_connection, R.string.month_not_loaded, waiting = model.loading || model.problem == null)
            }
            return@Column
        }
        val days = loaded.grid(month)
        Row(Modifier.semantics { hideFromAccessibility() } /* each day says its own */) {
            for (day in days.take(7)) {
                Text(
                    day.dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.UK).take(2),
                    Modifier.weight(1f).padding(vertical = 4.dp),
                    color = Colour.MutedForeground.value,
                    textAlign = TextAlign.Center,
                    style = MaterialTheme.typography.labelMedium,
                )
            }
        }
        for (week in days.chunked(7)) {
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
                for (date in week) DayCell(date, inMonth = YearMonth.from(date) == month, loaded, model, words, Modifier.weight(1f).fillMaxHeight()) { onOpen(date) }
            }
        }
    }
}

@Composable
private fun DayCell(date: LocalDate, inMonth: Boolean, loaded: Loaded, model: StudentViewModel, words: DateWords, modifier: Modifier, onOpen: () -> Unit) {
    val sentence = daySentence(date, loaded, model, words, LocalResources.current)
    val day = loaded.days[date]
    val isToday = date == model.today
    Column(
        modifier
            .border(0.5.dp, Colour.Border.value)
            .clickable(onClickLabel = stringResource(R.string.see_day), role = Role.Button, onClick = onOpen)
            .heightIn(min = 56.dp)
            .padding(4.dp)
            .clearAndSetSemantics { contentDescription = sentence },
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(
            "${date.dayOfMonth}",
            (if (isToday) Modifier.border(2.dp, Colour.Primary.value, CircleShape) else Modifier).padding(horizontal = 6.dp, vertical = 2.dp),
            color = if (isToday) Colour.Primary.value else if (inMonth) Colour.Foreground.value else Colour.MutedForeground.value,
            fontWeight = if (isToday) FontWeight.Bold else null,
            style = MaterialTheme.typography.labelMedium,
        )
        if (day == null) return@Column // of the month beside this one
        if (day.offDay != null) Icon(painterResource(R.drawable.ic_calendar_off), null, Modifier.size(12.dp), tint = Colour.MutedForeground.value)
        Few(day.classes, MOST_DOTS) { Dot(it) }
        Few(loaded.due(date), MOST_MARKS) { DeadlineMark(it, model) }
    }
}

/** The first [most], and how many more there are. */
@Composable
private fun <T> Few(all: List<T>, most: Int, one: @Composable (T) -> Unit) {
    if (all.isEmpty()) return
    Row(horizontalArrangement = Arrangement.spacedBy(2.dp), verticalAlignment = Alignment.CenterVertically) { all.take(most).forEach { one(it) } }
    if (all.size > most) {
        Text(stringResource(R.string.more_of_them, all.size - most), color = Colour.MutedForeground.value, style = MaterialTheme.typography.labelSmall)
    }
}

@Composable
private fun Dot(o: Occurrence) = Box(
    Modifier.size(8.dp).run { if (o.cancelled) border(1.dp, Colour.MutedForeground.value, CircleShape) else background(courseColour(o.colour).value, CircleShape) },
)

/** Overdue and submitted have icons of their own, so neither is told by colour alone. */
@Composable
private fun DeadlineMark(deadline: Deadline, model: StudentViewModel) {
    val (icon, colour) = when {
        model.isSubmitted(deadline.item) -> R.drawable.ic_circle_check to Colour.MutedForeground
        deadline.isOverdue(model.now) -> R.drawable.ic_circle_alert to Colour.Destructive
        else -> (if (deadline.isAssignment) R.drawable.ic_file_text else R.drawable.ic_graduation_cap) to courseColour(deadline.item.courseColour)
    }
    Icon(painterResource(icon), null, Modifier.size(14.dp), tint = colour.value)
}

/** The website's words: "Thu 19 Nov, Example Holiday, Holiday, today: 6 classes, 1 cancelled; 1 Deadline: EX2020 Group report". */
private fun daySentence(date: LocalDate, loaded: Loaded, model: StudentViewModel, words: DateWords, resources: Resources): String {
    val day = loaded.days[date] ?: return words.day(date)
    val which = listOfNotNull(
        words.day(date),
        day.offDay?.name,
        day.offDay?.let { resources.offDayKind(it.kind) },
        if (date == model.today) resources.getString(R.string.relative_today) else null,
    )
    val count = day.classes.size
    val cancelled = day.classes.count { it.cancelled }
    val classes = listOfNotNull(
        if (count == 0) resources.getString(R.string.no_classes_word) else resources.getQuantityString(R.plurals.classes_count, count, count),
        if (cancelled > 0) resources.getString(R.string.count_cancelled, cancelled) else null,
    )
    val due = loaded.due(date).map {
        val state = when {
            model.isSubmitted(it.item) -> R.string.word_submitted
            it.isOverdue(model.now) -> R.string.word_overdue
            else -> null
        }
        listOfNotNull("${it.item.courseCode} ${it.item.title}", state?.let(resources::getString)).joinToString()
    }
    val deadlines = if (due.isEmpty()) "" else "; ${resources.getQuantityString(R.plurals.deadlines_count, due.size, due.size)}: ${due.joinToString("; ")}"
    return "${which.joinToString()}: ${classes.joinToString()}$deadlines"
}
