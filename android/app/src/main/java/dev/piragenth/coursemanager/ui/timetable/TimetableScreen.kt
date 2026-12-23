package dev.piragenth.coursemanager.ui.timetable

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.Frame
import dev.piragenth.coursemanager.ui.Loaded
import dev.piragenth.coursemanager.ui.MainScaffold
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.deadlines.DeadlineRow
import dev.piragenth.coursemanager.ui.deadlines.Details
import dev.piragenth.coursemanager.ui.home.Heading
import dev.piragenth.coursemanager.ui.theme.Colour

/** The scrolling part of Timetable, for tests. */
const val TIMETABLE_LIST = "timetable"

/** The website's day list: one day's classes, its Holiday or Break Week, and what is due. */
@Composable
fun TimetableScreen(model: StudentViewModel, frame: Frame, details: Details) {
    MainScaffold(stringResource(R.string.timetable), model, frame) { loaded ->
        val words = DateWords(LocalResources.current, loaded.twelveHour)
        Column {
            Pager(model, words)
            // Each day starts at its top. The buttons above stay the same ones, or TalkBack would lose its place at every tap.
            key(model.day) { DayList(loaded, model, words, details) }
        }
    }
}

@Composable
private fun Pager(model: StudentViewModel, words: DateWords) {
    val day = model.day
    Column(Modifier.padding(horizontal = 4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton({ model.goTo(day.minusDays(1)) }) { Icon(painterResource(R.drawable.ic_chevron_left), stringResource(R.string.previous_day)) }
            Text(
                if (day == model.today) stringResource(R.string.today_date, words.day(day)) else words.day(day),
                Modifier.weight(1f).semantics {
                    heading()
                    liveRegion = LiveRegionMode.Polite
                },
                textAlign = TextAlign.Center,
                style = MaterialTheme.typography.titleMedium,
            )
            IconButton({ model.goTo(day.plusDays(1)) }) { Icon(painterResource(R.drawable.ic_chevron_right), stringResource(R.string.next_day)) }
        }
        if (day != model.today) TextButton({ model.goTo(model.today) }, Modifier.heightIn(min = 48.dp)) { Text(stringResource(R.string.today)) }
    }
}

@Composable
private fun DayList(loaded: Loaded, model: StudentViewModel, words: DateWords, details: Details) {
    val date = model.day
    val day = loaded.days[date]
    val due = loaded.due(date)
    LazyColumn(
        Modifier.fillMaxSize().testTag(TIMETABLE_LIST),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 88.dp) /* clear of the add button */,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (day == null) {
            item("not loaded") {
                val why = when {
                    model.loading -> R.string.loading
                    model.problem == ApiResult.NoConnection -> R.string.day_needs_connection
                    else -> R.string.day_not_loaded
                }
                Text(stringResource(why), color = Colour.MutedForeground.value)
            }
            return@LazyColumn
        }
        classes(day, loaded, model, words, details)
        if (day.classes.isEmpty() && day.offDay == null) {
            item("no classes") { Text(stringResource(R.string.no_classes_on, words.day(date)), color = Colour.MutedForeground.value) }
        }
        if (due.isNotEmpty()) item("due") { Heading(stringResource(R.string.due)) }
        items(due, { "${it.type} ${it.item.id}" }) { DeadlineRow(it, model, words) { details.open(it) } }
    }
}
