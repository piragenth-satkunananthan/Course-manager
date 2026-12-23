package dev.piragenth.coursemanager.ui

import android.Manifest
import android.app.NotificationManager
import android.content.Intent
import android.content.pm.PackageManager
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.lifecycle.Lifecycle
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.reminders.PhoneReminders
import dev.piragenth.coursemanager.reminders.ReminderState
import dev.piragenth.coursemanager.session.SessionState
import dev.piragenth.coursemanager.ui.theme.AppTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** Asking for reminders, and their switch. What Android answers is played here. */
@RunWith(RobolectricTestRunner::class)
class ReminderSettingsTest {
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

    private fun waitFor(text: String) = waitUntil("\"$text\" shows") { there(text) }

    private fun waitForState(on: Boolean, allowed: Boolean) =
        waitUntil("on $on, allowed $allowed") { server.parts.reminders.state.value == ReminderState(on, allowed, asked = true) }

    /** Signed in a moment ago: nothing has been answered. */
    private fun openNew() {
        server.signedIn()
        server.parts.sessions.changePhone { it - PhoneReminders.ASKED }
        screen.setContent { AppTheme { App(server.parts) } }
    }

    private fun openAppSettings() {
        server.signedIn()
        screen.setContent { AppTheme { App(server.parts) } }
        screen.onNodeWithContentDescription("App settings").performClick()
        waitFor("Phone reminders")
    }

    private fun answerAndroid(allow: Boolean) {
        val asked = checkNotNull(shadowOf(screen.activity).lastRequestedPermission) { "Android wasn't asked" }
        assertEquals(listOf(Manifest.permission.POST_NOTIFICATIONS), asked.requestedPermissions.toList())
        phone.allowed = allow
        val answer = if (allow) PackageManager.PERMISSION_GRANTED else PackageManager.PERMISSION_DENIED
        @Suppress("DEPRECATION")
        screen.runOnUiThread { screen.activity.onRequestPermissionsResult(asked.requestCode, asked.requestedPermissions, intArrayOf(answer)) }
    }

    @Test
    fun `explains before Android asks, once`() {
        phone.allowed = false
        phone.address = "an-address"
        openNew()
        waitFor("Get reminders on this phone?")
        assertNull(shadowOf(screen.activity).lastRequestedPermission)
        screen.onNodeWithText("Continue").performClick()
        waitUntil("Android asks") { shadowOf(screen.activity).lastRequestedPermission != null }
        assertTrue(server.noMoreRequests())
        server.answer(204, "")
        answerAndroid(allow = true)
        assertEquals("PUT /api/v1/phone", server.request().let { "${it.method} ${it.target}" })
        waitForState(on = true, allowed = true)

        // Leaving the app and coming back gives the address again, and asks nothing.
        server.answer(204, "")
        screen.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        screen.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        assertEquals("PUT /api/v1/phone", server.request().let { "${it.method} ${it.target}" })
        screen.onNodeWithText("Get reminders on this phone?").assertDoesNotExist()
    }

    @Test
    fun `not now asks Android nothing, and doesn't come back`() {
        phone.allowed = false
        openNew()
        waitFor("Get reminders on this phone?")
        screen.onNodeWithText("Not now").performClick()
        waitForState(on = true, allowed = false)
        screen.waitForIdle()
        screen.onNodeWithText("Get reminders on this phone?").assertDoesNotExist()
        assertNull(shadowOf(screen.activity).lastRequestedPermission)
        screen.onNodeWithContentDescription("App settings").performClick()
        waitFor("Phone reminders")
        screen.onNode(isToggleable()).assertIsOff()
        screen.onNodeWithText("Open the phone's settings").assertDoesNotExist()
    }

    @Test
    fun `where Android already allows them, nothing is registered before Continue`() {
        openNew()
        waitFor("Get reminders on this phone?")
        assertEquals(0, phone.registered)
        screen.onNodeWithText("Continue").performClick()
        waitUntil("registered") { phone.registered > 0 }
        assertNull(shadowOf(screen.activity).lastRequestedPermission)
    }

