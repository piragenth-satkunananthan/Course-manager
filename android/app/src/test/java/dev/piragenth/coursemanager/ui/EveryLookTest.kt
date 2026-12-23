package dev.piragenth.coursemanager.ui

import android.Manifest
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModelProvider
import dev.piragenth.coursemanager.BuildConfig
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.reminders.PhoneReminders
import dev.piragenth.coursemanager.reminders.ReminderTap
import dev.piragenth.coursemanager.reminders.Taps
import dev.piragenth.coursemanager.ui.deadlines.DEADLINES_LIST
import dev.piragenth.coursemanager.ui.home.HOME_LIST
import dev.piragenth.coursemanager.ui.theme.AppTheme
import dev.piragenth.coursemanager.ui.theme.Colour
import dev.piragenth.coursemanager.ui.timetable.TIMETABLE_LIST
import java.io.File
import kotlin.time.Duration.Companion.milliseconds
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

/** Each screen and state, light and dark, at normal and 200% text, on a screen as small as the phone's. */
@RunWith(ParameterizedRobolectricTestRunner::class)
class EveryLookTest(private val dark: Boolean, private val textSize: Float) {
    @get:Rule(order = 0)
    val look = object : ExternalResource() {
        override fun before() {
            RuntimeEnvironment.setQualifiers(if (dark) "+night" else "+notnight")
            RuntimeEnvironment.setFontScale(textSize)
        }
    }

    @get:Rule(order = 1)
    val server = PretendServer()

    @get:Rule(order = 2)
    val screen = createAndroidComposeRule<ComponentActivity>()

    private fun open() = screen.setContent { AppTheme { App(server.parts) } }

    private fun waitFor(text: String) = screen.waitUntil(10_000) { screen.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }

    /** The dialog on top of another one. */
    private fun checkDialog(name: String, vararg texts: String) {
        screen.waitForIdle()
        System.getenv("LOOKS")?.let { folder ->
            val dialogs = screen.onAllNodes(isDialog())
            val bitmap = dialogs[dialogs.fetchSemanticsNodes().size - 1].captureToImage().asAndroidBitmap()
            val look = "$name-${if (dark) "dark" else "light"}-${(textSize * 100).toInt()}-sdk${android.os.Build.VERSION.SDK_INT}"
            File(folder, "$look.png").outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
        }
        for (text in texts) screen.onNodeWithText(text).assertIsDisplayed()
    }

    /** Everything can be reached and read, no text is cut off, and everything tappable is at least 48 dp. */
    private fun check(name: String, vararg texts: String) {
        screen.waitForIdle()
        picture(name)
        for (text in texts) {
            val node = screen.onNodeWithText(text, useUnmergedTree = true)
            if (node.fetchSemanticsNode().canScroll()) node.performScrollTo()
            node.assertIsDisplayed()
            val visible = node.fetchSemanticsNode().let { it.boundsInRoot.height >= it.size.height - 1 && it.boundsInRoot.width >= it.size.width - 1 }
            assertTrue("$name: \"$text\" is partly hidden", visible)
            val layouts = mutableListOf<TextLayoutResult>()
            assertEquals(true, node.fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action?.invoke(layouts))
            val shown = layouts.single()
            val whole = !shown.didOverflowHeight &&
                (0 until shown.lineCount).all { !shown.isLineEllipsized(it) && shown.getLineRight(it) <= shown.size.width + 1 }
            assertTrue("$name: \"$text\" is cut off", whole)
        }
        val tappable = screen.onAllNodes(hasClickAction())
        repeat(tappable.fetchSemanticsNodes().size) {
            val node = tappable[it].fetchSemanticsNode()
            // Half scrolled away, it has half a touch area. It is measured in the picture that shows all of it.
            if (node.boundsInRoot.height < node.size.height || node.boundsInRoot.width < node.size.width) return@repeat
            val (width, height) = node.touchBoundsInRoot.size
            with(screen.density) {
                assertTrue("$name: ${node.config} is $width x $height", height.toDp() >= 47.9.dp && width.toDp() >= 47.9.dp)
            }
        }
    }

    /** Inside something that scrolls. A dialog's text that scrolls by itself is all there already. */
    private fun SemanticsNode.canScroll() = generateSequence(parent) { it.parent }.any { SemanticsActions.ScrollBy in it.config }

