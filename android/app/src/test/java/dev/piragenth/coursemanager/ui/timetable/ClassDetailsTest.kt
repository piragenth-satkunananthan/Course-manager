package dev.piragenth.coursemanager.ui.timetable

import android.content.Intent
import android.os.Bundle
import android.os.Parcel
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.platform.app.InstrumentationRegistry
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.PretendServer.Companion.calendar
import dev.piragenth.coursemanager.api.ApiJson
import dev.piragenth.coursemanager.api.CalendarMonth
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.ui.App
import dev.piragenth.coursemanager.ui.theme.AppTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLog
import org.robolectric.shadows.ShadowToast

/** A class's details: its Zoom link, its Recording and where they lead. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h6000dp-mdpi")
class ClassDetailsTest {
    @get:Rule(order = 0)
    val server = PretendServer()

    @get:Rule(order = 1)
    val screen = createAndroidComposeRule<ComponentActivity>()

    private fun there(text: String) = screen.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    private fun waitFor(text: String) = screen.waitUntil("\"$text\" shows", WAIT) { there(text) }

    private fun openDetails(of: String, change: (String) -> String = { it }) {
        server.signedIn()
        server.fullAccount(change)
        screen.setContent { AppTheme { App(server.parts) } }
        waitFor(of)
        screen.onNode(hasText(of) and hasClickAction()).performClick()
        waitFor("Edit on the website")
    }

    private fun opened() = shadowOf(screen.activity).nextStartedActivity?.let { it.action to it.dataString }

    @Test
    fun `Open Zoom starts Android's own view with exactly the server's link, and says where it came from`() {
        openDetails("EX2020 Tutorial")
        for (text in listOf("Thu 19 Nov, 10:00 to 11:00", "Session Group", "Online class", "From Example course group · Example Sender · Thu 19 Nov, 07:30")) {
            screen.onNode(hasText(text) and hasAnyAncestor(isDialog())).assertExists()
        }
        assertFalse("the address shows", there("zoom.example"))
        screen.onNodeWithText("Open Zoom").performClick()
        assertEquals(Intent.ACTION_VIEW to "https://zoom.example/j/100", opened())
    }

    @Test
    fun `Open the Recording does the same`() {
        openDetails("EX2010 Lecture")
        screen.onNodeWithText("Open the Recording").performClick()
        assertEquals(Intent.ACTION_VIEW to "https://drive.example/recording", opened())
        assertFalse(there("ot recorded"))
    }

    @Test
    fun `with no app to open it, it says so`() {
        openDetails("EX2020 Tutorial")
        shadowOf(RuntimeEnvironment.getApplication()).checkActivities(true)
        screen.onNodeWithText("Open Zoom").performClick()
        screen.waitForIdle()
        assertEquals("No app on this phone can open this link", ShadowToast.getTextOfLatestToast())
    }

    @Test
    fun `a link that isn't https is never opened`() {
        openDetails("EX2020 Tutorial") { it.replace("https://zoom.example/j/100", "intent://zoom.example/j/100") }
        screen.onNodeWithText("Open Zoom").performClick()
        screen.waitForIdle()
        assertNull(opened())
        assertEquals("No app on this phone can open this link", ShadowToast.getTextOfLatestToast())
    }

    @Test
    fun `a cancelled class offers no Zoom`() {
        openDetails("EX2020 Tutorial") { it.replace("\"status\": \"normal\"", "\"status\": \"cancelled\"") }
        waitFor("Cancelled")
        assertFalse(there("Open Zoom"))
        screen.onNodeWithText("Online class").assertDoesNotExist()
    }

    @Test
    fun `why a class wasn't recorded`() {
        openDetails("EX2060 Lab")
        screen.onNodeWithText("Not recorded: overlapped").assertExists()
        screen.onNodeWithText("Open the Recording").assertDoesNotExist()
    }

    @Test
    fun `why a class was only recorded in part`() {
        openDetails("EX2060 Lab") {
            it.replace("\"recordingLink\": null,\n          \"recordingError\": \"not recorded: overlapped\"", "\"recordingLink\": \"https://drive.example/part\", \"recordingError\": \"the host ended it early\"")
                .replace("\"recordingLink\": null,\n      \"recordingError\": \"not recorded: overlapped\"", "\"recordingLink\": \"https://drive.example/part\", \"recordingError\": \"the host ended it early\"")
        }
        screen.onNodeWithText("Not all recorded: the host ended it early").assertExists()
        screen.onNodeWithText("Open the Recording").assertExists()
    }

    @Test
    fun `Edit on the website opens that day`() {
        openDetails("EX2050 Lecture")
        screen.onNodeWithText("Edit on the website").performClick()
        assertEquals(Intent.ACTION_VIEW to "https://course-manager.piragenth.dev/timetable?view=day&date=2026-11-19", opened())
    }

    @Test
    fun `the Zoom link is nowhere it shouldn't be`() {
        ShadowLog.clear()
        openDetails("EX2020 Tutorial")
        // Not in a log, after a reply it can't read either.
        server.pages[calendar("2026-11")] = server.page(200, example("calendar-2026-11").replace("\"days\"", "\"weeks\""))
        screen.onNodeWithContentDescription("Refresh").performClick()
        waitFor("Couldn't refresh.")
        assertFalse(ShadowLog.getLogs().any { "zoom.example" in "${it.msg} ${it.throwable}" })

        // Nor in what Android saves of an open screen.
        val saved = Bundle()
        screen.runOnUiThread { InstrumentationRegistry.getInstrumentation().callActivityOnSaveInstanceState(screen.activity, saved) }
        val parcel = Parcel.obtain().apply { writeBundle(saved) }
        val bytes = parcel.marshall()
        parcel.recycle()
        val texts = listOf(Charsets.UTF_8, Charsets.UTF_16LE).map { bytes.toString(it) }
        assertTrue("the details aren't in it", texts.any { "00000000-0000-4000-8000-000000000203|2026-11-19" in it })
        for (text in texts) for (secret in listOf("zoom.example", "drive.example", "Hi all")) assertFalse(secret, secret in text)
        val month = ApiJson.decodeFromString<CalendarMonth>(example("calendar-2026-11"))
        assertFalse("zoom.example" in month.toString())
    }

    private companion object {
        const val WAIT = 10_000L
    }
}
