package dev.piragenth.coursemanager.ui.home

import android.content.res.Resources
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.Banner
import dev.piragenth.coursemanager.api.Dashboard
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.api.OffDay
import dev.piragenth.coursemanager.reminders.PhoneReminders
import dev.piragenth.coursemanager.ui.AttendanceRoute
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.Fold
import dev.piragenth.coursemanager.ui.Frame
import dev.piragenth.coursemanager.ui.Loaded
import dev.piragenth.coursemanager.ui.MainScaffold
import dev.piragenth.coursemanager.ui.Notice
import dev.piragenth.coursemanager.ui.NoticeAction
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.Tab
import dev.piragenth.coursemanager.ui.deadlines.DeadlineRow
import dev.piragenth.coursemanager.ui.deadlines.Details
import dev.piragenth.coursemanager.ui.deadlines.localDate
import dev.piragenth.coursemanager.ui.inColombo
import dev.piragenth.coursemanager.ui.openWebsite
import dev.piragenth.coursemanager.ui.settings.openReminderSettings
import dev.piragenth.coursemanager.ui.settings.rememberAskAndroid
import dev.piragenth.coursemanager.ui.theme.Colour
import dev.piragenth.coursemanager.ui.timetable.classes
import dev.piragenth.coursemanager.ui.unknownWord
import dev.piragenth.coursemanager.updates.Updates

/** The scrolling part of Home, for tests. */
const val HOME_LIST = "home"

/** The website's dashboard: what is due, today's classes, and what the AI changed. */
@Composable
fun HomeScreen(model: StudentViewModel, reminders: PhoneReminders, updates: Updates?, frame: Frame, details: Details) {
    MainScaffold(stringResource(R.string.home), model, frame) { loaded -> Sections(loaded, model, reminders, updates, frame, details) }
}

@Composable
private fun Sections(
    loaded: Loaded,
    model: StudentViewModel,
    reminders: PhoneReminders,
    updates: Updates?,
    frame: Frame,
    details: Details,
) {
    val context = LocalContext.current
    val dashboard = loaded.dashboard
    val words = DateWords(LocalResources.current, loaded.twelveHour)
    var examsOpen by rememberSaveable { mutableStateOf(false) }
    LazyColumn(
        Modifier.fillMaxSize().testTag(HOME_LIST),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 88.dp) /* clear of the add button */,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        // Always there, though often empty: a list keeps its place, so an item that came above the first one would be out of sight.
        item("about the app") {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (updates != null) UpdateNotice(updates)
                RemindersNotice(reminders)
            }
        }
        items(dashboard.banners, { "banner ${it.kind}" }) { BannerNotice(it, model, words) { page -> context.openWebsite(page) } }
        for (section in dashboard.sections.distinct()) {
            when (section) {
                "overdue" -> overdue(loaded, model, words, details)
                "today" -> today(loaded, model, words, details, frame)
                "dueSoon" -> dueSoon(loaded, model, words, details)
                "tbaExams" -> tbaExams(loaded, model, words, details, examsOpen) { examsOpen = !examsOpen }
                "checkThese" -> if (dashboard.highlightedChanges.isNotEmpty()) {
                    item("check") { Heading(stringResource(R.string.check_these), dashboard.highlightedChanges.size, Colour.Warning) }
                    items(dashboard.highlightedChanges, { "check ${it.id}" }) { AutoChangeRow(it, words, model) }
                    item("check link") { OpenActivity { frame.onTab(Tab.Activity) } }
                }
                "recent" -> if (dashboard.recentAutoChanges.isNotEmpty()) {
                    item("recent") { Heading(stringResource(R.string.recent_changes)) }
                    items(dashboard.recentAutoChanges, { "recent ${it.id}" }) { AutoChangeRow(it, words, model) }
                    item("recent link") { OpenActivity { frame.onTab(Tab.Activity) } }
                }
                // A section from a newer server is left out.
            }
        }
    }
}

@Composable
private fun OpenActivity(onClick: () -> Unit) = TextButton(onClick, Modifier.heightIn(min = 48.dp)) { Text(stringResource(R.string.open_activity)) }

