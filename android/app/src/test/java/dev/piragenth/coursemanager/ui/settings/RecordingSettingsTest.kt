package dev.piragenth.coursemanager.ui.settings

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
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

/** App settings → Recording settings: the website's two choices, each saved at once (#232), and the name in Zoom (#236). */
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

    private fun typeName(name: String) = screen.onNode(hasSetTextAction()).performScrollTo().performTextReplacement(name)

    private fun assertName(name: String) = screen.waitUntil("the name is $name", WAIT) {
        screen.onAllNodes(hasSetTextAction() and hasText(name)).fetchSemanticsNodes().isNotEmpty()
    }

    @Test
    fun `the name in Zoom is sent when it is saved, and then shown as the server has it`() {
        open()
        assertName("Example Student")
        assertTrue(there("joins each class as “Example Student”"))
        screen.onNode(hasText("Save name")).performScrollTo().assertIsNotEnabled()
        typeName("Kavin")
        server.answer(200, example("settings-recorder-name"))
        screen.onNode(hasText("Save name")).performScrollTo().performClick()
        waitFor("Saved")
        assertSent(example("settings-recorder-name-request"))
        assertName("Kavin")
        assertTrue(there("joins each class as “Kavin”"))
    }

    @Test
    fun `a name the server refuses stays in the field, with its reason`() {
        open()
        assertName("Example Student")
        typeName("Waiting Room")
        server.answer(400, example("settings-recorder-name-refused"))
        screen.onNode(hasText("Save name")).performScrollTo().performClick()
        waitFor("Choose another name. Zoom shows these words on its own screens, and the recorder would mix them up")
        assertName("Waiting Room")
    }

    @Test
    fun `a choice saved meanwhile keeps what was typed, and Back asks first`() {
        open()
        assertName("Example Student")
        typeName("Kavin")
        server.answer(200, example("settings-recording"))
        choose("Smoothness", "Smooth (25 frames a second)")
        waitFor("Saved")
        assertName("Kavin")
        screen.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        waitFor("Discard your changes?")
        tap("Keep editing")
        assertName("Kavin")
        screen.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        waitFor("Discard your changes?")
        tap("Discard")
        waitFor("App settings")
    }

    @Test
    fun `after a name without an answer the old one can be saved again, and a read settles it`() {
        open()
        assertName("Example Student")
        typeName("Kavin")
        server.answer(server.lostConnection())
        screen.onNode(hasText("Save name")).performScrollTo().performClick()
        waitFor("No answer from the server, so your change may not be saved.")
        assertEquals("PATCH", server.request().method)
        typeName("Example Student")
        screen.onNode(hasText("Save name")).performScrollTo().assertIsEnabled()
        // Coming back to the screen reads what the server has.
        server.pages[SETTINGS] = server.page(200, example("settings-recorder-name"))
        screen.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        screen.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        waitFor("joins each class as “Kavin”")
        assertFalse(there("No answer from the server"))
        assertName("Example Student") // typed, and not the server's: still there to be saved
        screen.onNode(hasText("Save name")).performScrollTo().assertIsEnabled()
    }

    @Test
    fun `a read that shows the name was saved after all leaves nothing to save`() {
        open()
        assertName("Example Student")
        typeName("Kavin")
        server.answer(server.lostConnection())
        screen.onNode(hasText("Save name")).performScrollTo().performClick()
        waitFor("No answer from the server, so your change may not be saved.")
        server.pages[SETTINGS] = server.page(200, example("settings-recorder-name"))
        screen.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        screen.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        waitFor("joins each class as “Kavin”")
        screen.onNode(hasText("Save name")).performScrollTo().assertIsNotEnabled()
        screen.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        waitFor("App settings")
        assertFalse(there("Discard your changes?"))
    }

    @Test
    fun `a name saved after a lost answer leaves nothing to save`() {
        open()
        assertName("Example Student")
        typeName("Kavin")
        server.answer(server.lostConnection())
        screen.onNode(hasText("Save name")).performScrollTo().performClick()
        waitFor("No answer from the server, so your change may not be saved.")
        server.answer(200, example("settings-recorder-name"))
        screen.onNode(hasText("Save name")).performScrollTo().performClick()
        waitFor("joins each class as “Kavin”")
        screen.onNode(hasText("Save name")).performScrollTo().assertIsNotEnabled()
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
