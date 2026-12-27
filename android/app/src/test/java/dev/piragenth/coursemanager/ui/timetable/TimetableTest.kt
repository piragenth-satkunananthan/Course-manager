package dev.piragenth.coursemanager.ui.timetable

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.lifecycle.Lifecycle
import androidx.test.espresso.Espresso
import dev.piragenth.coursemanager.AppParts
import dev.piragenth.coursemanager.EMAIL
import dev.piragenth.coursemanager.PASSWORD
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.PretendServer.Companion.calendar
import dev.piragenth.coursemanager.SET_COOKIE
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.openAppSettings
import dev.piragenth.coursemanager.ui.App
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.home.HOME_LIST
import dev.piragenth.coursemanager.ui.theme.AppTheme
import java.time.Instant
import java.time.LocalDate
import java.util.TimeZone
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Timetable, day by day, against the months the server's own tests prove it sends. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h3000dp-mdpi")
class TimetableTest {
    @get:Rule(order = 0)
    val server = PretendServer()

    @get:Rule(order = 1)
    val screen = createAndroidComposeRule<ComponentActivity>()

    private val phoneZone = TimeZone.getDefault()

    /** Behind Colombo: a date read in the phone's own time zone would be a day off. */
    @Before
    fun elsewhere() = TimeZone.setDefault(TimeZone.getTimeZone("America/Los_Angeles"))

    @After
    fun home() = TimeZone.setDefault(phoneZone)

    private fun there(text: String) = screen.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    private fun waitFor(text: String) = screen.waitUntil("\"$text\" shows", WAIT) { there(text) }

    private fun shows(list: String) = screen.onAllNodes(hasTestTag(list)).fetchSemanticsNodes().isNotEmpty()

    private fun show(parts: AppParts = server.parts) = screen.setContent { AppTheme { App(parts) } }

    private fun tab(name: String) = screen.onNode(hasText(name) and hasClickAction()).performClick()

    private fun openTimetable() {
        screen.waitUntil(WAIT) { shows(HOME_LIST) }
        tab("Timetable")
        screen.waitUntil(WAIT) { shows(TIMETABLE_LIST) && !shows(HOME_LIST) }
    }

    private fun open(now: String? = null, change: (String) -> String = { it }) {
        if (now != null) server.clock.now = Instant.parse(now)
        server.signedIn()
        server.fullAccount(change)
        show()
        openTimetable()
    }

    /** What is saved by loading everything once, and the app started again without a connection: for good, or [forNow]. */
    private fun openOffline(at: String, go: LocalDate? = null, forNow: Boolean = false, change: (String) -> String = { it }) {
        server.signedIn()
        server.fullAccount(change)
        val model = StudentViewModel(server.parts)
        screen.runOnUiThread { model.load() }
        waitForLoad(model)
        if (go != null) {
            server.copyFile.delete()
            screen.runOnUiThread { model.goTo(go) }
            waitForLoad(model)
        }
        if (forNow) server.pages[PretendServer.DASHBOARD] = server.lostConnection() else server.disconnect()
        server.clock.now = Instant.parse(at)
        show(server.newParts().apply { sessions.load() })
        waitFor("Offline. Last updated")
    }

    private fun waitForLoad(model: StudentViewModel) = screen.waitUntil(WAIT) {
        screen.waitForIdle()
        !model.loading && server.copyFile.exists()
    }

    private fun next(times: Int = 1) = repeat(times) { screen.onNodeWithContentDescription("Next day").performClick() }

    private fun previous(times: Int = 1) = repeat(times) { screen.onNodeWithContentDescription("Previous day").performClick() }

    private fun headings() = screen.onAllNodes(isHeading()).fetchSemanticsNodes().sortedBy { it.boundsInRoot.top }.map { it.config[SemanticsProperties.Text].single().text }

    /** What the row of buttons says the day is. */
    private fun day() = headings()[1]

