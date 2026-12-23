package dev.piragenth.coursemanager.ui.home

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LifecycleStartEffect
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.Banner
import dev.piragenth.coursemanager.api.Dashboard
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.api.OffDay
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.Notice
import dev.piragenth.coursemanager.ui.NoticeAction
import dev.piragenth.coursemanager.ui.deadlines.localDate
import dev.piragenth.coursemanager.ui.inColombo
import dev.piragenth.coursemanager.ui.openWebsite
import dev.piragenth.coursemanager.ui.theme.Colour

/** The scrolling part of Home, for tests. */
const val HOME_LIST = "home"

/** The website's dashboard: what is due, today's classes, and what the AI changed. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(model: HomeViewModel, onAppSettings: () -> Unit) {
    val snackbar = remember { SnackbarHostState() }
    WhileInFront(model::inFront, model::minute)
    model.message?.let { message ->
        val text = text(message)
        LaunchedEffect(message) {
            snackbar.showSnackbar(text)
            model.shown(message)
        }
    }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.home), Modifier.semantics { heading() }) },
                actions = {
                    // Pulling down does the same, but not for everyone: TalkBack and a keyboard need a button.
                    IconButton(onClick = model::load, enabled = !model.loading) {
                        Icon(painterResource(R.drawable.ic_refresh_cw), stringResource(R.string.refresh))
                    }
                    IconButton(onClick = onAppSettings) {
                        Icon(painterResource(R.drawable.ic_settings), stringResource(R.string.app_settings))
                    }
                },
            )
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { bars ->
        val dashboard = model.dashboard
        when {
            dashboard != null -> PullToRefreshBox(model.loading, model::load, Modifier.padding(bars).fillMaxSize()) { Sections(dashboard, model) }
            model.problem != null && !model.loading -> CouldNotLoad(model, Modifier.padding(bars))
            else -> Loading(Modifier.padding(bars))
        }
    }
}

/** [inFront] each time the app comes to the front, and [minute] as each minute passes while it is there. */
@Composable
private fun WhileInFront(inFront: () -> Unit, minute: () -> Unit) {
    val context = LocalContext.current
    LifecycleStartEffect(Unit) {
        inFront()
        val clock = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) = minute()
        }
        val changes = IntentFilter(Intent.ACTION_TIME_TICK).apply { addAction(Intent.ACTION_TIME_CHANGED) }
        ContextCompat.registerReceiver(context, clock, changes, ContextCompat.RECEIVER_NOT_EXPORTED)
        onStopOrDispose { context.unregisterReceiver(clock) }
    }
}

@Composable
private fun Loading(modifier: Modifier) {
    val loading = stringResource(R.string.loading)
    Box(modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(Modifier.semantics { contentDescription = loading })
    }
}

@Composable
private fun CouldNotLoad(model: HomeViewModel, modifier: Modifier) {
    val context = LocalContext.current
    Column(modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Notice(problemText(model.problem), Colour.Destructive, Colour.DestructiveSubtle, action = NoticeAction(stringResource(R.string.try_again), onClick = model::load))
        WebsiteLink(stringResource(R.string.open_website)) { context.openWebsite() }
    }
}

@Composable
private fun problemText(problem: ApiResult<Nothing>?) =
    stringResource(if (problem == ApiResult.NoConnection) R.string.no_connection else R.string.something_wrong)

@Composable
private fun text(message: HomeMessage): String = when (message) {
    is HomeMessage.Ticked -> stringResource(if (message.submitted) R.string.ticked else R.string.unticked, message.title)
    HomeMessage.Resumed -> stringResource(R.string.auto_changes_resumed)
    is HomeMessage.NotSaved -> message.reason ?: stringResource(if (message.noConnection) R.string.not_saved_no_connection else R.string.something_wrong)
}

