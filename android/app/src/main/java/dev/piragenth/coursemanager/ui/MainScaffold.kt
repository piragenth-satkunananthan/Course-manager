package dev.piragenth.coursemanager.ui

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LifecycleStartEffect
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.api.DeadlineItem
import dev.piragenth.coursemanager.ui.Message.ClassDone.What
import dev.piragenth.coursemanager.ui.theme.Colour
import dev.piragenth.coursemanager.ui.timetable.className

/** The screens of the bottom bar. */
enum class Tab(@StringRes val label: Int, @DrawableRes val icon: Int) {
    Home(R.string.home, R.drawable.ic_layout_dashboard),
    Timetable(R.string.timetable, R.drawable.ic_calendar_days),
    Deadlines(R.string.deadlines, R.drawable.ic_list_checks),
    Activity(R.string.activity, R.drawable.ic_activity),
}

/** Where a screen stands, and the ways out of it. [tab] is null on a screen opened from another one, which has [onBack]. */
class Frame(val tab: Tab?, val onTab: (Tab) -> Unit, val onOpen: (Any) -> Unit, val onBack: (() -> Unit)? = null)

/** What the screens behind the sign-in have in common. [content] is shown once there is something to show. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MainScaffold(title: String, model: StudentViewModel, frame: Frame, content: @Composable (Loaded) -> Unit) {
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
                title = { Text(title, Modifier.semantics { heading() }) },
                navigationIcon = {
                    if (frame.onBack != null) IconButton(frame.onBack) { Icon(painterResource(R.drawable.ic_arrow_left), stringResource(R.string.back)) }
                },
                actions = {
                    // Pulling down does the same, but not for everyone: TalkBack and a keyboard need a button.
                    IconButton(onClick = model::load, enabled = !model.loading) {
                        Icon(painterResource(R.drawable.ic_refresh_cw), stringResource(R.string.refresh))
                    }
                    if (frame.tab != null) MoreMenu(frame)
                },
            )
        },
        bottomBar = {
            if (frame.tab != null) NavigationBar {
                for (tab in Tab.entries) {
                    NavigationBarItem(
                        selected = tab == frame.tab,
                        onClick = { if (tab != frame.tab) frame.onTab(tab) },
                        icon = { Icon(painterResource(tab.icon), null) },
                        label = { TabName(tab) },
                    )
                }
            }
        },
        snackbarHost = { SnackbarHost(snackbar) },
        floatingActionButton = {
            if (frame.tab != null && model.canChange && model.loaded?.courses.orEmpty().isNotEmpty()) {
                AddButton(model)
            }
        },
    ) { bars ->
        val loaded = model.loaded
        when {
            loaded != null -> Column(Modifier.padding(bars).consumeWindowInsets(bars).fillMaxSize()) {
                if (model.problem != null) OldNotice(loaded, model)
                PullToRefreshBox(model.loading, model::load, Modifier.fillMaxWidth().weight(1f)) { content(loaded) }
            }
            model.problem != null && !model.loading -> CouldNotLoad(model, Modifier.padding(bars))
            else -> Loading(Modifier.padding(bars))
        }
    }
}

/**
 * Four names must fit side by side on the smallest phone, so they stop growing at 130%. The screen's title, above, says the
 * same name and follows the phone's text size all the way.
 */
@Composable
private fun TabName(tab: Tab) {
    val phone = LocalDensity.current
    CompositionLocalProvider(LocalDensity provides Density(phone.density, phone.fontScale.coerceAtMost(1.3f))) {
        Text(stringResource(tab.label), maxLines = 1)
    }
}

/** The screens that have no place in the bottom bar: a fifth name doesn't fit on a small phone. */
@Composable
private fun MoreMenu(frame: Frame) {
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton({ open = true }) { Icon(painterResource(R.drawable.ic_ellipsis_vertical), stringResource(R.string.more)) }
        DropdownMenu(open, { open = false }) {
            for ((route, label, icon) in listOf(
                Triple(AskRoute, R.string.ask, R.drawable.ic_message_circle_question_mark),
                Triple(SearchRoute, R.string.search, R.drawable.ic_search),
                Triple(Courses, R.string.courses, R.drawable.ic_book_open),
                Triple(AttendanceRoute, R.string.attendance, R.drawable.ic_user_check),
                Triple(AppSettings, R.string.app_settings, R.drawable.ic_settings),
            )) {
                DropdownMenuItem(
                    { Text(stringResource(label)) },
                    onClick = {
                        open = false
                        frame.onOpen(route)
                    },
                    leadingIcon = { Icon(painterResource(icon), null) },
                )
            }
        }
    }
}

/** The website's Add menu. */
@Composable
private fun AddButton(model: StudentViewModel) {
    var open by remember { mutableStateOf(false) }
    Box {
        FloatingActionButton(onClick = { open = true }) { Icon(painterResource(R.drawable.ic_plus), stringResource(R.string.add)) }
        DropdownMenu(open, { open = false }) {
            for ((type, label) in listOf(Deadline.ASSIGNMENT to R.string.add_assignment, Deadline.EXAM to R.string.add_exam)) {
                DropdownMenuItem(
                    { Text(stringResource(label)) },
                    onClick = {
                        open = false
                        model.add(type)
                    },
                )
            }
        }
    }
}

