package dev.piragenth.coursemanager.ui.timetable

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.Occurrence
import dev.piragenth.coursemanager.ui.Badge
import dev.piragenth.coursemanager.ui.Card
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.Day
import dev.piragenth.coursemanager.ui.Loaded
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.courseColour
import dev.piragenth.coursemanager.ui.deadlines.Details
import dev.piragenth.coursemanager.ui.home.IconLine
import dev.piragenth.coursemanager.ui.home.name
import dev.piragenth.coursemanager.ui.theme.Colour
import dev.piragenth.coursemanager.ui.unknownWord

/** A day's classes, then its Holiday or Break Week: an extra or moved class still meets on one. [name] tells two days of one list apart. */
internal fun LazyListScope.classes(day: Day, loaded: Loaded, model: StudentViewModel, words: DateWords, details: Details, name: String = "day") {
    items(day.classes, { "$name ${it.key}" }) { ClassRow(it, model, words, loaded.saved) { details.open(it) } }
    if (day.offDay != null) item("off $name") { IconLine(R.drawable.ic_calendar_off, stringResource(if (day.classes.isEmpty()) R.string.no_classes_because else R.string.no_other_classes_because, name(day.offDay))) }
}

@Composable
internal fun ClassRow(o: Occurrence, model: StudentViewModel, words: DateWords, saved: Boolean, onOpen: () -> Unit) {
    Card {
        Column {
            // Read as one sentence, and opens the details; the marks below it are controls of their own.
            Row(
                Modifier
                    .height(IntrinsicSize.Min)
                    .clickable(onClickLabel = stringResource(R.string.see_details), role = Role.Button, onClick = onOpen)
                    .heightIn(min = 56.dp)
                    .padding(12.dp, 8.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                val from = words.time(o.startTime)
                val to = words.time(o.endTime)
                val times = stringResource(R.string.from_to, from, to)
                Column(Modifier.widthIn(min = 48.dp).clearAndSetSemantics { contentDescription = times }) {
                    Text(from, style = MaterialTheme.typography.labelLarge)
                    Small(to)
                }
                Box(Modifier.width(4.dp).fillMaxHeight().background(courseColour(o.colour).value, MaterialTheme.shapes.small))
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        val colour = if (o.cancelled) Colour.MutedForeground.value else Colour.CardForeground.value
                        Icon(painterResource(kindIcon(o.kind)), null, Modifier.size(16.dp), tint = colour)
                        Text(
                            className(o),
                            color = colour,
                            textDecoration = if (o.cancelled) TextDecoration.LineThrough else null,
                            style = MaterialTheme.typography.titleSmall,
                        )
                    }
                    val place = listOfNotNull(o.location, o.sessionGroupName)
                    if (place.isNotEmpty()) Small(place.joinToString(" · "))
                    ClassBadges(o, model, words)
                }
            }
            if (!saved && o.canMark(model.now)) MarkChips(o, model, Modifier.padding(start = 12.dp, end = 12.dp, bottom = 4.dp))
        }
    }
}

@DrawableRes
internal fun kindIcon(kind: String) = when (kind) {
    "tutorial" -> R.drawable.ic_users
    "lab" -> R.drawable.ic_flask_conical
    else -> R.drawable.ic_presentation
}

/** "EX2010 Lecture". */
@Composable
internal fun className(o: Occurrence) = "${o.courseCode} ${kindName(o.kind)}"

@Composable
internal fun kindName(kind: String) = when (kind) {
    "lecture" -> stringResource(R.string.lecture)
    "tutorial" -> stringResource(R.string.tutorial)
    "lab" -> stringResource(R.string.lab)
    else -> unknownWord(kind)
}

@Composable
internal fun ClassBadges(o: Occurrence, model: StudentViewModel, words: DateWords) {
    FlowRow(
        Modifier.padding(top = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (o.isHappening(model.now)) Badge(R.drawable.ic_circle_dot, stringResource(R.string.now), Colour.PrimaryForeground, Colour.Primary)
        when (o.status) {
            "cancelled" -> Badge(R.drawable.ic_ban, stringResource(R.string.cancelled), Colour.MutedForeground, Colour.Muted)
            "rescheduled" -> {
                val day = o.originalDate?.takeIf { it != o.date }?.let(words::day)
                val was = listOfNotNull(day, o.originalStartTime?.let(words::time)).joinToString(", ")
                Badge(R.drawable.ic_arrow_right_left, stringResource(R.string.moved_from, was), Colour.Warning, Colour.WarningSubtle)
            }
            "extra" -> Badge(R.drawable.ic_circle_plus, stringResource(R.string.extra_session), Colour.Primary, Colour.PrimarySubtle)
        }
        if (o.onlineLink != null && !o.cancelled) {
            Badge(R.drawable.ic_video, stringResource(R.string.online), Colour.MutedForeground, Colour.Muted)
        }
        if (o.canMark(model.now)) {
            when (model.markOf(o)) {
                "present" -> Badge(R.drawable.ic_circle_check, stringResource(R.string.present), Colour.Success, Colour.SuccessSubtle)
                "absent" -> Badge(R.drawable.ic_circle_x, stringResource(R.string.absent), Colour.Warning, Colour.WarningSubtle)
                "excused" -> Badge(R.drawable.ic_circle_minus, stringResource(R.string.excused), Colour.MutedForeground, Colour.Muted)
            }
        }
    }
}

private val MARKS = listOf("present" to R.string.present, "absent" to R.string.absent, "excused" to R.string.excused)

/** Not radio buttons: tapping the chosen one again clears it. */
@Composable
internal fun MarkChips(o: Occurrence, model: StudentViewModel, modifier: Modifier = Modifier) {
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        val mark = model.markOf(o)
        for ((status, label) in MARKS) {
            val description = stringResource(R.string.mark_class, className(o), stringResource(label))
            FilterChip(
                mark == status,
                { model.mark(o, status) },
                { Text(stringResource(label)) },
                Modifier.semantics { contentDescription = description },
                enabled = model.canChange && !model.isMarking(o),
                leadingIcon = if (mark == status) ({ Icon(painterResource(R.drawable.ic_check), null, Modifier.size(18.dp)) }) else null,
            )
        }
    }
}