private fun LazyListScope.deadlines(section: String, deadlines: List<Deadline>, model: StudentViewModel, words: DateWords, details: Details) =
    items(deadlines, { "$section ${it.item.id}" }) { DeadlineRow(it, model, words) { details.open(it) } }

private fun LazyListScope.overdue(loaded: Loaded, model: StudentViewModel, words: DateWords, details: Details) {
    val overdue = loaded.overdue(model.now)
    if (overdue.isEmpty()) return
    item("overdue") {
        Heading(stringResource(R.string.overdue), overdue.count { !model.isSubmitted(it.item) }, Colour.Destructive)
    }
    deadlines("overdue", overdue, model, words, details)
}

private fun LazyListScope.today(loaded: Loaded, model: StudentViewModel, words: DateWords, details: Details, frame: Frame) {
    item("today") { Heading(stringResource(R.string.today_date, words.day(model.today))) }
    val today = loaded.today(model.now)
    if (today == null) {
        item("not today's") { Text(stringResource(R.string.classes_need_connection), color = Colour.MutedForeground.value) }
        return
    }
    classes(today, loaded, model, words, details)
    if (today.classes.isEmpty() && today.offDay == null) {
        item("no classes") { Text(stringResource(R.string.no_classes_today), color = Colour.MutedForeground.value) }
    }
    tomorrow(loaded, model, words, details, frame)
    val attendance = loaded.dashboard.attendance
    if (attendance.red.isEmpty() && attendance.unmarked == 0) return
    item("attendance") { Heading(stringResource(R.string.attendance)) }
    items(attendance.red, { "attendance ${it.courseId}" }) { AttendanceRow(it) }
    item("attendance link") {
        val unmarked = attendance.unmarked
        TextButton({ frame.onOpen(AttendanceRoute) }, Modifier.heightIn(min = 48.dp)) {
            Text(if (unmarked > 0) pluralStringResource(R.plurals.classes_to_mark, unmarked, unmarked) else stringResource(R.string.open_attendance))
        }
    }
}

/** What the Student looks for in the evening (#247). Its Deadlines are under Due soon, so here they are only named. */
private fun LazyListScope.tomorrow(loaded: Loaded, model: StudentViewModel, words: DateWords, details: Details, frame: Frame) {
    val date = model.today.plusDays(1)
    val tomorrow = loaded.days[date] ?: return
    item("tomorrow") { Heading(stringResource(R.string.tomorrow_date, words.day(date))) }
    classes(tomorrow, loaded, model, words, details, "tomorrow")
    if (tomorrow.classes.isEmpty() && tomorrow.offDay == null) {
        item("no classes tomorrow") { Text(stringResource(R.string.no_classes_tomorrow), color = Colour.MutedForeground.value) }
    }
    val due = loaded.upcoming(model.now).filter { it.item.localDate == date && !model.isSubmitted(it.item) }
    if (due.isEmpty()) return
    item("due tomorrow") {
        TextButton({ model.goTo(date); frame.onTab(Tab.Timetable) }, Modifier.heightIn(min = 48.dp)) {
            Text(stringResource(R.string.due_tomorrow_names, due.joinToString { it.item.title }))
        }
    }
}

internal fun Resources.offDayKind(kind: String) = when (kind) {
    "break_week" -> getString(R.string.break_week)
    "holiday" -> getString(R.string.holiday)
    else -> unknownWord(kind)
}

@Composable
internal fun name(offDay: OffDay): String {
    val kind = LocalResources.current.offDayKind(offDay.kind)
    return offDay.name?.let { "$it ($kind)" } ?: kind
}

private fun LazyListScope.dueSoon(loaded: Loaded, model: StudentViewModel, words: DateWords, details: Details) {
    val dashboard = loaded.dashboard
    val upcoming = loaded.upcoming(model.now)
    item("due soon") { Heading(stringResource(R.string.due_soon, days(dashboard))) }
    if (upcoming.isEmpty()) {
        item("nothing due") { IconLine(R.drawable.ic_calendar_check, stringResource(R.string.nothing_due, days(dashboard))) }
        return
    }
    val today = model.now.inColombo().toLocalDate()
    for ((date, deadlines) in upcoming.groupBy { it.item.localDate }) {
        item("day $date") {
            Text(
                date?.let { words.dayHeading(it, today) } ?: stringResource(R.string.date_tba),
                Modifier.padding(top = 4.dp).semantics { heading() },
                color = Colour.MutedForeground.value,
                style = MaterialTheme.typography.labelLarge,
            )
        }
        deadlines("due", deadlines, model, words, details)
    }
}

