package dev.piragenth.coursemanager.ui.settings

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.lifecycle.Lifecycle
import dev.piragenth.coursemanager.PretendServer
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

/** App settings → Reminder settings: the website's five fields. */
@RunWith(RobolectricTestRunner::class)
class ReminderTimesTest : OpenedApp() {
    private fun open(settings: String = example("settings-resumed")) {
        server.pages[SETTINGS] = server.page(200, settings)
        server.signedIn()
        show()
        waitForScreen(HOME_LIST)
        screen.openAppSettings()
        waitFor("Reminder settings")
        tap("Reminder settings")
        waitFor("Quiet hours end")
    }

    private fun field(label: String) = screen.onNode(hasText(label) and hasClickAction() and !hasAnyAncestor(isPopup()))

    private fun assertShows(label: String, value: String) {
        screen.waitUntil("$label is $value", WAIT) {
            screen.onAllNodes(hasText(label) and hasText(value) and hasClickAction()).fetchSemanticsNodes().isNotEmpty()
        }
    }

    private fun choices(label: String): List<String> {
        field(label).performScrollTo().performClick()
        val nodes = screen.onAllNodes(hasClickAction() and hasAnyAncestor(isPopup())).fetchSemanticsNodes()
        return nodes.map { it.config[androidx.compose.ui.semantics.SemanticsProperties.Text].joinToString { t -> t.text } }
    }

    private fun choose(label: String, choice: String) {
        field(label).performScrollTo().performClick()
        screen.onNode(hasText(choice) and hasAnyAncestor(isPopup())).performScrollTo().performClick()
        assertShows(label, choice)
    }

    private val button get() = screen.onNode(hasText("Save reminder settings") and hasClickAction())

    private fun save() = button.performScrollTo().performClick()

    private fun assertSent(json: String) {
        val request = server.request()
        assertEquals("PATCH", request.method)
        assertEquals(Json.parseToJsonElement(json), Json.parseToJsonElement(request.body!!.utf8()))
    }

    private fun changed(vararg changes: Pair<String, String>) = changes.fold(example("settings-resumed")) { text, (from, to) ->
        check(from in text) { from }
        text.replace(from, to)
    }

    @Test
    fun `it opens from App settings, shows what the server has, and says what it holds for`() {
        open()
        assertShows("Daily Digest", "At 07:00")
        assertShows("Final Reminder", "4 hours before")
        for (label in listOf("Second reminder", "Quiet hours start", "Quiet hours end")) assertShows(label, "Off")
        assertTrue(there("These settings hold for both the emails and your phone reminders. The Daily Digest comes only by email."))
        button.assertIsNotEnabled()
    }

    @Test
    fun `saving sends what was chosen, over midnight too, and shows the server's answer`() {
        open()
        choose("Daily Digest", "At 06:30")
        choose("Final Reminder", "8 hours before")
        choose("Second reminder", "2 days before")
        choose("Quiet hours start", "22:30")
        choose("Quiet hours end", "06:00")
        server.answer(200, example("settings-reminders").replace("\"reminderHours\": 8", "\"reminderHours\": 2")) // changed on the website at that moment
        save()
        waitFor("Saved")
        assertSent(example("settings-reminders-request"))
        assertShows("Final Reminder", "2 hours before")
        button.assertIsNotEnabled()
    }

    @Test
    fun `one change sends only that one`() {
        open()
        choose("Final Reminder", "1 day before")
        server.answer(200, changed("\"reminderHours\": 4" to "\"reminderHours\": 24"))
        save()
        waitFor("Saved")
        assertSent("""{"notify":{"reminderHours":24}}""")
    }

    @Test
    fun `the digest, the second reminder and quiet hours can be turned off`() {
        open(example("settings-reminders"))
        for (label in listOf("Daily Digest", "Second reminder", "Quiet hours start", "Quiet hours end")) choose(label, "Off")
        server.answer(200, changed("\"digestOn\": true" to "\"digestOn\": false"))
        save()
        waitFor("Saved")
        assertSent("""{"notify":{"digestOn":false,"secondReminderHours":null,"quietStart":null,"quietEnd":null}}""")
        assertShows("Daily Digest", "Off")
    }

    @Test
    fun `the lists have the website's choices`() {
        open()
        val digest = choices("Daily Digest")
        assertEquals(listOf("Off", "At 05:00", "At 05:30"), digest.take(3))
        assertEquals("At 11:00", digest.last())
        assertEquals(14, digest.size)
        back()
        assertEquals(listOf("1 hour before", "2 hours before", "4 hours before", "8 hours before", "1 day before"), choices("Final Reminder"))
        back()
        assertEquals(listOf("Off", "1 day before", "2 days before", "1 week before"), choices("Second reminder"))
        back()
        val quiet = choices("Quiet hours end")
        assertEquals(listOf("Off", "00:00", "00:30"), quiet.take(3))
        assertEquals("23:30", quiet.last())
        assertEquals(49, quiet.size)
    }

    @Test
    fun `times follow the 12-hour setting, and are sent in 24-hour form`() {
        open(changed("\"timeFormat\": \"24h\"" to "\"timeFormat\": \"12h\""))
        choose("Daily Digest", "At 6:30 am")
        server.answer(200, example("settings-reminders"))
        save()
        waitFor("Saved")
        assertSent("""{"notify":{"digestOn":true,"digestTime":"06:30"}}""")
    }

