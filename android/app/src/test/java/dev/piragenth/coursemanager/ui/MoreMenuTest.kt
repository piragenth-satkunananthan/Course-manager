package dev.piragenth.coursemanager.ui

import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.lifecycle.ViewModelProvider
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.openFromMore
import dev.piragenth.coursemanager.reminders.ReminderTap
import dev.piragenth.coursemanager.reminders.Taps
import dev.piragenth.coursemanager.ui.attendance.ATTENDANCE_LIST
import dev.piragenth.coursemanager.ui.courses.COURSE
import dev.piragenth.coursemanager.ui.courses.COURSES_LIST
import dev.piragenth.coursemanager.ui.home.HOME_LIST
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The screens behind the menu in the top bar, and the ways back. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h3000dp-mdpi")
class MoreMenuTest : OpenedApp() {
    @Test
    fun `More has the other screens in words, on every tab`() {
        openHome()
        for (name in listOf("Home", "Timetable", "Deadlines", "Activity")) {
            if (name != "Home") tab(name)
            screen.waitUntil(WAIT) { headings().first() == name }
            screen.onNodeWithContentDescription("More").performClick()
            for (item in listOf("Ask", "Search", "Courses", "Attendance", "App settings")) screen.onNode(hasText(item) and hasAnyAncestor(isPopup())).assertExists()
            back()
        }
    }

    @Test
    fun `Back from each of them returns to the tab it was opened from`() {
        openHome()
        tab("Deadlines")
        screen.waitUntil(WAIT) { headings().first() == "Deadlines" }
        for (name in listOf("Ask", "Search", "Courses", "Attendance", "App settings")) {
            screen.openFromMore(name)
            screen.waitUntil(WAIT) { headings().first() == name }
            screen.onNodeWithContentDescription("Back").performClick()
            screen.waitUntil(WAIT) { headings().first() == "Deadlines" }
        }
    }

    @Test
    fun `two quick taps on Back don't close the app`() {
        openHome()
        for ((name, list) in listOf("Courses" to COURSES_LIST, "Attendance" to ATTENDANCE_LIST)) {
            screen.openFromMore(name)
            waitForScreen(list)
            screen.mainClock.autoAdvance = false
            repeat(2) { screen.onNodeWithContentDescription("Back").performClick() }
            screen.mainClock.autoAdvance = true
            screen.waitUntil(WAIT) { shows(HOME_LIST) && !shows(list) }
            assertFalse(screen.activity.isFinishing)
        }
    }

    @Test
    fun `a tapped reminder opens its item from a Course's page too`() {
        openHome()
        screen.openFromMore("Courses")
        waitForScreen(COURSES_LIST)
        tap("EX2011 Example Course 1 Practical")
        waitForScreen(COURSE)
        screen.waitUntil("the Course is asked for", WAIT) { asked(PretendServer.classes(PretendServer.PRACTICAL)) == 1 }
        screen.runOnUiThread { ViewModelProvider(screen.activity)[Taps::class.java].add(ReminderTap(Deadline.EXAM, EXAM, submit = false)) }
        waitFor("Weeks 1 to 6")
        assertEquals(1, asked(PretendServer.classes(PretendServer.PRACTICAL)))
    }

    private companion object {
        const val EXAM = "00000000-0000-4000-8000-000000000311"
    }
}