    @Test
    fun `the switch turns reminders off and on`() {
        openAppSettings()
        screen.onNode(isToggleable()).assertIsOn().performClick()
        waitForState(on = false, allowed = true)
        screen.waitForIdle()
        screen.onNode(isToggleable()).assertIsOff().performClick()
        waitForState(on = true, allowed = true)
        screen.waitForIdle()
        screen.onNode(isToggleable()).assertIsOn()
        assertNull(shadowOf(screen.activity).lastRequestedPermission)
    }

    @Test
    fun `when Android refuses, it says where to allow them`() {
        phone.allowed = false
        openAppSettings()
        screen.onNode(isToggleable()).assertIsOff().performClick()
        waitUntil("Android asks") { shadowOf(screen.activity).lastRequestedPermission != null }
        answerAndroid(allow = false)
        waitFor("Android blocks this app's notifications. Allow them in the phone's settings.")

        val manager = shadowOf(screen.activity.getSystemService(NotificationManager::class.java))
        manager.setNotificationsEnabled(false)
        assertEquals(Settings.ACTION_APP_NOTIFICATION_SETTINGS, openedSettings().action)
        manager.setNotificationsEnabled(true) // only the reminders' channel is off
        val channel = openedSettings()
        assertEquals(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS, channel.action)
        assertEquals("reminders", channel.getStringExtra(Settings.EXTRA_CHANNEL_ID))
        assertEquals(screen.activity.packageName, channel.getStringExtra(Settings.EXTRA_APP_PACKAGE))

        phone.allowed = true
        screen.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        screen.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        waitForState(on = true, allowed = true)
        screen.waitForIdle()
        screen.onNode(isToggleable()).assertIsOn()
        screen.onNodeWithText("Open the phone's settings").assertDoesNotExist()
    }

    private fun openedSettings(): Intent {
        screen.onNodeWithText("Open the phone's settings").performClick()
        return shadowOf(screen.activity).nextStartedActivity
    }

    @Test
    fun `Sign out tells the server before the session ends`() {
        phone.address = "an-address"
        server.answer(204, "")
        openAppSettings()
        assertEquals("PUT", server.request().method)
        waitUntil("the key is kept") { server.parts.sessions.phone()?.containsKey(PhoneReminders.KEY) == true }
        server.answer(204, "")
        server.answer(200, """{"success":true}""")
        screen.onNodeWithText("Sign out").performClick()
        waitFor("Sign in to see what's due.")
        val requests = List(2) { server.request() }
        assertEquals(listOf("DELETE /api/v1/phone", "POST /api/auth/sign-out"), requests.map { "${it.method} ${it.target}" })
        assertTrue(requests.first().headers["Cookie"].orEmpty().isNotEmpty())
    }

    @Test
    fun `Sign out on this phone only tries to take the phone off first`() {
        phone.address = "an-address"
        server.answer(204, "")
        openAppSettings()
        assertEquals("PUT", server.request().method)
        waitUntil("the key is kept") { server.parts.sessions.phone()?.containsKey(PhoneReminders.KEY) == true }
        server.answer(204, "")
        server.answer(500)
        server.answer(204, "")
        screen.onNodeWithText("Sign out").performClick()
        waitFor("Sign out on this phone only")
        // Still signed in for now, so the phone was given back.
        assertEquals(listOf("DELETE", "POST", "PUT"), List(3) { server.request().method })
        waitUntil("the key is kept") { server.parts.sessions.phone()?.containsKey(PhoneReminders.KEY) == true }
        server.answer(204, "", delayMs = 500)
        screen.onNodeWithText("Sign out on this phone only").performClick()
        waitFor("Signing out…")
        assertEquals("DELETE /api/v1/phone", server.request().let { "${it.method} ${it.target}" })
        screen.onNodeWithContentDescription("Back").performClick() // the choice was made: leaving the screen doesn't undo it
        waitFor("Sign in to see what's due.")
        assertEquals(SessionState.SignedOut(), server.parts.sessions.state.value)
    }

    @Test
    fun `Sign out is still the Student's choice when the server had ended the session`() {
        phone.address = "an-address"
        server.answer(204, "")
        openAppSettings()
        assertEquals("PUT", server.request().method)
        repeat(2) { server.answer(401) }
        screen.onNodeWithText("Sign out").performClick()
        waitFor("Sign in to see what's due.")
        assertEquals(listOf("DELETE", "POST"), List(2) { server.request().method })
        assertEquals(SessionState.SignedOut(), server.parts.sessions.state.value)
    }
}