/** Above the list, so it doesn't scroll away: this may be old, and why nothing can be changed. */
@Composable
private fun OldNotice(loaded: Loaded, model: StudentViewModel) {
    val words = DateWords(LocalResources.current, loaded.twelveHour)
    val updated = if (loaded.isFromToday(model.now)) words.time(loaded.at.inColombo().toLocalTime()) else words.moment(loaded.at)
    val text = when {
        model.problem == ApiResult.NoConnection -> R.string.offline
        model.canChange -> R.string.not_refreshed
        else -> R.string.not_refreshed_copy
    }
    Notice(
        stringResource(text, updated),
        Colour.Warning,
        Colour.WarningSubtle,
        Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp),
        icon = R.drawable.ic_wifi_off,
        urgent = false,
        action = NoticeAction(stringResource(R.string.try_again), enabled = !model.loading, onClick = model::load),
    )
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
internal fun Loading(modifier: Modifier) {
    val loading = stringResource(R.string.loading)
    Box(modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(Modifier.semantics { contentDescription = loading })
    }
}

/** In place of what isn't there, and never "there is none". [waiting]: its request is on its way, or hasn't started yet. */
@Composable
internal fun NotLoaded(model: StudentViewModel, @StringRes needsConnection: Int, @StringRes failed: Int, waiting: Boolean = model.loading) {
    val why = when {
        waiting -> R.string.loading
        model.problem == ApiResult.NoConnection -> needsConnection
        else -> failed
    }
    Text(stringResource(why), color = Colour.MutedForeground.value)
}

@Composable
private fun CouldNotLoad(model: StudentViewModel, modifier: Modifier) {
    val context = LocalContext.current
    Column(modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Notice(problemText(model.problem), Colour.Destructive, Colour.DestructiveSubtle, action = NoticeAction(stringResource(R.string.try_again), onClick = model::load))
        WebsiteLink(stringResource(R.string.open_website)) { context.openWebsite() }
    }
}

@Composable
internal fun problemText(problem: ApiResult<Nothing>?) =
    stringResource(if (problem == ApiResult.NoConnection) R.string.no_connection else R.string.something_wrong)

@Composable
internal fun text(message: Message): String = when (message) {
    is Message.StatusSaved -> stringResource(
        when (message.asked) {
            DeadlineItem.SUBMITTED -> R.string.ticked
            DeadlineItem.TODO -> R.string.now_to_do
            DeadlineItem.IN_PROGRESS -> R.string.now_in_progress
            else -> R.string.unticked
        },
        message.title,
    )
    Message.Resumed -> stringResource(R.string.auto_changes_resumed)
    Message.Saved -> stringResource(R.string.saved)
    is Message.Deleted -> stringResource(R.string.deleted, message.title)
    is Message.Undone -> stringResource(R.string.undone_what, message.summary)
    Message.Dismissed -> stringResource(R.string.dismissed)
    is Message.BatchUndone -> {
        val undone = pluralStringResource(R.plurals.batch_undone, message.undone, message.undone)
        if (message.skipped == 0) undone else stringResource(R.string.batch_skipped, undone, message.skipped)
    }
    is Message.Resolved -> {
        val applied = pluralStringResource(R.plurals.changes_applied, message.applied, message.applied)
        if (message.toCheck == 0) applied else stringResource(R.string.flagged_to_check, applied, message.toCheck)
    }
    is Message.Ignored -> stringResource(R.string.will_be_ignored, message.name)
    is Message.ClassDone -> {
        val name = className(message.o)
        when (message.what) {
            What.Cancelled -> stringResource(R.string.class_cancelled, name, DateWords(LocalResources.current, twelveHour = false).day(message.o.date))
            What.Restored -> stringResource(R.string.class_restored, name)
            What.UsualTime -> stringResource(R.string.class_usual_time, name)
            What.ExtraRemoved -> stringResource(R.string.extra_removed)
            What.LinkRemoved -> stringResource(R.string.link_removed)
            What.EveryLinkRemoved -> stringResource(R.string.link_removed_every, name)
        }
    }
    Message.LinkSaved -> stringResource(R.string.link_saved)
    Message.ClassChanged -> stringResource(R.string.class_changed)
    Message.ClassUnsure -> stringResource(R.string.class_unsure)
    Message.ChatCleared -> stringResource(R.string.chat_cleared)
    Message.Unsure -> stringResource(R.string.unsure)
    Message.MarkUnsure -> stringResource(R.string.mark_unsure)
    is Message.AllMarked -> pluralStringResource(R.plurals.all_marked, message.count, message.count)
    Message.MarksUnsure -> stringResource(R.string.marks_unsure)
    Message.ReminderGone -> stringResource(R.string.reminder_gone)
    is Message.NotSaved -> message.reason ?: stringResource(if (message.noConnection) R.string.not_saved_no_connection else R.string.something_wrong)
}

/** What the app can't do yet, on the website. */
@Composable
internal fun WebsiteLink(text: String, onClick: () -> Unit) {
    // The usual round ends cut into the letters once the text has several lines.
    TextButton(onClick, Modifier.heightIn(min = 48.dp), shape = MaterialTheme.shapes.small) {
        Text(text, Modifier.weight(1f, fill = false))
        Icon(painterResource(R.drawable.ic_external_link), null, Modifier.padding(start = 8.dp).size(16.dp))
    }
}