    /** The page has the scheme's background. With LOOKS set to a folder, the pictures are kept there to look at. */
    private fun picture(name: String) {
        val dialog = screen.onAllNodes(isDialog()).fetchSemanticsNodes().isNotEmpty()
        val bitmap = screen.onAllNodes(if (dialog) isDialog() else isRoot())[0].captureToImage().asAndroidBitmap()
        if (!dialog) assertEquals(Colour.Background.of(dark).toArgb(), bitmap.getPixel(2, 2))
        System.getenv("LOOKS")?.let { folder ->
            val look = "$name-${if (dark) "dark" else "light"}-${(textSize * 100).toInt()}-sdk${android.os.Build.VERSION.SDK_INT}"
            File(folder, "$look.png").outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    @Test
    fun `sign in`() {
        server.parts.sessions.load()
        open()
        check("sign-in", screen.activity.getString(R.string.app_name), "Sign in to see what's due.", "Email (required)", "Password (required)", "Sign in", "Forgot password?")
    }

    @Test
    fun `sign in with every message`() {
        server.parts.sessions.load()
        open()
        screen.onNodeWithText("Sign in").performScrollTo().performClick()
        check("sign-in-empty-fields", "Enter your email", "Enter your password")
    }

    @Test
    fun `sign in after the server ended the session`() {
        server.signedIn()
        server.parts.sessions.ended(checkNotNull(server.parts.sessions.session))
        open()
        check("sign-in-ended", "You were signed out. Sign in again.", "Sign in", "Forgot password?")
    }

    private fun checkHome(name: String, vararg texts: String) = checkList(HOME_LIST, name, *texts)

    /** Every text on the way down a list: nothing is cut off, whatever the size. */
    private fun checkList(list: String, name: String, vararg texts: String) {
        screen.waitUntil(10_000) { screen.onAllNodes(hasTestTag(list)).fetchSemanticsNodes().isNotEmpty() }
        for ((n, text) in texts.withIndex()) {
            screen.onNodeWithTag(list).performScrollToNode(hasText(text))
            check("$name-$n", text)
        }
    }

    @Test
    fun home() {
        server.signedIn()
        server.fullAccount()
        open()
        checkHome(
            "home",
            "WhatsApp disconnected since 09:45. New announcements aren't being read.", "Resume", "Today · Thu 19 Nov", "EX2050 Lecture",
            "EX2030 attendance: 44% (min 80%). You can't reach 80% even if you attend every class left.", "Overdue (2)", "Reading summary",
            "Lab sheet 4", "Check these (4)", "Group report: due Wed 18 Nov → Thu 19 Nov, 16:30", "Exams with date TBA (1)",
            "Recent changes (48 h)",
        )
    }

    @Test
    fun `an empty home, and one that couldn't load`() {
        server.signedIn()
        server.pages[PretendServer.DASHBOARD] = server.page(500)
        open()
        waitFor("Try again")
        check("home-failed", "Something went wrong. Try again.", "Try again", "Open the website")
        server.pages[PretendServer.DASHBOARD] = server.page(200, example("dashboard-empty"))
        screen.onNodeWithText("Try again").performClick()
        waitFor("No classes today.")
        checkHome("home-empty", "No classes today.", "Nothing due in the next 14 days.")
    }

    @Test
    fun `offline, from the saved copy`() {
        server.signedIn()
        server.fullAccount()
        open()
        waitFor("WhatsApp disconnected since 09:45. New announcements aren't being read.")
        server.disconnect()
        screen.onNodeWithContentDescription("Refresh").performClick()
        val offline = "Offline. Last updated 10:30. Changes are off until you're connected."
        waitFor(offline)
        check("offline", offline, "Try again")
    }

    @Test
    fun `deadlines, their details, and an empty list`() {
        server.signedIn()
        server.fullAccount()
        open()
        waitFor("WhatsApp disconnected since 09:45. New announcements aren't being read.")
        check("tabs", "Deadlines")
        screen.onNodeWithText("Deadlines").performClick()
        checkList(DEADLINES_LIST, "deadlines", "Assignments", "All Courses", "Overdue (2)", "Reading summary", "This week (2)", "Lab sheet 4")
        screen.onNodeWithTag(DEADLINES_LIST).performScrollToNode(hasText("Lab sheet 3"))
        screen.onNodeWithText("Lab sheet 3").performClick()
        waitFor("Questions 1 to 4")
        check("details", "Where to submit", "The course page", "Questions 1 to 4", "In progress", "Edit", "Delete")
        screen.onNodeWithText("Delete").performScrollTo().performClick()
        waitFor("Delete Lab sheet 3?")
        checkDialog("delete", "Delete Lab sheet 3?", "Its reminders stop. This can't be undone.", "Cancel", "Delete Assignment")
    }

    private fun openTimetable() {
        screen.onNodeWithText("Timetable").performClick()
        screen.waitUntil(10_000) { screen.onAllNodes(hasTestTag(TIMETABLE_LIST)).fetchSemanticsNodes().isNotEmpty() && screen.onAllNodes(hasTestTag(HOME_LIST)).fetchSemanticsNodes().isEmpty() }
    }

    @Test
    fun `timetable, a day with nothing, one that failed, and offline`() {
        server.signedIn()
        server.fullAccount()
        open()
        waitFor("WhatsApp disconnected since 09:45. New announcements aren't being read.")
        openTimetable()
        for (tab in listOf("Home", "Deadlines")) check("timetable-tabs", tab)
        checkList(TIMETABLE_LIST, "timetable", "EX2060 Lab", "EX2070 Tutorial", "EX2050 Lecture", "Example Holiday (Holiday). No classes.", "Due", "Group report")
        repeat(2) { screen.onNodeWithContentDescription("Next day").performClick() }
        check("timetable-empty", "Sat 21 Nov", "Today", "No classes on Sat 21 Nov.")
        server.pages[PretendServer.calendar("2026-12")] = server.page(500)
        repeat(16) { screen.onNodeWithContentDescription("Next day").performClick() }
        waitFor("This day couldn't be loaded. Try again.")
        check("timetable-failed", "Mon 7 Dec", "This day couldn't be loaded. Try again.", "Try again")
        server.disconnect()
        screen.onNodeWithText("Try again").performClick()
        waitFor("Connect to see this day.")
        check("timetable-offline", "Connect to see this day.", "Offline. Last updated 10:30. Changes are off until you're connected.")
    }

    @Test
    fun `a class's details, with a mark that was refused`() {
        server.signedIn()
        server.fullAccount()
        open()
        waitFor("WhatsApp disconnected since 09:45. New announcements aren't being read.")
        openTimetable()
        screen.onNodeWithTag(TIMETABLE_LIST).performScrollToNode(hasText("EX2020 Tutorial"))
        screen.onNodeWithText("EX2020 Tutorial").performClick()
        waitFor("Open Zoom")
        check("class", "Thu 19 Nov, 10:00 to 11:00", "Session Group", "Open Zoom", "Edit on the website")
        server.answer(400, example("attendance-not-started"))
        screen.onNode(hasContentDescription("Mark EX2020 Tutorial Present") and hasAnyAncestor(isDialog())).performScrollTo().performClick()
        screen.waitUntil(10_000) { screen.onAllNodes(hasText("This class hasn't started yet") and hasAnyAncestor(isDialog())).fetchSemanticsNodes().isNotEmpty() }
        screen.onNode(hasText("This class hasn't started yet") and hasAnyAncestor(isDialog())).performScrollTo()
        picture("class-refused")
    }

    @Test
    fun `the details of a class that was recorded in part`() {
        server.signedIn()
        server.fullAccount { it.replace(Regex("null(,\\s+\"recordingError\": \"not recorded)"), "\"https://drive.example/part\"$1") }
        open()
        waitFor("WhatsApp disconnected since 09:45. New announcements aren't being read.")
        openTimetable()
        screen.onNodeWithTag(TIMETABLE_LIST).performScrollToNode(hasText("EX2060 Lab"))
        screen.onNodeWithText("EX2060 Lab").performClick()
        waitFor("Open the Recording")
        check("class-recorded", "Open the Recording", "Not all recorded: overlapped", "Edit on the website")
    }

    @Test
    fun `the Assignment form, its messages and its pickers`() {
        server.signedIn()
        server.fullAccount()
        open()
        waitFor("WhatsApp disconnected since 09:45. New announcements aren't being read.")
        screen.onNodeWithContentDescription("Add Assignment").performClick()
        waitFor("Course (required)")
        check(
            "form", "Add Assignment", "Course (required)", "Title (required)", "Due date (required)", "Due time",
            "Leave empty if no time was announced (treated as 23:59)", "Where to submit", "Group work", "Save Assignment", "Description",
        )
        server.answer(400, example("assignment-empty"))
        screen.onNodeWithText("Save Assignment").performScrollTo().performClick()
        waitFor("Check the highlighted fields")
        check("form-messages", "Check the highlighted fields", "Choose a Course", "Enter a title", "Use the format YYYY-MM-DD")
        screen.onNodeWithText("Due date (required)").performScrollTo().performClick()
        waitFor("Cancel")
        checkDialog("form-date", "Cancel", "OK")
        screen.onNodeWithText("Cancel").performClick()
        screen.onNodeWithText("Due time").performScrollTo().performClick()
        waitFor("Cancel")
        checkDialog("form-time", "Cancel", "OK")
    }

    @Test
    fun `deadlines with nothing in it`() {
        server.signedIn()
        open()
        waitFor("No classes today.")
        screen.onNodeWithText("Deadlines").performClick()
        val none = "No Courses yet. Assignments and Exams belong to a Course, so add one first."
        waitFor(none)
        check("deadlines-empty", none, "Add a Course on the website")
    }

    @Test
    fun `app settings, and sign out without a connection`() {
        server.signedIn()
        open()
        screen.onNodeWithContentDescription("App settings").performClick()
        waitFor("Sign out")
        waitFor("Phone reminders")
        check(
            "app-settings", "App settings", "Phone reminders", "Before each Deadline and when something needs you, as well as the email",
            "Open the website", "Sign out", "Version ${BuildConfig.VERSION_NAME}",
        )
        server.disconnect()
        screen.onNodeWithText("Sign out").performScrollTo().performClick()
        waitFor("Couldn't sign out")
        check("sign-out-failed", "Couldn't sign out", "Try again", "Sign out on this phone only")
    }

    @Test
    fun `why it asks for reminders, and what to do when Android blocks them`() {
        server.signedIn()
        server.parts.sessions.changePhone { it - PhoneReminders.ASKED }
        server.phone.allowed = false
        open()
        waitFor("Get reminders on this phone?")
        check(
            "reminders-ask", "Get reminders on this phone?",
            "Course-manager can remind you before a Deadline, even when the app is closed. Android will ask whether it may send notifications. " +
                "The emails come either way.",
            "Continue", "Not now",
        )
        screen.onNodeWithText("Not now").performClick()
        screen.onNodeWithContentDescription("App settings").performClick()
        waitFor("Phone reminders")
        // Android has already been asked, so it answers by itself that the app has the permission. The reminders are still blocked.
        shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        screen.onNodeWithText("Phone reminders").performClick()
        val blocked = "Android blocks this app's notifications. Allow them in the phone's settings."
        waitFor(blocked)
        check("reminders-blocked", "Phone reminders", blocked, "Open the phone's settings")
    }

    @Test
    fun `home when reminders are off, blocked or not set up`() {
        server.signedIn()
        server.patience = 100.milliseconds
        val parts = server.newParts()
        parts.sessions.load()
        parts.reminders.switch(false)
        screen.setContent { AppTheme { App(parts) } }
        checkHome("home-reminders-off", "Phone reminders are off. Reminders come only by email.", "Turn on")

        parts.reminders.switch(true)
        val unreachable = "This phone isn't getting reminders. They still come by email."
        waitFor(unreachable)
        checkHome("home-reminders-unreachable", unreachable, "Set up again")

        server.phone.allowed = false
        parts.reminders.opened()
        val blocked = "Android blocks this app's notifications. Allow them in the phone's settings."
        waitFor(blocked)
        checkHome("home-reminders-blocked", blocked, "Open the phone's settings")
    }

    @Test
    fun `home when there is a newer version`() {
        server.signedIn()
        server.parts.reminders.switch(false)
        server.other.enqueue(server.page(200, """{"tag_name":"android-5"}"""))
        screen.setContent { AppTheme { App(server.withUpdates()) } }
        waitFor("Version 5 is available")
        checkHome("home-update", "Version 5 is available", "Download", "Phone reminders are off. Reminders come only by email.")
    }

    @Test
    fun `a reminder of something that is gone`() {
        server.signedIn()
        open()
        waitFor("No classes today.")
        val tap = ReminderTap(Deadline.EXAM, "00000000-0000-4000-8000-000000000409", submit = false)
        screen.runOnUiThread { ViewModelProvider(screen.activity)[Taps::class.java].add(tap) }
        val gone = "That Assignment or Exam isn't there any more."
        waitFor(gone)
        check("reminder-gone", gone)
    }

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "dark {0}, text x{1}")
        fun looks() = listOf(arrayOf<Any>(false, 1f), arrayOf<Any>(true, 1f), arrayOf<Any>(false, 2f), arrayOf<Any>(true, 2f))
    }
}
