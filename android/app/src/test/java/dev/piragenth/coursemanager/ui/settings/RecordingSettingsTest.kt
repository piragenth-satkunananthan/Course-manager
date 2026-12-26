package dev.piragenth.coursemanager.ui.settings

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.lifecycle.Lifecycle
import dev.piragenth.coursemanager.PretendServer.Companion.SETTINGS
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.openAppSettings
import dev.piragenth.coursemanager.ui.OpenedApp
import dev.piragenth.coursemanager.ui.home.HOME_LIST
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** App settings → Recording settings: the website's two choices, each saved at once (#232). */
@RunWith(RobolectricTestRunner::class)
class RecordingSettingsTest : OpenedApp() {
    private fun open(settings: String = example("settings-resumed")) {
        server.pages[SETTINGS] = server.page(200, settings)
        server.signedIn()
        show()
        waitForScreen(HOME_LIST)
        screen.openAppSettings()
        waitFor("Recording settings")
        tap("Recording settings")
    }

    private fun field(label: String) = screen.onNode(hasText(label) and hasClickAction() and !hasAnyAncestor(isPopup()))

    private fun assertShows(label: String, value: String) {
        screen.waitUntil("$label is $value", WAIT) {
            screen.onAllNodes(hasText(label) and hasText(value) and hasClickAction()).fetchSemanticsNodes().isNotEmpty()
        }
    }

    private fun choose(label: String, choice: String) {
        field(label).performScrollTo().performClick()
        screen.onNode(hasText(choice) and hasAnyAncestor(isPopup())).performClick()
    }

    private fun assertSent(json: String) {
        val request = server.request()
        assertEquals("PATCH", request.method)
        assertEquals(Json.parseToJsonElement(json), Json.parseToJsonElement(request.body!!.utf8()))
    }

    @Test
    fun `it shows what the server has, and a choice is sent at once, alone`() {
        open()
        assertShows("Smoothness", "Standard (15 frames a second)")
        assertShows("Picture quality", "Standard")
        server.answer(200, example("settings-recording"))
        choose("Smoothness", "Smooth (25 frames a second)")
        waitFor("Saved")
        assertSent(example("settings-recording-request"))
        assertShows("Smoothness", "Smooth (25 frames a second)")
        server.answer(200, example("settings-recording").replace("\"quality\": \"standard\"", "\"quality\": \"high\""))
        choose("Picture quality", "High")
        assertShows("Picture quality", "High")
        assertSent("""{"recording":{"quality":"high"}}""")
    }

    @Test
    fun `without an answer it keeps what the server had, and says so`() {
        open()
        assertShows("Picture quality", "Standard")
        server.answer(server.lostConnection())
        choose("Picture quality", "Small file")
        waitFor("No answer from the server, so your change may not be saved.")
        assertShows("Picture quality", "Standard")
        assertFalse(there("Saved"))
    }

    @Test
    fun `a value it doesn't know isn't shown as another one`() {
        open(example("settings-resumed").replace("\"fps\": 15", "\"fps\": 60"))
        assertShows("Smoothness", "Choose")
    }

    @Test
    fun `offline the choices are off, and nothing is sent`() {
        open()
        assertShows("Smoothness", "Standard (15 frames a second)")
        server.disconnect()
        screen.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        screen.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        waitFor("Couldn't reach the server.")
        field("Smoothness").assertIsNotEnabled()
        assertTrue(server.noMoreRequests())
    }
}