    /** What TalkBack reads for the row that has [text]. */
    private fun sentence(text: String): List<String> =
        screen.onNode(hasText(text) and SemanticsMatcher("a row") { it.config.isMergingSemanticsOfDescendants }).fetchSemanticsNode().config.let { row ->
            row.getOrNull(SemanticsProperties.ContentDescription).orEmpty() + row.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text }
        }

    private fun asked(month: String) = server.pagesRead.count { it == calendar(month) }

    private fun leaveFor(seconds: Long) {
        screen.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        server.clock.now = server.clock.now.plusSeconds(seconds)
        screen.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        screen.waitForIdle()
    }

    @Test
    fun `today's classes, the Holiday by name and what is due, in the website's words`() {
        open()
        assertEquals(listOf("Timetable", "Today · Thu 19 Nov", "Due"), headings())
        assertEquals(listOf("10:00 to 11:00", "EX2020 Tutorial", "Group B", "Now", "Online"), sentence("EX2020 Tutorial"))
        assertEquals(listOf("13:00 to 15:00", "EX2040 Lab", "Lab 2", "Cancelled"), sentence("EX2040 Lab"))
        assertEquals(listOf("15:00 to 17:00", "EX2050 Lecture", "Hall 3", "Moved from Wed 18 Nov, 09:00"), sentence("EX2050 Lecture"))
        assertEquals(listOf("09:00 to 10:00", "EX2070 Tutorial", "Extra session", "Online", "Excused"), sentence("EX2070 Tutorial"))
        val holiday = screen.onNodeWithText("Example Holiday (Holiday). No other classes.").fetchSemanticsNode().boundsInRoot.top
        assertTrue(holiday > screen.onNodeWithText("EX2050 Lecture").fetchSemanticsNode().boundsInRoot.bottom)
        assertEquals(listOf("EX2020 · Assignment", "Group report", "Due Thu 19 Nov, 16:30 · today", "Due today"), sentence("Group report"))
        screen.onNode(hasText("Today") and hasClickAction()).assertDoesNotExist() // it is today already
    }

    @Test
    fun `tomorrow says what and where`() {
        open()
        next()
        assertEquals("Fri 20 Nov", day())
        assertEquals(listOf("11:00 to 12:00", "EX2010 Tutorial", "Hall 4"), sentence("EX2010 Tutorial"))
        assertEquals("Due tomorrow", sentence("Lab sheet 4").last())
        screen.onNodeWithText("Lab sheet 4").performClick()
        waitFor("Status") // its details
        assertEquals(1, asked("2026-11"))
    }

    @Test
    fun `a day with nothing says so, and Today comes back`() {
        open()
        next(2)
        assertEquals("Sat 21 Nov", day())
        screen.onNodeWithText("No classes on Sat 21 Nov.").assertExists()
        assertFalse(there("Due"))
        screen.onNode(hasText("Today") and hasClickAction()).performClick()
        assertEquals("Today · Thu 19 Nov", day())
        previous()
        assertEquals("Wed 18 Nov", day())
    }

    @Test
    fun `a moved class shows on its new day only`() {
        open(now = "2026-11-30T05:00:00Z")
        assertEquals("Today · Mon 30 Nov", day())
        screen.onNodeWithText("No classes on Mon 30 Nov.").assertExists()
        next(8)
        waitFor("EX2030 Lecture")
        assertEquals("Tue 8 Dec", day())
        assertEquals(listOf("10:00 to 12:00", "EX2030 Lecture", "Moved from Mon 30 Nov, 08:00"), sentence("EX2030 Lecture"))
    }

    @Test
    fun `the first days of the next month are there without another request`() {
        open(now = "2026-11-30T05:00:00Z")
        next(3)
        assertEquals("Thu 3 Dec", day())
        screen.onNodeWithText("EX2060 Lab").assertExists()
        assertEquals(0, asked("2026-12"))
        assertEquals(1, asked("2026-11"))
    }

    @Test
    fun `the next month loads when its days are needed`() {
        open(now = "2026-11-30T05:00:00Z")
        next(6)
        assertEquals("Sun 6 Dec", day())
        assertEquals(0, asked("2026-12"))
        server.pages[calendar("2026-12")] = server.page(200, example("calendar-2026-12"), delayMs = 1500)
        next()
        waitFor("Loading")
        previous()
        screen.onNodeWithText("No classes on Sun 6 Dec.").assertExists()
        next()
        waitFor("EX2030 Lecture")
        assertEquals("Mon 7 Dec", day())
        assertEquals(1, asked("2026-12"))
    }

    @Test
    fun `moving on while a month loads ends on the right day`() {
        server.signedIn()
        server.fullAccount()
        val model = StudentViewModel(server.parts)
        screen.runOnUiThread { model.load() }
        waitForLoad(model)
        server.pages[calendar("2026-12")] = server.page(200, example("calendar-2026-12"), delayMs = 700)
        screen.runOnUiThread { model.goTo(LocalDate.parse("2026-12-20")) }
        screen.waitUntil(WAIT) { asked("2026-12") == 1 }
        val far = LocalDate.parse("2027-02-15")
        screen.runOnUiThread { model.goTo(far) }
        waitForLoad(model)
        assertEquals(far, model.day)
        assertTrue(far in checkNotNull(model.loaded).days)
    }

    @Test
    fun `a reply without the day isn't asked for again and again`() {
        server.signedIn()
        server.fullAccount()
        val model = StudentViewModel(server.parts)
        screen.runOnUiThread { model.load() }
        waitForLoad(model)
        server.pages[calendar("2027-02")] = server.page(200, """{"month":"2027-02","days":[]}""")
        screen.runOnUiThread { model.goTo(LocalDate.parse("2027-02-15")) }
        waitForLoad(model)
        assertEquals(1, asked("2027-02"))
    }

    @Test
    fun `a month that fails says so, and Try again brings it`() {
        open(now = "2026-11-30T05:00:00Z")
        server.pages[calendar("2026-12")] = server.page(500, "<html>")
        next(7)
        waitFor("This day couldn't be loaded. Try again.")
        waitFor("Couldn't refresh. Last updated 10:30.")
        previous(4)
        screen.onNodeWithText("EX2060 Lab").assertExists()
        next(4)
        waitFor("This day couldn't be loaded. Try again.")
        server.pages[calendar("2026-12")] = server.page(200, example("calendar-2026-12"))
        screen.onNodeWithText("Try again").performClick()
        waitFor("EX2030 Lecture")

        server.disconnect()
        next(35)
        waitFor("Connect to see this day.")
        assertEquals("Mon 11 Jan", day())
        previous(35)
        screen.onNodeWithText("EX2030 Lecture").assertExists()
    }

    @Test
    fun `a Break Week is named on each of its days`() {
        open(now = "2026-12-13T05:00:00Z")
        for (day in listOf("Mon 14 Dec", "Tue 15 Dec", "Wed 16 Dec", "Thu 17 Dec", "Fri 18 Dec", "Sat 19 Dec", "Sun 20 Dec")) {
            next()
            assertEquals(day, day())
            screen.onNodeWithText("Study week (Break Week). No classes.").assertExists()
        }
        next()
        screen.onNodeWithText("EX2030 Lecture").assertExists()
    }

    @Test
    fun `the month is Colombo's`() {
        open(now = "2026-11-30T19:00:00Z") // 00:30 on 1 December there
        assertEquals("Today · Tue 1 Dec", day())
        assertEquals(1, asked("2026-12"))
        assertEquals(0, asked("2026-11"))
    }

    @Test
    fun `at midnight Today moves on, and a chosen day stays`() {
        open(now = "2026-11-19T18:29:00Z") // 23:59 in Colombo
        assertEquals("Today · Thu 19 Nov", day())
        leaveFor(seconds = 60)
        assertEquals("Today · Fri 20 Nov", day())
        screen.onNodeWithText("EX2010 Tutorial").assertExists()
        next(3)
        assertEquals("Mon 23 Nov", day())
        leaveFor(seconds = 24 * 3600)
        assertEquals("Mon 23 Nov", day())
    }

    @Test
    fun `ticking an Assignment here shows on Home, and one whose date has changed leaves the day at once`() {
        open()
        server.answer(200, example("assignment-status"))
        screen.onNodeWithContentDescription("Mark Group report submitted").performClick()
        waitFor("Marked Group report submitted")
        tab("Home")
        screen.waitUntil(WAIT) { shows(HOME_LIST) && !shows(TIMETABLE_LIST) }
        screen.onNodeWithContentDescription("Mark Group report submitted").assertIsOn()
        openTimetable()
        server.answer(200, example("assignment-status").replace("\"2026-11-19\"", "\"2026-11-27\""))
        screen.onNodeWithContentDescription("Mark Group report submitted").performClick()
        screen.waitUntil(WAIT) { !there("EX2020 · Assignment") }
        screen.onNodeWithText("Due").assertDoesNotExist()
    }

    @Test
    fun `one that was deleted, or is an archived Course's, isn't named`() {
        open()
        next(6)
        assertEquals("Wed 25 Nov", day())
        screen.onNodeWithText("EX2050 Lecture").assertExists()
        assertFalse(there("Of an archived Course"))
        assertFalse(there("Due"))
    }

    @Test
    fun `an unknown kind, status, colour, off-day or field is text or left out, never a crash`() {
        open {
            it.replaceFirst("\"kind\": \"lab\"", "\"kind\": \"guest_talk\"")
                .replaceFirst("\"status\": \"cancelled\"", "\"status\": \"postponed\"")
                .replaceFirst("\"colour\": \"violet\"", "\"colour\": \"gold\", \"added\": {\"more\": [1]}")
                .replaceFirst("\"attendance\": \"excused\"", "\"attendance\": \"late\"")
                .replaceFirst("\"kind\": \"holiday\"", "\"kind\": \"strike_day\"")
                .replaceFirst("\"type\": \"exam\"", "\"type\": \"field_trip\"")
        }
        assertEquals(listOf("07:00 to 08:00", "EX2060 Guest talk", "Lab 1", "Online", "Absent"), sentence("EX2060 Guest talk"))
        assertEquals(listOf("13:00 to 15:00", "EX2040 Lab", "Lab 2"), sentence("EX2040 Lab"))
        assertEquals(listOf("09:00 to 10:00", "EX2070 Tutorial", "Extra session", "Online"), sentence("EX2070 Tutorial"))
        screen.onNodeWithText("Example Holiday (Strike day). No other classes.").assertExists()
    }

    @Test
    fun `a month without its days is an error, never no classes`() {
        server.signedIn()
        server.pages[calendar("2026-11")] = server.page(200, """{"month":"2026-11"}""")
        show()
        waitFor("Something went wrong. Try again.")
        assertFalse(there("No classes"))
    }

    @Test
    fun `Back closes open details first, then goes Home`() {
        open()
        next()
        screen.onNodeWithText("EX2010 Tutorial").performClick()
        waitFor("Edit on the website")
        Espresso.pressBack()
        screen.waitUntil(WAIT) { !there("Edit on the website") }
        assertEquals("Fri 20 Nov", day())
        Espresso.pressBack()
        screen.waitUntil(WAIT) { shows(HOME_LIST) && !shows(TIMETABLE_LIST) }
    }

    @Test
    fun `the chosen day is still there after another tab`() {
        open()
        next()
        tab("Deadlines")
        screen.waitUntil(WAIT) { !shows(TIMETABLE_LIST) }
        openAgain()
        assertEquals("Fri 20 Nov", day())
    }

    @Test
    fun `the chosen day and the open details are still there after Android ended the app in the background`() {
        server.clock.now = Instant.parse("2026-11-30T05:00:00Z")
        server.signedIn()
        server.fullAccount()
        var parts = server.parts
        val phone = StateRestorationTester(screen)
        phone.setContent { AppTheme { App(parts) } }
        openTimetable()
        next(7)
        waitFor("EX2030 Lecture")
        screen.onNodeWithText("EX2030 Lecture").performClick()
        waitFor("Edit on the website")

        parts = server.newParts().apply { sessions.load() }
        server.pagesRead.clear()
        phone.emulateSavedInstanceStateRestore()
        screen.waitUntil("it has loaded again", WAIT) { asked("2026-11") == 1 && shows(TIMETABLE_LIST) && !there("aren't kept on this phone") }
        screen.onNodeWithText("Edit on the website").assertExists()
        assertEquals(1, asked("2026-12"))
        Espresso.pressBack()
        screen.waitUntil(WAIT) { !there("Edit on the website") }
        assertEquals("Mon 7 Dec", day())
        screen.onNode(hasText("Today") and hasClickAction()).performClick()
        assertEquals("Today · Mon 30 Nov", day())
    }

    private fun openAgain() {
        tab("Timetable")
        screen.waitUntil(WAIT) { shows(TIMETABLE_LIST) && headings().first() == "Timetable" }
    }

    @Test
    fun `offline, Timetable opens with today, tomorrow and the rest of the month`() {
        openOffline(at = "2026-11-19T05:00:00Z")
        openTimetable()
        waitFor("Offline. Last updated 10:30.")
        // Neither the marks nor the Zoom links are kept, so there is nothing to mark on top of.
        assertEquals(listOf("07:00 to 08:00", "EX2060 Lab", "Lab 1"), sentence("EX2060 Lab"))
        assertEquals(listOf("15:00 to 17:00", "EX2050 Lecture", "Hall 3", "Moved from Wed 18 Nov, 09:00"), sentence("EX2050 Lecture"))
        screen.onNodeWithText("Holiday. No other classes.").assertExists()
        screen.onNode(hasContentDescription("Mark EX2060 Lab Present")).assertDoesNotExist()
        screen.onNodeWithContentDescription("Mark Group report submitted").assertIsNotEnabled()
        screen.onNodeWithText("EX2060 Lab").performClick()
        waitFor("Your Attendance, the Zoom link and the Recording aren't kept on this phone. Connect to see them.")
        assertFalse(there("Open Zoom"))
        Espresso.pressBack()
        next()
        assertEquals(listOf("11:00 to 12:00", "EX2010 Tutorial", "Hall 4"), sentence("EX2010 Tutorial"))
        screen.onNodeWithText("Lab sheet 4").assertExists()
        next(14)
        assertEquals("Fri 4 Dec", day())
        screen.onNodeWithText("EX2010 Tutorial").assertExists()
    }

    @Test
    fun `a day that was never saved says so, and appears once connected`() {
        openOffline(at = "2026-12-06T05:00:00Z", forNow = true)
        openTimetable()
        assertEquals("Today · Sun 6 Dec", day())
        next()
        waitFor("Connect to see this day.")
        server.fullAccount()
        screen.onNodeWithText("Try again").performClick()
        waitFor("EX2030 Lecture")
        assertEquals("Mon 7 Dec", day())
    }

    @Test
    fun `a day that couldn't be reached appears once connected`() {
        server.signedIn()
        server.fullAccount()
        server.clock.now = Instant.parse("2026-11-30T05:00:00Z")
        show()
        openTimetable()
        server.pages[calendar("2026-12")] = server.lostConnection()
        next(7)
        waitFor("Connect to see this day.")
        server.pages[calendar("2026-12")] = server.page(200, example("calendar-2026-12"))
        screen.onNodeWithText("Try again").performClick()
        waitFor("EX2030 Lecture")
    }

    @Test
    fun `offline the next day, Home shows that day's classes`() {
        openOffline(at = "2026-11-20T05:00:00Z")
        screen.onNodeWithText("Today · Fri 20 Nov").assertExists()
        assertEquals(listOf("11:00 to 12:00", "EX2010 Tutorial", "Hall 4"), sentence("EX2010 Tutorial"))
        assertFalse(there("EX2020 Tutorial"))
    }

    @Test
    fun `the last other month looked at is saved too`() {
        openOffline(at = "2026-11-19T05:00:00Z", go = LocalDate.parse("2026-12-24"))
        openTimetable()
        next(35)
        assertEquals("Thu 24 Dec", day())
        screen.onNodeWithText("EX2060 Lab").assertExists()
    }

    @Test
    fun `signing out while a month loads leaves no file behind, and the next sign-in starts on today`() {
        open(now = "2026-11-30T05:00:00Z")
        next(6)
        server.pages[calendar("2026-12")] = server.page(200, example("calendar-2026-12"), delayMs = 1000)
        next()
        screen.openAppSettings()
        server.answer(200, """{"success":true}""")
        screen.onNodeWithText("Sign out").performClick()
        waitFor("Sign in to see what's due.")
        Thread.sleep(1200) // the month has come by now
        screen.waitForIdle()
        assertEquals(emptyList<String>(), server.savedFiles.map { it.name })

        server.answer(200, "{}", "Set-Cookie" to SET_COOKIE)
        screen.onNodeWithText("Email (required)").performTextInput(EMAIL)
        screen.onNodeWithText("Password (required)").performTextInput(PASSWORD)
        screen.onNodeWithText("Sign in").performClick()
        openTimetable()
        assertEquals("Today · Mon 30 Nov", day())
    }

    private companion object {
        const val WAIT = 10_000L
    }
}
