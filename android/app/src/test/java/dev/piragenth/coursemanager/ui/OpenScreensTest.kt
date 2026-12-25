package dev.piragenth.coursemanager.ui

import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import dev.piragenth.coursemanager.PretendServer.Companion.ATTENDANCE
import dev.piragenth.coursemanager.PretendServer.Companion.DASHBOARD
import dev.piragenth.coursemanager.PretendServer.Companion.PRACTICAL
import dev.piragenth.coursemanager.PretendServer.Companion.classes
import dev.piragenth.coursemanager.PretendServer.Companion.notes
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.openFromMore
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

/** What Attendance and a Course need besides the rest: asked for with everything else, and only while they are open. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h3000dp-mdpi")
class OpenScreensTest : OpenedApp() {
    private fun refresh() {
        screen.waitForIdle()
        val before = asked(DASHBOARD)
        screen.onNodeWithContentDescription("Refresh").performClick()
        // All of them, not only the first: the button is off until the last reply is here.
        screen.waitUntil(WAIT) { asked(DASHBOARD) > before && screen.onAllNodes(hasContentDescription("Refresh") and isEnabled()).fetchSemanticsNodes().isNotEmpty() }
    }

    private fun goBack(to: String) {
        screen.onNodeWithContentDescription("Back").performClick()
        screen.waitUntil(WAIT) { shows(to) && !shows(COURSE) && !shows(ATTENDANCE_LIST) }
    }

    @Test
    fun `Attendance and a Course are asked for only while they are open`() {
        openHome()
        refresh()
        assertEquals(listOf(0, 0, 0), listOf(ATTENDANCE, classes(PRACTICAL), notes(PRACTICAL)).map(::asked))
        screen.openFromMore("Attendance")
        waitForScreen(ATTENDANCE_LIST)
        assertEquals(1, asked(ATTENDANCE))
        goBack(HOME_LIST)
        screen.openFromMore("Courses")
        waitForScreen(COURSES_LIST)
        tap("EX2011 Example Course 1 Practical")
        waitFor("Week 5: Trees")
        refresh()
        assertEquals(listOf(1, 2, 2), listOf(ATTENDANCE, classes(PRACTICAL), notes(PRACTICAL)).map(::asked))
        goBack(COURSES_LIST)
        refresh()
        assertEquals(listOf(1, 2, 2), listOf(ATTENDANCE, classes(PRACTICAL), notes(PRACTICAL)).map(::asked))
    }

    @Test
    fun `opening one while a load is on its way still brings it`() {
        openHome()
        server.pages[DASHBOARD] = server.page(200, example("dashboard"), delayMs = 1000)
        screen.onNodeWithContentDescription("Refresh").performClick()
        screen.openFromMore("Attendance")
        waitFor("This assumes you attend every class left.")
        assertEquals(1, asked(ATTENDANCE))
    }

    @Test
    fun `a Course deleted on the website says so, and everything else still loads`() {
        openHome()
        screen.openFromMore("Courses")
        waitForScreen(COURSES_LIST)
        server.pages["/api/v1/courses"] = server.page(200, "[]")
        for (path in listOf(classes(PRACTICAL), notes(PRACTICAL))) server.pages[path] = server.page(404, """{"error":{"code":"NOT_FOUND","message":"Not found","requestId":"x"}}""")
        tap("EX2011 Example Course 1 Practical")
        waitFor("That Course isn't there any more.")
        assertFalse(there("Couldn't refresh"))
    }

    @Test
    fun `a failed Attendance doesn't leave Home saying it couldn't refresh`() {
        openHome()
        server.pages[ATTENDANCE] = server.page(500)
        screen.openFromMore("Attendance")
        waitFor("Your Attendance couldn't be loaded. Try again.")
        waitFor("Couldn't refresh. Last updated")
        screen.onNodeWithContentDescription("Back").performClick()
        screen.waitUntil(WAIT) { shows(HOME_LIST) && !there("Couldn't refresh") }
    }

    @Test
    fun `going from a Course to its Practical Course and back shows the right one each time`() {
        server.pages[notes(THEORY)] = server.page(200, example("course-notes").replace("Week 5: Trees", "Week 1: Lists"))
        openHome()
        screen.openFromMore("Courses")
        waitForScreen(COURSES_LIST)
        tap("EX2010 Example Course 1")
        waitFor("Week 1: Lists")
        tap("Practical Course: EX2011")
        waitFor("Week 5: Trees")
        assertFalse(there("Week 1: Lists"))
        tap("Practical of EX2010")
        waitFor("Week 1: Lists")
        for (title in listOf("Week 5: Trees", "Week 1: Lists")) {
            screen.onNodeWithContentDescription("Back").performClick()
            waitFor(title)
        }
        screen.onNodeWithContentDescription("Back").performClick()
        waitForScreen(COURSES_LIST)
    }

    private companion object {
        const val THEORY = "00000000-0000-4000-8000-000000000101"
    }
}