@Composable
private fun days(dashboard: Dashboard) = pluralStringResource(R.plurals.days, dashboard.dueSoonDays, dashboard.dueSoonDays)

/** Closed until tapped, as on the website. */
private fun LazyListScope.tbaExams(
    loaded: Loaded,
    model: StudentViewModel,
    words: DateWords,
    details: Details,
    open: Boolean,
    onToggle: () -> Unit,
) {
    val exams = loaded.dashboard.tbaExams
    if (exams.isEmpty()) return
    item("exams") { Fold(stringResource(R.string.exams_tba, exams.size), open, onToggle) }
    if (open) deadlines("exam", exams.map { Deadline(Deadline.EXAM, it) }, model, words, details)
}

/** The website's sentences. One from a newer server is left out: the app has no words for it. */
@Composable
private fun BannerNotice(banner: Banner, model: StudentViewModel, words: DateWords, openWebsite: (String) -> Unit) {
    val since = banner.since?.let { words.time(it.inColombo().toLocalTime()) }
    when (banner.kind) {
        "whatsapp_disconnected" -> BannerNotice(
            R.drawable.ic_wifi_off,
            if (since != null) stringResource(R.string.whatsapp_disconnected_since, since) else stringResource(R.string.whatsapp_disconnected),
            NoticeAction(stringResource(R.string.relink)) { openWebsite("/settings#whatsapp") },
        )
        "worker_unhealthy" -> BannerNotice(R.drawable.ic_triangle_alert, stringResource(R.string.reminders_delayed))
        "ai_unavailable" -> BannerNotice(R.drawable.ic_triangle_alert, stringResource(R.string.auto_changes_delayed))
        StudentViewModel.PAUSED -> BannerNotice(
            R.drawable.ic_circle_pause,
            stringResource(R.string.auto_changes_paused),
            NoticeAction(stringResource(R.string.resume), enabled = model.canChange && !model.resuming, onClick = model::resumeAutoChanges),
        )
    }
}

/** This phone gets no reminders, and what to do about it. */
@Composable
private fun RemindersNotice(reminders: PhoneReminders) {
    val context = LocalContext.current
    val state = reminders.state.collectAsStateWithLifecycle().value ?: return
    val askAndroid = rememberAskAndroid(reminders)
    when {
        !state.on -> BannerNotice(
            R.drawable.ic_triangle_alert,
            stringResource(R.string.home_reminders_off),
            NoticeAction(stringResource(R.string.turn_on)) {
                reminders.switch(true)
                askAndroid()
            },
        )
        !state.asked -> Unit // the question is showing
        !state.allowed -> BannerNotice(
            R.drawable.ic_triangle_alert,
            stringResource(R.string.reminders_blocked),
            NoticeAction(stringResource(R.string.open_phone_settings)) { context.openReminderSettings() },
        )
        !state.reachable -> BannerNotice(
            R.drawable.ic_triangle_alert,
            stringResource(R.string.home_reminders_unreachable),
            NoticeAction(stringResource(R.string.set_up_again), onClick = reminders::opened),
        )
    }
}

@Composable
private fun BannerNotice(icon: Int, text: String, action: NoticeAction? = null) =
    Notice(text, Colour.Warning, Colour.WarningSubtle, icon = icon, urgent = false, action = action)

@Composable
internal fun Heading(text: String, count: Int? = null, colour: Colour = Colour.Foreground) {
    Text(
        buildAnnotatedString {
            append(text)
            if (count != null) withStyle(SpanStyle(colour.value)) { append(" ($count)") }
        },
        Modifier.padding(top = 16.dp).semantics { heading() },
        style = MaterialTheme.typography.titleLarge,
    )
}

@Composable
internal fun IconLine(icon: Int, text: String, colour: Colour = Colour.MutedForeground) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Icon(painterResource(icon), null, Modifier.size(20.dp), tint = colour.value)
        Text(text, color = colour.value)
    }
}
