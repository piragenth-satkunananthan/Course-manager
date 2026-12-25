package dev.piragenth.coursemanager.ui.timetable

import android.os.Bundle
import android.os.Parcel
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.test.platform.app.InstrumentationRegistry
import dev.piragenth.coursemanager.EMAIL
import dev.piragenth.coursemanager.PASSWORD
import dev.piragenth.coursemanager.PretendServer.Companion.SETTINGS
import dev.piragenth.coursemanager.SET_COOKIE
import dev.piragenth.coursemanager.example
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLog

/** A Zoom link for one class or every week, and that it stays off the phone. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h3000dp-mdpi")
class ZoomLinkTest : ChangingClasses() {
    private fun every() = screen.onNode(hasText("Every EX2020 Tutorial") and isToggleable())

    private fun openLink() {
        openTimetable()
        openClass("EX2020 Tutorial")
        assertTrue(there("Every week"))
        press("Change link")
        waitFor("Zoom link (required)")
    }

    private fun type(link: String) = field("Zoom link (required)").performTextReplacement(link)

    private fun save() = press("Save link")

    @Test
    fun `a link for one class, and for every week, is sent as typed`() {
        openLink()
        field("Zoom link (required)").assertTextContains("https://zoom.example/j/100")
        every().assertIsOn()
        every().performClick()
        type(ONE)
        server.answer(server.page(204, ""))
        save()
        waitFor("Link saved")
        server.request().isFor("PUT $LINKS", json("class-link-request"))
        openClass("EX2020 Tutorial")
        waitToTap("Change link")
        type("https://zoom.us/j/1234567891")
        server.answer(server.page(204, ""))
        save()
        waitForNo("Zoom link (required)")
        server.request().isFor("PUT $LINKS", json("class-link-every-request"))
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `an extra session has no other weeks`() {
        openTimetable()
        openClass("EX2070 Tutorial")
        server.answer(server.page(204, ""))
        press("Remove link")
        waitFor("Link removed from this class")
        val body = server.request().body!!.utf8()
        for (part in listOf("\"link\":null", "\"every\":false", "\"classSessionId\":null")) assertTrue(part, part in body)
        openClass("EX2070 Tutorial")
        waitToTap("Change link")
        waitFor("Change Zoom link")
        screen.onNodeWithText("Every EX2070 Tutorial").assertDoesNotExist()
    }

    @Test
    fun `a class without a link gets one`() {
        openTomorrow()
        assertTrue(there("No online class link"))
        press("Add link")
        waitFor("Add Zoom link")
        screen.onNode(hasText("Every EX2010 Tutorial") and isToggleable()).assertIsOff()
        type(ONE)
        server.answer(server.page(204, ""))
        save()
        waitFor("Link saved")
    }

    @Test
    fun `removing a weekly link asks from which`() {
        openTimetable()
        openClass("EX2020 Tutorial")
        press("Remove link")
        waitFor("Remove Zoom link")
        assertTrue(server.noMoreRequests())
        server.answer(server.page(204, ""))
        press("Every EX2020 Tutorial")
        waitFor("Link removed from every EX2020 Tutorial")
        server.request().isFor("PUT $LINKS", json("class-link-every-request").with("link" to null))
        openClass("EX2020 Tutorial")
        waitToTap("Remove link")
        server.answer(server.page(204, ""))
        press("This class only")
        waitFor("Link removed from this class")
        server.request().isFor("PUT $LINKS", json("class-link-request").with("link" to null))
    }

    @Test
    fun `a recorded class has no link buttons`() {
        openTimetable()
        openClass("EX2010 Lecture")
        assertTrue(there("Open Zoom"))
        for (name in listOf("Add link", "Change link", "Remove link")) assertFalse(name, there(name))
    }

    @Test
    fun `a link that isn't Zoom's has the website's message under the field`() {
        openLink()
        every().performClick()
        type("https://example.com/j/1234567890")
        server.answer(400, example("class-link-refused"))
        save()
        waitFor("Check the highlighted fields")
        assertTrue(there("Paste a Zoom meeting link, like https://zoom.us/j/1234567890"))
        server.request().isFor("PUT $LINKS", json("class-link-refused-request"))
        field("Zoom link (required)").assertTextContains("https://example.com/j/1234567890")
    }

    @Test
    fun `a class the recorder has says so, and loads again`() {
        openLink()
        server.answer(409, example("class-link-taken"))
        val before = asked(MONTH)
        save()
        waitFor("The recorder already has this class, so its link can't be changed now.")
        screen.waitUntil("it loads again", WAIT) { asked(MONTH) > before }
    }

    @Test
    fun `no link is sent for a class that moved meanwhile, and what was typed stays`() {
        openLink()
        every().performClick()
        type(ONE)
        nowIs("status" to "rescheduled", "sessionChangeId" to NEW, "sessionChangeVersion" to 1, "originalDate" to "2026-11-19", "originalStartTime" to "10:00", "startTime" to "12:00", "endTime" to "13:00", weekly = WEEKLY, on = "2026-11-19")
        save()
        waitFor("This class just changed. Check it, then save again.")
        assertTrue(server.noMoreRequests())
        waitFor("Thu 19 Nov, 12:00 to 13:00")
        field("Zoom link (required)").assertTextContains(ONE)
        server.answer(server.page(204, ""))
        save()
        waitFor("Link saved")
        assertTrue("\"startTime\":\"12:00\"" in server.request().body!!.utf8())
    }

    @Test
    fun `nor for one that was cancelled meanwhile`() {
        openLink()
        every().performClick()
        nowIs("status" to "cancelled", "sessionChangeId" to NEW, "sessionChangeVersion" to 1, weekly = WEEKLY, on = "2026-11-19")
        save()
        waitFor("This class isn't on Thu 19 Nov any more.")
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `a typed or loaded link is in no file, no log and nothing Android saves`() {
        ShadowLog.clear()
        openLink()
        type(ONE)
        server.answer(500, "oops")
        save()
        waitFor("Something went wrong. Try again.")
        val saved = Bundle()
        screen.runOnUiThread { InstrumentationRegistry.getInstrumentation().callActivityOnSaveInstanceState(screen.activity, saved) }
        val parcel = Parcel.obtain().apply { writeBundle(saved) }
        val bytes = parcel.marshall()
        parcel.recycle()
        val places = listOf(Charsets.UTF_8, Charsets.UTF_16LE).map { bytes.toString(it) } + server.savedFiles.map { it.readBytes().decodeToString() } +
            ShadowLog.getLogs().map { "${it.msg} ${it.throwable}" }
        for (secret in listOf("zoom.example", "1234567890")) assertFalse(secret, places.any { secret in it })
    }

    private fun signInAgain() {
        waitFor("You were signed out. Sign in again.")
        server.answer(200, "{}", "Set-Cookie" to SET_COOKIE)
        screen.onNodeWithText("Email (required)").performTextInput(EMAIL)
        screen.onNodeWithText("Password (required)").performTextInput(PASSWORD)
        screen.onNodeWithText("Sign in").performClick()
    }

    @Test
    fun `signed out while the form is open, it is back after signing in`() {
        openLink()
        type(ONE)
        server.answer(401, "{}")
        save()
        signInAgain()
        waitFor("Zoom link (required)")
        field("Zoom link (required)").assertTextContains(ONE)
    }

    @Test
    fun `another account doesn't see it`() {
        openLink()
        type(ONE)
        server.answer(401, "{}")
        save()
        server.pages[SETTINGS] = server.page(200, example("settings").replace(EMAIL, "another@example.com"))
        signInAgain()
        waitFor("Overdue (2)")
        assertFalse(there("Zoom link (required)"))
    }

    private companion object {
        const val ONE = "https://zoom.us/j/1234567890"
        const val WEEKLY = "00000000-0000-4000-8000-000000000203"
        const val MONTH = "/api/v1/calendar?month=2026-11"
    }
}
