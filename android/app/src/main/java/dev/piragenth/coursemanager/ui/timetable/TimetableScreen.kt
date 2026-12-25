package dev.piragenth.coursemanager.ui.timetable

import androidx.activity.compose.BackHandler
import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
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
import dev.piragenth.coursemanager.ui.Choice
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.Frame
import dev.piragenth.coursemanager.ui.Loaded
import dev.piragenth.coursemanager.ui.MainScaffold
import dev.piragenth.coursemanager.ui.NotLoaded
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.deadlines.DeadlineRow
import dev.piragenth.coursemanager.ui.deadlines.Details
import dev.piragenth.coursemanager.ui.home.Heading
import dev.piragenth.coursemanager.ui.theme.Colour
import java.time.YearMonth

/** The scrolling part of Timetable, for tests. */
const val TIMETABLE_LIST = "timetable"

/** The website's day list and month: classes, a Holiday or Break Week, and what is due. */
@Composable
fun TimetableScreen(model: StudentViewModel, frame: Frame, details: Details) {
    var month by rememberSaveable { mutableStateOf(false) }
    var fromMonth by rememberSaveable { mutableStateOf(false) }
    fun showMonth() {
        model.showMonth() // first, so that the month asks for its days before it is there
        month = true
        fromMonth = false
    }
    BackHandler(!month && fromMonth, ::showMonth)
    MainScaffold(stringResource(R.string.timetable), model, frame) { loaded ->
        val words = DateWords(LocalResources.current, loaded.twelveHour)
        Column {
            Box(Modifier.padding(horizontal = 16.dp)) {
                Choice(listOf(false to R.string.view_day, true to R.string.view_month), month) {
                    if (it) showMonth() else {
                        month = false
                        fromMonth = false
                    }
                }
            }
            if (month) {
                MonthPager(model, words)
                MonthView(loaded, model, words) { date ->
                    model.goTo(date)
                    month = false
                    fromMonth = true
                }
            } else {
                DayPager(model, words)
                // Each day starts at its top. The buttons above stay the same ones, or TalkBack would lose its place at every tap.
                key(model.day) { DayList(loaded, model, words, details) }
            }
        }
    }
}

@Composable
private fun DayPager(model: StudentViewModel, words: DateWords) {
    val day = model.day
    Pager(
        if (day == model.today) stringResource(R.string.today_date, words.day(day)) else words.day(day),
        R.string.previous_day,
        R.string.next_day,
        R.string.today.takeIf { day != model.today },
        onMove = { model.goTo(model.day.plusDays(it)) },
        onNow = { model.goTo(model.today) },
    )
}

@Composable
private fun MonthPager(model: StudentViewModel, words: DateWords) {
    val month = YearMonth.from(model.day)
    Pager(
        words.month(month),
        R.string.previous_month,
        R.string.next_month,
        R.string.this_month.takeIf { month != YearMonth.from(model.today) },
        onMove = { model.showMonth(YearMonth.from(model.day).plusMonths(it)) },
        onNow = { model.showMonth(YearMonth.from(model.today)) },
    )
}

/** [now]: the word for the way back to today, when that isn't what shows. */
@Composable
private fun Pager(title: String, @StringRes previous: Int, @StringRes next: Int, @StringRes now: Int?, onMove: (Long) -> Unit, onNow: () -> Unit) {
    Column(Modifier.padding(horizontal = 4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton({ onMove(-1) }) { Icon(painterResource(R.drawable.ic_chevron_left), stringResource(previous)) }
            Text(
                title,
                Modifier.weight(1f).semantics {
                    heading()
                    liveRegion = LiveRegionMode.Polite
                },
                textAlign = TextAlign.Center,
                style = MaterialTheme.typography.titleMedium,
            )
            IconButton({ onMove(1) }) { Icon(painterResource(R.drawable.ic_chevron_right), stringResource(next)) }
        }
        if (now != null) TextButton(onNow, Modifier.heightIn(min = 48.dp)) { Text(stringResource(now)) }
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
            item("not loaded") { NotLoaded(model, R.string.day_needs_connection, R.string.day_not_loaded) }
            return@LazyColumn
        }
        classes(day, loaded, model, words, details)
        if (day.classes.isEmpty() && day.offDay == null) {
            item("no classes") { Text(stringResource(R.string.no_classes_on, words.day(date)), color = Colour.MutedForeground.value) }
        }
        if (model.canChange && loaded.courses.isNotEmpty()) item("extra") {
            OutlinedButton(model::addExtraClass, Modifier.heightIn(min = 48.dp)) {
                Icon(painterResource(R.drawable.ic_plus), null, Modifier.padding(end = 8.dp).size(20.dp))
                Text(stringResource(R.string.add_extra_class))
            }
        }
        if (due.isNotEmpty()) item("due") { Heading(stringResource(R.string.due)) }
        items(due, { "${it.type} ${it.item.id}" }) { DeadlineRow(it, model, words) { details.open(it) } }
    }
}
