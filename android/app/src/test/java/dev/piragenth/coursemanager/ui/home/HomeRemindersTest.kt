package dev.piragenth.coursemanager.ui.home

import android.Manifest
import android.app.NotificationManager
import android.content.pm.PackageManager
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.lifecycle.Lifecycle
import dev.piragenth.coursemanager.AppParts
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.reminders.PhoneReminders
import dev.piragenth.coursemanager.reminders.ReminderState
import dev.piragenth.coursemanager.session.Sessions.Companion.REMINDERS_OFF
import dev.piragenth.coursemanager.ui.App
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.theme.AppTheme
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.seconds
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** Home says when this phone gets no reminders. What Android answers is played here. */
@RunWith(RobolectricTestRunner::class)
class HomeRemindersTest {
    @get:Rule(order = 0)
    val server = PretendServer()

    @get:Rule(order = 1)
    val screen = createAndroidComposeRule<ComponentActivity>()
    private val phone get() = server.phone

    private fun there(text: String) = screen.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun waitUntil(what: String, done: () -> Boolean) = screen.waitUntil(what, 10_000) {
        screen.waitForIdle()
        done()
    }

    private fun waitFor(text: String) {
        waitUntil("\"$text\" shows") { there(text) }
        screen.onNodeWithText(text).assertIsDisplayed()
    }

    private fun waitUntilGone(text: String) = waitUntil("\"$text\" is gone") { !there(text) }

    private fun open(parts: AppParts = server.parts) = screen.setContent { AppTheme { App(parts) } }

    private fun switchedOff() {
        server.signedIn()
        server.parts.sessions.changePhone { it + (REMINDERS_OFF to "yes") }
    }

    private fun nothingSaid() {
        screen.waitForIdle()
        for (text in listOf(OFF, BLOCKED, UNREACHABLE)) screen.onNodeWithText(text).assertDoesNotExist()
    }

    @Test
    fun `Home says reminders are off, and Turn on turns them on`() {
        switchedOff()
        open()
        waitFor(OFF)
        screen.onNodeWithText("Turn on").performClick()
        waitUntilGone(OFF)
        waitUntil("registered") { phone.registered > 0 }
        nothingSaid()
        assertNull(shadowOf(screen.activity).lastRequestedPermission)
    }

    @Test
    fun `Home says it too after a new sign-in, when nothing is asked`() {
        switchedOff()
        server.parts.sessions.changePhone { it - PhoneReminders.ASKED }
        open()
        waitFor(OFF)
        screen.onNodeWithText("Get reminders on this phone?").assertDoesNotExist()
        screen.onNodeWithText("Turn on").performClick()
        waitUntilGone(OFF)
        nothingSaid()
    }

    @Test
    fun `Turn on asks Android when it has to`() {
        switchedOff()
        phone.allowed = false
        open()
        waitFor(OFF)
        screen.onNodeWithText("Turn on").performClick()
        waitUntil("Android asks") { shadowOf(screen.activity).lastRequestedPermission != null }
        val asked = shadowOf(screen.activity).lastRequestedPermission
        assertEquals(listOf(Manifest.permission.POST_NOTIFICATIONS), asked.requestedPermissions.toList())
        waitFor(BLOCKED)
        phone.allowed = true
        @Suppress("DEPRECATION")
        screen.runOnUiThread {
            screen.activity.onRequestPermissionsResult(asked.requestCode, asked.requestedPermissions, intArrayOf(PackageManager.PERMISSION_GRANTED))
        }
        waitUntilGone(BLOCKED)
        nothingSaid()
    }

    @Test
    fun `Home says Android blocks them, opens the phone's setting, and the warning goes once they are allowed`() {
        server.signedIn()
        phone.allowed = false
        open()
        waitFor(BLOCKED)
        shadowOf(screen.activity.getSystemService(NotificationManager::class.java)).setNotificationsEnabled(false)
        screen.onNodeWithText("Open the phone's settings").performClick()
        assertEquals(Settings.ACTION_APP_NOTIFICATION_SETTINGS, shadowOf(screen.activity).nextStartedActivity.action)

        phone.allowed = true
        screen.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        screen.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        waitUntilGone(BLOCKED)
        nothingSaid()
    }

    @Test
    fun `Home says the server has no address, and Set up again repairs it`() {
        server.signedIn()
        server.fullAccount()
        server.patience = 2.seconds
        val parts = server.newParts()
        parts.sessions.load()
        open(parts)
        waitUntil("Home shows") { there("WhatsApp disconnected since 09:45. New announcements aren't being read.") }
        nothingSaid()
        waitFor(UNREACHABLE) // in sight, though it comes when the list is there already
        phone.address = "an-address"
        server.answer(204, "")
        screen.onNodeWithText("Set up again").performClick()
        assertEquals("PUT /api/v1/phone", server.request().let { "${it.method} ${it.target}" })
        waitUntilGone(UNREACHABLE)
    }

    @Test
    fun `nothing is said before the question is answered, or when all is well`() {
        server.signedIn()
        server.patience = 1.milliseconds
        val parts = server.newParts()
        parts.sessions.load()
        parts.sessions.changePhone { it - PhoneReminders.ASKED }
        phone.allowed = false
        open(parts)
        waitUntil("the question shows") { there("Get reminders on this phone?") && there("No classes today.") }
        nothingSaid()

        phone.allowed = true
        phone.address = "an-address"
        server.answer(204, "")
        screen.onNodeWithText("Continue").performClick()
        waitUntil("set up") {
            parts.reminders.state.value == ReminderState(on = true, allowed = true, asked = true) &&
                parts.sessions.phone()?.containsKey(PhoneReminders.GIVEN) == true
        }
        nothingSaid()
    }

    @Test
    fun `the warning shows on the saved copy too`() {
        switchedOff()
        val model = StudentViewModel(server.parts)
        screen.runOnUiThread { model.load() }
        waitUntil("a copy is saved") { server.copyFile.exists() && !model.loading }
        server.disconnect()
        open(server.newParts().apply { sessions.load() })
        waitFor("Offline. Last updated 10:30. Changes are off until you're connected.")
        waitFor(OFF)
    }

    private companion object {
        const val OFF = "Phone reminders are off. Reminders come only by email."
        const val BLOCKED = "Android blocks this app's notifications. Allow them in the phone's settings."
        const val UNREACHABLE = "This phone isn't getting reminders. They still come by email."
    }
}