@Composable
private fun Sections(dashboard: Dashboard, model: HomeViewModel) {
    val context = LocalContext.current
    val words = DateWords(LocalResources.current, model.twelveHour)
    var examsOpen by rememberSaveable { mutableStateOf(false) }
    LazyColumn(
        Modifier.fillMaxSize().testTag(HOME_LIST),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (model.problem != null && !model.loading) {
            item("problem") {
                val loaded = model.loadedAt?.let { words.time(it.inColombo().toLocalTime()) }.orEmpty()
                Notice(
                    stringResource(R.string.not_refreshed, loaded),
                    Colour.Destructive,
                    Colour.DestructiveSubtle,
                    action = NoticeAction(stringResource(R.string.try_again), onClick = model::load),
                )
            }
        }
        items(dashboard.banners, { "banner ${it.kind}" }) { BannerNotice(it, model, words) { page -> context.openWebsite(page) } }
        for (section in dashboard.sections.distinct()) {
            when (section) {
                "overdue" -> overdue(dashboard, model, words)
                "today" -> today(dashboard, model, words) { page -> context.openWebsite(page) }
                "dueSoon" -> dueSoon(dashboard, model, words)
                "tbaExams" -> tbaExams(dashboard, model, words, examsOpen) { examsOpen = !examsOpen }
                "checkThese" -> if (dashboard.highlightedChanges.isNotEmpty()) {
                    item("check") { Heading(stringResource(R.string.check_these), dashboard.highlightedChanges.size, Colour.Warning) }
                    items(dashboard.highlightedChanges, { "check ${it.id}" }) { AutoChangeRow(it, words) }
                    item("check link") { WebsiteLink(stringResource(R.string.open_activity)) { context.openWebsite("/activity") } }
                }
                "recent" -> if (dashboard.recentAutoChanges.isNotEmpty()) {
                    item("recent") { Heading(stringResource(R.string.recent_changes)) }
                    items(dashboard.recentAutoChanges, { "recent ${it.id}" }) { AutoChangeRow(it, words) }
                    item("recent link") { WebsiteLink(stringResource(R.string.open_activity)) { context.openWebsite("/activity") } }
                }
                // A section from a newer server is left out.
            }
        }
    }
}

private fun LazyListScope.deadlines(section: String, deadlines: List<Deadline>, model: HomeViewModel, words: DateWords) =
    items(deadlines, { "$section ${it.item.id}" }) { deadline ->
        val item = deadline.item
        DeadlineRow(deadline, model.isSubmitted(item), model.isTicking(item), model.now, words) { model.tick(item) }
    }

private fun LazyListScope.overdue(dashboard: Dashboard, model: HomeViewModel, words: DateWords) {
    if (dashboard.overdue.isEmpty()) return
    item("overdue") {
        Heading(stringResource(R.string.overdue), dashboard.overdue.count { !model.isSubmitted(it.item) }, Colour.Destructive)
    }
    deadlines("overdue", dashboard.overdue, model, words)
}

private fun LazyListScope.today(dashboard: Dashboard, model: HomeViewModel, words: DateWords, openWebsite: (String) -> Unit) {
    item("today") { Heading(stringResource(R.string.today_date, words.day(model.now.inColombo().toLocalDate()))) }
    items(dashboard.todaySessions, { "class ${it.classSessionId} ${it.sessionChangeId} ${it.date}" }) { ClassRow(it, model.now, words) }
    val offDay = dashboard.todayOffDay
    if (offDay != null) {
        item("off day") { IconLine(R.drawable.ic_calendar_off, stringResource(R.string.no_classes_because, name(offDay))) }
    } else if (dashboard.todaySessions.isEmpty()) {
        item("no classes") { Text(stringResource(R.string.no_classes_today), color = Colour.MutedForeground.value) }
    }
    if (dashboard.todaySessions.isNotEmpty()) {
        item("today link") { WebsiteLink(stringResource(R.string.open_timetable)) { openWebsite("/timetable") } }
    }
    val attendance = dashboard.attendance
    if (attendance.red.isEmpty() && attendance.unmarked == 0) return
    item("attendance") { Heading(stringResource(R.string.attendance)) }
    items(attendance.red, { "attendance ${it.courseId}" }) { AttendanceRow(it) }
    item("attendance link") {
        val unmarked = attendance.unmarked
        WebsiteLink(if (unmarked > 0) pluralStringResource(R.plurals.classes_to_mark, unmarked, unmarked) else stringResource(R.string.open_attendance)) {
            openWebsite("/attendance")
        }
    }
}

@Composable
private fun name(offDay: OffDay): String {
    val kind = stringResource(if (offDay.kind == "break_week") R.string.break_week else R.string.holiday)
    return offDay.name?.let { "$it ($kind)" } ?: kind
}