    @Test
    fun `a clash with quiet hours is under its field, and the choices stay`() {
        open()
        choose("Quiet hours start", "06:00")
        choose("Quiet hours end", "08:00")
        server.answer(400, example("settings-reminders-refused"))
        save()
        waitFor("The digest can't be sent during quiet hours")
        assertShows("Quiet hours start", "06:00")
        assertShows("Quiet hours end", "08:00")
        button.assertIsEnabled()
        assertFalse(there("Saved"))
    }

    @Test
    fun `a message for no field on the page is still shown`() {
        open()
        choose("Final Reminder", "1 hour before")
        server.answer(400, """{"error":{"code":"VALIDATION","message":"Check the highlighted fields","requestId":"1","fieldErrors":{"notify":"Choose one of the listed times"}}}""")
        save()
        waitFor("Choose one of the listed times")
    }

    @Test
    fun `what changed on the website meanwhile is shown on coming back, and a choice not saved stays`() {
        open()
        choose("Final Reminder", "8 hours before")
        server.pages[SETTINGS] = server.page(200, changed("\"digestTime\": \"07:00\"" to "\"digestTime\": \"08:00\"", "\"reminderHours\": 4" to "\"reminderHours\": 1"))
        screen.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        screen.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        assertShows("Daily Digest", "At 08:00")
        assertShows("Final Reminder", "8 hours before")
    }

    @Test
    fun `an answer from before the save doesn't bring the old values back`() {
        open()
        choose("Final Reminder", "8 hours before")
        server.pages[SETTINGS] = server.page(200, example("settings-resumed"), delayMs = 1_000)
        val before = asked(SETTINGS)
        screen.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        screen.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        screen.waitUntil("asked again", WAIT) { asked(SETTINGS) > before }
        server.answer(200, example("settings-reminders"))
        save()
        waitFor("Saved")
        Thread.sleep(1_200) // the old answer would have come by now
        screen.waitForIdle()
        assertShows("Final Reminder", "8 hours before")
        assertShows("Quiet hours start", "22:30")
    }

    @Test
    fun `after no answer it says so, and even the old value chosen again is sent`() {
        open()
        choose("Final Reminder", "8 hours before")
        server.answer(server.lostConnection())
        save()
        waitFor("No answer from the server, so your changes may not be saved.")
        assertSent("""{"notify":{"reminderHours":8}}""")
        choose("Final Reminder", "4 hours before")
        server.answer(200, example("settings-resumed"))
        save()
        waitFor("Saved")
        assertSent("""{"notify":{"reminderHours":4}}""")
        assertFalse(there("No answer from the server"))
    }

    @Test
    fun `a value it doesn't know is shown in words and not sent`() {
        open(changed("\"secondReminderHours\": null" to "\"secondReminderHours\": 72", "\"quietStart\": null" to "\"quietStart\": \"22:15\"", "\"quietEnd\": null" to "\"quietEnd\": \"06:00\""))
        assertShows("Second reminder", "3 days before")
        assertShows("Quiet hours start", "22:15")
        choose("Final Reminder", "2 hours before")
        server.answer(200, example("settings-resumed"))
        save()
        waitFor("Saved")
        assertSent("""{"notify":{"reminderHours":2}}""")
    }

    @Test
    fun `when it can't be read, it says so and can try again, and Home still works`() {
        server.pages[SETTINGS] = server.page(200, """{"defaults":{"timeFormat":"24h","weekStart":"monday"}}""") // enough for Home
        server.signedIn()
        show()
        waitForScreen(HOME_LIST)
        screen.openAppSettings()
        waitFor("Reminder settings")
        tap("Reminder settings")
        waitFor("Something went wrong. Try again.")
        assertFalse(there("Final Reminder"))
        server.pages[SETTINGS] = server.page(200, example("settings-resumed"))
        tap("Try again")
        assertShows("Final Reminder", "4 hours before")
    }

    @Test
    fun `offline the fields are off, and nothing is sent`() {
        open()
        choose("Final Reminder", "8 hours before")
        server.disconnect()
        screen.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        screen.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        waitFor("Couldn't reach the server.")
        field("Daily Digest").assertIsNotEnabled()
        button.assertIsNotEnabled()
        assertShows("Final Reminder", "8 hours before")
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `Back asks only when something isn't saved`() {
        open()
        back()
        waitFor("Phone reminders")
        tap("Reminder settings")
        waitFor("Quiet hours end")
        choose("Final Reminder", "8 hours before")
        back()
        waitFor("Discard your changes?")
        tap("Keep editing")
        assertShows("Final Reminder", "8 hours before")
        screen.onNodeWithContentDescription("Back").performClick()
        waitFor("Discard your changes?")
        screen.onNode(hasText("Discard") and hasClickAction() and hasAnyAncestor(isDialog())).performClick()
        waitFor("Phone reminders")
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `while saving, Back waits`() {
        open()
        choose("Final Reminder", "8 hours before")
        server.answer(server.page(200, example("settings-reminders"), delayMs = 1_000))
        save()
        waitFor("Saving…")
        back()
        assertFalse(there("Discard your changes?"))
        waitFor("Saved")
        assertShows("Final Reminder", "8 hours before")
    }

    @Test
    fun `signed out while saving shows Sign in, and nothing of it is saved on the phone`() {
        open(example("settings-reminders"))
        for (file in server.savedFiles) for (word in listOf("quietStart", "digestTime", "22:30")) assertFalse("${file.name}: $word", word in file.readText())
        choose("Final Reminder", "1 hour before")
        server.answer(401, """{"error":{"code":"UNAUTHENTICATED","message":"Sign in","requestId":"1"}}""")
        save()
        waitFor("Password")
    }
}
