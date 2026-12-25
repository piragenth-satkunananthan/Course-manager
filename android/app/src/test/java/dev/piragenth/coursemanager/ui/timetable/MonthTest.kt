package dev.piragenth.coursemanager.ui.timetable

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.PretendServer.Companion.calendar
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.ui.App
import dev.piragenth.coursemanager.ui.OpenedApp
import dev.piragenth.coursemanager.ui.home.HOME_LIST
import dev.piragenth.coursemanager.ui.theme.AppTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The month view, against the months the server's own tests prove it sends. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h3000dp-mdpi")
class MonthTest : OpenedApp() {
    private fun openTimetable() {
        tab("Timetable")
        screen.waitUntil(WAIT) { shows(TIMETABLE_LIST) && !shows(HOME_LIST) }
    }

    private fun openMonth(now: String? = null, change: (String) -> String = { it }) {
        openHome(now, change)
        openTimetable()
        tap("Month")
        waitForDays()
    }

    private fun cells() = screen.onAllNodes(hasClickAction() and hasAnyAncestor(hasTestTag(MONTH))).fetchSemanticsNodes()

    private fun waitForDays() = screen.waitUntil("42 days", WAIT) { cells().size == 42 }

    private fun says(day: String) = cells().map { it.config[SemanticsProperties.ContentDescription].single() }.single { Regex("^$day[,:]|^$day$").containsMatchIn(it) }

    private fun arrow(name: String) = screen.onNodeWithContentDescription(name).performClick()

    @Test
    fun `each day is one sentence, in the website's words`() {
        openMonth()
        assertEquals("Thu 19 Nov, Example Holiday, Holiday, today: 6 classes, 1 cancelled; 1 Deadline: EX2020 Group report", says("Thu 19 Nov"))
        assertEquals("Sat 21 Nov: no classes", says("Sat 21 Nov"))
        assertEquals("Wed 18 Nov: no classes; 1 Deadline: EX2020 Reading summary, overdue", says("Wed 18 Nov"))
        assertEquals("Tue 10 Nov: no classes; 1 Deadline: EX2010 Lab sheet 2, submitted", says("Tue 10 Nov"))
    }

    @Test
    fun `42 days fit 360 dp, each at least 48 dp wide and high`() {
        openMonth()
        for (cell in cells()) {
            assertTrue("${cell.size}", cell.size.width >= 48 && cell.size.height >= 48)
            assertTrue("${cell.boundsInRoot}", cell.boundsInRoot.left >= 0 && cell.boundsInRoot.right <= 360)
            assertTrue(cell.config.getOrNull(SemanticsActions.OnClick) != null)
        }
        assertEquals(listOf("Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"), weekdays())
    }

    /** The names above the days, though TalkBack doesn't read them. */
    private fun weekdays() = screen.onAllNodes(hasAnyAncestor(hasTestTag(MONTH)), useUnmergedTree = true).fetchSemanticsNodes()
        .mapNotNull { it.config.getOrNull(SemanticsProperties.Text)?.singleOrNull()?.text }.filter { it.length == 2 && it.all(Char::isLetter) }

    @Test
    fun `the week starts on the Student's own day`() {
        openHome()
        server.pages[PretendServer.SETTINGS] = server.page(200, example("settings-resumed").replace("\"weekStart\": \"monday\"", "\"weekStart\": \"sunday\""))
        screen.onNodeWithContentDescription("Refresh").performClick()
        openTimetable()
        tap("Month")
        waitForDays()
        screen.waitUntil(WAIT) { weekdays().first() == "Su" }
        assertTrue(cells().first().config[SemanticsProperties.ContentDescription].single().startsWith("Sun 1 Nov"))
    }

    @Test
    fun `the arrows move by month, and This month comes back`() {
        openMonth()
        assertFalse(there("This month"))
        arrow("Next month")
        waitFor("December 2026")
        waitForDays()
        assertEquals("Mon 14 Dec, Study week, Break Week: no classes", says("Mon 14 Dec"))
        tap("This month")
        waitFor("November 2026")
        arrow("Previous month")
        waitFor("October 2026")
    }