private fun LazyListScope.dueSoon(dashboard: Dashboard, model: HomeViewModel, words: DateWords) {
    item("due soon") { Heading(stringResource(R.string.due_soon, days(dashboard))) }
    if (dashboard.upcoming.isEmpty()) {
        item("nothing due") { IconLine(R.drawable.ic_calendar_check, stringResource(R.string.nothing_due, days(dashboard))) }
        return
    }
    val today = model.now.inColombo().toLocalDate()
    for ((date, deadlines) in dashboard.upcoming.groupBy { it.item.localDate }) {
        item("day $date") {
            Text(
                date?.let { words.dayHeading(it, today) } ?: stringResource(R.string.date_tba),
                Modifier.padding(top = 4.dp).semantics { heading() },
                color = Colour.MutedForeground.value,
                style = MaterialTheme.typography.labelLarge,
            )
        }
        deadlines("due", deadlines, model, words)
    }
}

@Composable
private fun days(dashboard: Dashboard) = pluralStringResource(R.plurals.days, dashboard.dueSoonDays, dashboard.dueSoonDays)

/** Closed until tapped, as on the website. */
private fun LazyListScope.tbaExams(dashboard: Dashboard, model: HomeViewModel, words: DateWords, open: Boolean, onToggle: () -> Unit) {
    val exams = dashboard.tbaExams
    if (exams.isEmpty()) return
    item("exams") {
        val state = stringResource(if (open) R.string.expanded else R.string.collapsed)
        Row(
            Modifier
                .fillMaxWidth()
                .padding(top = 16.dp)
                .clickable(role = Role.Button, onClick = onToggle)
                .heightIn(min = 48.dp)
                .semantics { stateDescription = state },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(painterResource(if (open) R.drawable.ic_chevron_down else R.drawable.ic_chevron_right), null, Modifier.size(20.dp))
            Text(stringResource(R.string.exams_tba, exams.size), Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
        }
    }
    if (open) deadlines("exam", exams.map { Deadline(Deadline.EXAM, it) }, model, words)
}

/** The website's sentences. One from a newer server is left out: the app has no words for it. */
@Composable
private fun BannerNotice(banner: Banner, model: HomeViewModel, words: DateWords, openWebsite: (String) -> Unit) {
    val since = banner.since?.let { words.time(it.inColombo().toLocalTime()) }
    when (banner.kind) {
        "whatsapp_disconnected" -> BannerNotice(
            R.drawable.ic_wifi_off,
            if (since != null) stringResource(R.string.whatsapp_disconnected_since, since) else stringResource(R.string.whatsapp_disconnected),
            NoticeAction(stringResource(R.string.relink)) { openWebsite("/settings#whatsapp") },
        )
        "worker_unhealthy" -> BannerNotice(R.drawable.ic_triangle_alert, stringResource(R.string.reminders_delayed))
        "ai_unavailable" -> BannerNotice(R.drawable.ic_triangle_alert, stringResource(R.string.auto_changes_delayed))
        HomeViewModel.PAUSED -> BannerNotice(
            R.drawable.ic_circle_pause,
            stringResource(R.string.auto_changes_paused),
            NoticeAction(stringResource(R.string.resume), enabled = !model.resuming, onClick = model::resumeAutoChanges),
        )
    }
}

@Composable
private fun BannerNotice(icon: Int, text: String, action: NoticeAction? = null) =
    Notice(text, Colour.Warning, Colour.WarningSubtle, icon = icon, urgent = false, action = action)

@Composable
private fun Heading(text: String, count: Int? = null, colour: Colour = Colour.Foreground) {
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
private fun IconLine(icon: Int, text: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Icon(painterResource(icon), null, Modifier.size(20.dp), tint = Colour.MutedForeground.value)
        Text(text, color = Colour.MutedForeground.value)
    }
}

/** What the app can't do yet, on the website. */
@Composable
private fun WebsiteLink(text: String, onClick: () -> Unit) {
    TextButton(onClick, Modifier.heightIn(min = 48.dp)) {
        Text(text, Modifier.weight(1f, fill = false))
        Icon(painterResource(R.drawable.ic_external_link), null, Modifier.padding(start = 8.dp).size(16.dp))
    }
}
