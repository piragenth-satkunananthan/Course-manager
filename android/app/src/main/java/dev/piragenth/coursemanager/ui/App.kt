package dev.piragenth.coursemanager.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalResources
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.rememberViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import dev.piragenth.coursemanager.AppParts
import dev.piragenth.coursemanager.reminders.Taps
import dev.piragenth.coursemanager.session.SessionState
import dev.piragenth.coursemanager.ui.activity.ActivityScreen
import dev.piragenth.coursemanager.ui.ask.AskScreen
import dev.piragenth.coursemanager.ui.attendance.AttendanceScreen
import dev.piragenth.coursemanager.ui.courses.CourseScreen
import dev.piragenth.coursemanager.ui.courses.CoursesScreen
import dev.piragenth.coursemanager.ui.deadlines.DeadlineDetails
import dev.piragenth.coursemanager.ui.deadlines.DeadlineForm
import dev.piragenth.coursemanager.ui.deadlines.DeadlinesScreen
import dev.piragenth.coursemanager.ui.deadlines.Drafts
import dev.piragenth.coursemanager.ui.deadlines.rememberDetails
import dev.piragenth.coursemanager.ui.home.HomeScreen
import dev.piragenth.coursemanager.ui.notes.NewNoteDialog
import dev.piragenth.coursemanager.ui.notes.NoteScreen
import dev.piragenth.coursemanager.ui.notes.NoteViewModel
import dev.piragenth.coursemanager.ui.search.SearchScreen
import dev.piragenth.coursemanager.ui.settings.AppSettingsScreen
import dev.piragenth.coursemanager.ui.settings.AppSettingsViewModel
import dev.piragenth.coursemanager.ui.settings.ReminderQuestion
import dev.piragenth.coursemanager.ui.settings.RecordingSettingsScreen
import dev.piragenth.coursemanager.ui.settings.RecordingSettingsViewModel
import dev.piragenth.coursemanager.ui.settings.ReminderTimesScreen
import dev.piragenth.coursemanager.ui.settings.ReminderTimesViewModel
import dev.piragenth.coursemanager.ui.signin.SignInScreen
import dev.piragenth.coursemanager.ui.signin.SignInViewModel
import dev.piragenth.coursemanager.ui.timetable.ClassDetails
import dev.piragenth.coursemanager.ui.timetable.ClassForm
import dev.piragenth.coursemanager.ui.timetable.TimetableScreen
import kotlinx.serialization.Serializable

@Serializable
data object Home

@Serializable
data object Timetable

@Serializable
data object Deadlines

@Serializable
data object Activity

@Serializable
data object AppSettings

@Serializable
data object ReminderSettingsRoute

@Serializable
data object RecordingSettingsRoute

@Serializable
data object AttendanceRoute

@Serializable
data object Courses

@Serializable
data object SearchRoute

@Serializable
data object AskRoute

/** Only the id: Android saves routes to disk. */
@Serializable
data class CourseRoute(val id: String)

@Serializable
data class NoteRoute(val id: String)

/** Sign in, or the app: whichever the session says. A session that ends anywhere brings Sign in back by itself. */
@Composable
fun App(parts: AppParts) {
    val state by parts.sessions.state.collectAsStateWithLifecycle()
    val kept = viewModel { Drafts() } // the activity's: it outlives a session the server ends
    val drafts = rememberSaveable(saver = kept.keeper(parts)) { kept }
    val taps = viewModel { Taps() } // MainActivity puts them in
    var wasSignedIn by remember { mutableStateOf(false) }
    LaunchedEffect(state) {
        val now = state
        if (wasSignedIn && now is SessionState.SignedOut && !now.ended) { // the Student chose to sign out
            drafts.open = null
            drafts.ofClass = null
            drafts.closeNote()
            drafts.newNote = null
            taps.clear()
        }
        wasSignedIn = now is SessionState.SignedIn
    }
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        when (val now = state) {
            SessionState.Loading -> Box(Modifier)
            is SessionState.SignedOut -> OwnViewModels {
                SignInScreen(viewModel { SignInViewModel(parts.api) }, ended = now.ended)
            }
            is SessionState.SignedIn -> OwnViewModels { SignedInApp(parts, drafts, taps) }
        }
    }
}