    @Test
    fun `opening December from its first days loads the rest of it`() {
        openHome("2026-11-30T05:00:00Z")
        openTimetable()
        repeat(3) { arrow("Next day") }
        waitFor("Thu 3 Dec")
        assertEquals(0, asked(calendar("2026-12")))
        server.pages[calendar("2026-12")] = server.page(200, example("calendar-2026-12"), delayMs = 800)
        tap("Month")
        waitFor("December 2026")
        assertEquals(0, cells().size)
        assertFalse(there("no classes"))
        waitForDays()
        assertEquals(1, asked(calendar("2026-12")))
        assertTrue(says("Tue 8 Dec").startsWith("Tue 8 Dec: 1 class"))
    }

    @Test
    fun `three quick taps on Next month end on the right month`() {
        openMonth()
        repeat(3) { arrow("Next month") }
        waitFor("February 2027")
        waitForDays()
        assertTrue(says("Mon 15 Feb").endsWith("no classes"))
    }

    @Test
    fun `tapping a day opens it, and Back returns to the month`() {
        openMonth()
        screen.onNode(hasContentDescription("Fri 20 Nov", substring = true)).performClick()
        waitForScreen(TIMETABLE_LIST)
        waitFor("Lab sheet 4")
        assertEquals("Fri 20 Nov", headings()[1])
        back()
        waitForDays()
        assertTrue(there("November 2026"))
        back()
        waitForScreen(HOME_LIST)
    }

    @Test
    fun `Month is still chosen after another tab, and after Android ended the app`() {
        server.signedIn()
        server.fullAccount()
        val android = StateRestorationTester(screen)
        android.setContent { AppTheme { App(server.parts) } }
        waitFor("Overdue")
        openTimetable()
        tap("Month")
        waitForDays()
        arrow("Next month")
        waitFor("December 2026")
        tab("Deadlines")
        waitFor("Lab sheet 3")
        tab("Timetable")
        waitFor("December 2026")
        android.emulateSavedInstanceStateRestore()
        waitFor("December 2026")
        waitForDays()
    }

    @Test
    fun `an archived Course's Deadline isn't named`() {
        openMonth()
        assertFalse(says("Wed 25 Nov").contains("archived"))
    }

    @Test
    fun `offline, a saved month shows, and another one says Connect to see this month`() {
        openOffline()
        openTimetable()
        tap("Month")
        waitForDays()
        assertEquals("Thu 19 Nov, Holiday, today: 6 classes, 1 cancelled; 1 Deadline: EX2020 Group report", says("Thu 19 Nov"))
        arrow("Next month")
        waitFor("Connect to see this month.")
        assertEquals(0, cells().size)
    }

    @Test
    fun `a month that failed says so, and never that a day is free`() {
        openMonth()
        server.pages[calendar("2026-12")] = server.page(500)
        arrow("Next month")
        waitFor("This month couldn't be loaded. Try again.")
        assertEquals(0, cells().size)
    }

    @Test
    fun `unknown kinds, statuses, colours and off-days don't crash a day`() {
        openMonth {
            it.replace("\"kind\": \"holiday\"", "\"kind\": \"field_trip\"").replace("\"status\": \"cancelled\"", "\"status\": \"paused\"")
                .replace("\"colour\": \"violet\"", "\"colour\": \"gold\"").replace("\"courseColour\": \"violet\"", "\"courseColour\": \"gold\"")
        }
        assertEquals("Thu 19 Nov, Example Holiday, Field trip, today: 6 classes; 1 Deadline: EX2020 Group report", says("Thu 19 Nov"))
    }

    @Test
    fun `today is Colombo's whatever the phone's time zone`() {
        openMonth("2026-11-18T19:00:00Z") // 00:30 on the 19th in Colombo, still the 18th on this phone
        assertTrue(says("Thu 19 Nov").contains("today"))
        assertFalse(says("Wed 18 Nov").contains("today"))
    }
}
