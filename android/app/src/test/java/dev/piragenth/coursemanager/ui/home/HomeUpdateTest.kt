package dev.piragenth.coursemanager.ui.home

import android.content.Intent
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import dev.piragenth.coursemanager.AppParts
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.session.Sessions.Companion.REMINDERS_OFF
import dev.piragenth.coursemanager.ui.App
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.theme.AppTheme
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowToast

/** Home says when there is a newer version. [PretendServer.other] is GitHub here. */
@RunWith(RobolectricTestRunner::class)
class HomeUpdateTest {
    @get:Rule(order = 0)
    val server = PretendServer()

    @get:Rule(order = 1)
    val screen = createAndroidComposeRule<ComponentActivity>()

    @Before
    fun signIn() = server.signedIn()

    private fun waitUntil(what: String, done: () -> Boolean) = screen.waitUntil(what, 10_000) {
        screen.waitForIdle()
        done()
    }

    private fun waitFor(text: String) {
        waitUntil("\"$text\" shows") { screen.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }
        screen.onNodeWithText(text).assertIsDisplayed()
    }

    private fun gitHub(status: Int, tag: String) = server.other.enqueue(server.page(status, """{"tag_name":"$tag"}"""))

    private fun open(parts: AppParts = server.withUpdates()) = screen.setContent { AppTheme { App(parts) } }

    @Test
    fun `Home says there is a newer version, and Download opens the APK in the browser`() {
        gitHub(200, "android-5")
        open()
        waitFor("Version 5 is available")
        screen.onNodeWithText("Download").performClick()
        val opened = shadowOf(screen.activity).nextStartedActivity
        assertEquals(Intent.ACTION_VIEW, opened.action)
        assertEquals("https://github.com/piragenth-satkunananthan/Course-manager/releases/download/android-5/course-manager-5.apk", opened.dataString)
    }

    @Test
    fun `nothing shows when there is no newer version, or without an answer`() {
        gitHub(200, "android-1")
        val parts = server.withUpdates()
        open(parts)
        waitFor("No classes today.")
        waitUntil("GitHub was asked") { server.updateFile.exists() }
        screen.onNodeWithText("Download").assertDoesNotExist()

        server.updateFile.delete()
        server.other.close()
        runBlocking { checkNotNull(parts.updates).refresh() }
        screen.waitForIdle()
        screen.onNodeWithText("Download").assertDoesNotExist()
    }

    @Test
    fun `it is there together with the reminders warning, and on the offline copy`() {
        server.parts.sessions.changePhone { it + (REMINDERS_OFF to "yes") }
        val model = StudentViewModel(server.parts)
        screen.runOnUiThread { model.load() }
        waitUntil("a copy is saved") { server.copyFile.exists() && !model.loading }
        server.disconnect()
        gitHub(200, "android-5")
        open()
        waitFor("Offline. Last updated 10:30. Changes are off until you're connected.")
        waitFor("Version 5 is available")
        waitFor("Phone reminders are off. Reminders come only by email.")
    }

    @Test
    fun `without a browser it says so`() {
        gitHub(200, "android-5")
        open()
        waitFor("Version 5 is available")
        shadowOf(RuntimeEnvironment.getApplication()).checkActivities(true)
        screen.onNodeWithText("Download").performClick()
        assertEquals("No browser to open the website with", ShadowToast.getTextOfLatestToast())
    }
}