/** The screens behind the sign-in, over one set of loaded data. A new screen gets a route above and a `composable` here. */
@Composable
private fun SignedInApp(parts: AppParts, drafts: Drafts, taps: Taps) {
    val nav = rememberNavController()
    val opened = viewModel { StudentViewModel(parts, drafts) }
    val model = rememberSaveable(saver = opened.daySaver) { opened } // before the first load, so it asks for that day's month
    val details = rememberDetails()
    var unsaved by remember { mutableStateOf(false) } // on a settings screen
    LifecycleStartEffect(Unit) {
        parts.reminders.opened()
        parts.updates?.opened()
        onStopOrDispose {}
    }
    fun frame(tab: Tab?, onBack: (() -> Unit)? = null) = Frame(
        tab,
        onTab = {
            val route: Any = when (it) {
                Tab.Home -> Home
                Tab.Timetable -> Timetable
                Tab.Deadlines -> Deadlines
                Tab.Activity -> Activity
            }
            nav.navigate(route) {
                popUpTo<Home> { saveState = true } // Back from any tab goes to Home, then out
                launchSingleTop = true
                restoreState = true
            }
        },
        onOpen = { nav.navigate(it) { launchSingleTop = it !is CourseRoute } }, // a Course opens its Practical Course on top
        onBack,
    )
    NavHost(nav, startDestination = Home) {
        composable<Home> { HomeScreen(model, parts.reminders, parts.updates, frame(Tab.Home), details) }
        composable<Timetable> { TimetableScreen(model, frame(Tab.Timetable), details) }
        composable<Deadlines> { DeadlinesScreen(model, frame(Tab.Deadlines), details) }
        composable<Activity> { ActivityScreen(model, frame(Tab.Activity)) }
        composable<AttendanceRoute> { AttendanceScreen(model, frame(null) { nav.popBackStack<AttendanceRoute>(inclusive = true) }, details) }
        composable<SearchRoute> { SearchScreen(model, frame(null) { nav.popBackStack<SearchRoute>(inclusive = true) }, details) }
        composable<AskRoute> { AskScreen(model, frame(null) { nav.popBackStack<AskRoute>(inclusive = true) }, details) }
        composable<Courses> { CoursesScreen(model, frame(null) { nav.popBackStack<Courses>(inclusive = true) }) }
        composable<CourseRoute> { entry ->
            val route = entry.toRoute<CourseRoute>()
            CourseScreen(route.id, model, frame(null) { nav.popBackStack(route, inclusive = true) }, details)
        }
        composable<NoteRoute> { entry ->
            val id = entry.toRoute<NoteRoute>().id
            NoteScreen(
                viewModel { NoteViewModel(parts.api, parts.files, id, parts.clock) },
                DateWords(LocalResources.current, model.loaded?.twelveHour == true),
                writing = model.writing?.takeIf { it.id == id },
                onWrite = if (model.owner.isEmpty()) null else ({ drafts.write(it, model.owner, parts) }),
                onWritten = {
                    drafts.closeNote()
                    model.load() // its title is in the Course's list
                },
                onDeleted = {
                    model.noteDeleted(it)
                    nav.popBackStack<NoteRoute>(inclusive = true)
                },
                onBack = { nav.popBackStack<NoteRoute>(inclusive = true) },
            )
        }
        composable<AppSettings> {
            AppSettingsScreen(
                viewModel { AppSettingsViewModel(parts.api, parts.reminders) },
                onReminderSettings = { nav.navigate(ReminderSettingsRoute) { launchSingleTop = true } },
                onRecordingSettings = { nav.navigate(RecordingSettingsRoute) { launchSingleTop = true } },
                onBack = { nav.popBackStack<AppSettings>(inclusive = true) },
            )
        }
        composable<ReminderSettingsRoute> {
            ReminderTimesScreen(viewModel { ReminderTimesViewModel(parts.api) }, onUnsaved = { unsaved = it }, onBack = { nav.popBackStack<ReminderSettingsRoute>(inclusive = true) })
        }
        composable<RecordingSettingsRoute> {
            RecordingSettingsScreen(viewModel { RecordingSettingsViewModel(parts.api) }, onUnsaved = { unsaved = it }, onBack = { nav.popBackStack<RecordingSettingsRoute>(inclusive = true) })
        }
    }
    val draft = model.draft
    val classDraft = model.classDraft
    val loaded = model.loaded
    if (loaded != null) {
        val words = DateWords(LocalResources.current, loaded.twelveHour)
        DeadlineDetails(details, loaded, model, words)
        ClassDetails(details, loaded, model, words)
    }
    if (draft != null && loaded != null) DeadlineForm(draft, loaded, model)
    if (classDraft != null && loaded != null) ClassForm(classDraft, loaded, model)
    val newNote = model.newNote
    if (newNote != null) NewNoteDialog(newNote, model::saveNewNote, model::closeNewNote)
    ReminderQuestion(parts.reminders)

    val tap = taps.open
    val writing = model.writing
    val formOpen = draft != null || classDraft != null || writing != null || newNote != null || unsaved
    // After signing in again, or after the phone closed the app
    LaunchedEffect(writing) { if (writing != null) nav.navigate(NoteRoute(writing.id)) { launchSingleTop = true } }
    LaunchedEffect(tap, formOpen) {
        if (tap == null || formOpen) return@LaunchedEffect // it waits until the form closes
        details.close()
        nav.popBackStack<Home>(inclusive = false)
        if (model.follow(tap)) details.open(tap.type, tap.id)
        taps.done(tap)
    }
}

/**
 * View models inside [content] go when it leaves the screen. In the activity's own store, the typed password would
 * outlive Sign in, and what one sign-in loaded would outlive Sign out.
 */
@Composable
private fun OwnViewModels(content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalViewModelStoreOwner provides rememberViewModelStoreOwner(), content = content)
}
