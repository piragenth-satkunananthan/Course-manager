package dev.piragenth.coursemanager.ui

import android.content.Intent
import android.os.Bundle
import android.os.Parcel
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.activity.ComponentActivity
import dev.piragenth.coursemanager.AppParts
import dev.piragenth.coursemanager.EMAIL
import dev.piragenth.coursemanager.PASSWORD
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.SET_COOKIE
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.isSignedIn
import dev.piragenth.coursemanager.ui.theme.AppTheme
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** The whole app against a pretend server: what the Student sees and what reaches the server. */
@RunWith(RobolectricTestRunner::class)
class AppTest {
    @get:Rule(order = 0)
    val server = PretendServer()

    @get:Rule(order = 1)
    val screen = createAndroidComposeRule<ComponentActivity>()
    private val parts: AppParts get() = server.parts

    private fun open() = screen.setContent { AppTheme { App(parts) } }

    private fun openSignedOut() {
        parts.sessions.load()
        open()
    }

    private fun openAppSettings() {
        server.signedIn()
        open()
        screen.onNodeWithContentDescription("App settings").performClick()
    }

    private fun typeAndSignIn() {
        screen.onNodeWithText("Email (required)").performTextInput(" $EMAIL ")
        screen.onNodeWithText("Password (required)").performTextInput(PASSWORD)
        screen.onNodeWithText("Sign in").performClick()
    }

    private fun waitFor(text: String) = screen.waitUntil(WAIT) { screen.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }

    private fun openedInBrowser(): Pair<String?, String?> =
        shadowOf(screen.activity).nextStartedActivity.let { it.action to it.dataString }

    @Test
    fun `signs in with the typed email and password, and shows Home`() {
        openSignedOut()
        server.answer(200, "{}", "Set-Cookie" to SET_COOKIE)
        typeAndSignIn()
        waitFor("You're signed in.")
        assertEquals("""{"email":"$EMAIL","password":"$PASSWORD"}""", server.request().body?.utf8())
        assertTrue(server.newParts().sessions.apply { load() }.isSignedIn)
    }

    @Test
    fun `the keyboard's own button signs in too`() {
        openSignedOut()
        server.answer(200, "{}", "Set-Cookie" to SET_COOKIE)
        screen.onNodeWithText("Email (required)").performTextInput(EMAIL)
        screen.onNodeWithText("Password (required)").performTextInput(PASSWORD)
        screen.onNodeWithText("Password (required)").performImeAction()
        waitFor("You're signed in.")
    }

    @Test
    fun `a wrong password, too many tries and no connection each say so, and keep what was typed`() {
        openSignedOut()
        server.answer(401)
        typeAndSignIn()
        waitFor("Email or password is incorrect")
        screen.onNodeWithText("Email or password is incorrect").assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.LiveRegion))

        fun again(message: String) {
            screen.onNodeWithText("Sign in").performClick()
            waitFor(message)
        }
        server.answer(429, "{}", "X-Retry-After" to "42")
        again("Too many attempts, try again in 42 seconds")
        server.answer(429, "{}", "X-Retry-After" to "1")
        again("Too many attempts, try again in 1 second")
        server.answer(429, "{}", "X-Retry-After" to "61")
        again("Too many attempts, try again in 2 minutes")
        server.answer(429)
        again("Too many attempts, try again in a minute")
        server.answer(500)
        again("Something went wrong. Try again.")
        server.disconnect()
        again("Couldn't reach the server. Check your connection and try again.")
        screen.onNode(hasText(EMAIL, substring = true)).assertExists()
    }

    @Test
    fun `while signing in, the button waits`() {
        openSignedOut()
        server.ours.enqueue(mockwebserver3.MockResponse.Builder().code(401).headersDelay(1, java.util.concurrent.TimeUnit.SECONDS).build())
        typeAndSignIn()
        waitFor("Signing in…")
        screen.onNodeWithText("Signing in…").assertIsNotEnabled()
        waitFor("Sign in")
    }

    @Test
    fun `an empty field says what to enter, gets the focus, and nothing is sent`() {
        openSignedOut()
        screen.onNodeWithText("Sign in").performClick()
        screen.onNodeWithText("Enter your password", useUnmergedTree = true).assertIsDisplayed()
        val email = screen.onNode(SemanticsMatcher.expectValue(SemanticsProperties.Error, "Enter your email"))
        email.assertIsFocused()
        email.performTextReplacement(EMAIL)
        screen.onNodeWithText("Sign in").performClick()
        screen.onNode(SemanticsMatcher.expectValue(SemanticsProperties.Error, "Enter your password")).assertIsFocused()
        assertEquals(0, server.ours.requestCount)
    }

    @Test
    fun `password managers are told which field is which`() {
        openSignedOut()
        assertEquals(setOf("username", "emailAddress"), hints("Email (required)"))
        assertEquals(setOf("password"), hints("Password (required)"))
        screen.onNodeWithText("Password (required)").assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.Password))
    }

    /** What Android's autofill service is given. Compose has it in an internal class that can't be compared. */
    private fun hints(field: String): Any? {
        val type = screen.onNodeWithText(field).fetchSemanticsNode().config[SemanticsProperties.ContentType]
        return type.javaClass.getMethod("getAndroidAutofillHints").apply { isAccessible = true }.invoke(type)
    }

    @Test
    fun `the password can be shown and hidden`() {
        openSignedOut()
        screen.onNodeWithText("Password (required)").performTextInput(PASSWORD)
        screen.onNodeWithContentDescription("Show password").performClick()
        screen.onNodeWithContentDescription("Hide password").performClick()
        screen.onNodeWithContentDescription("Show password").assertExists()
    }

    @Test
    fun `the typed password isn't in what Android saves when it closes the app`() {
        openSignedOut()
        screen.onNodeWithText("Password (required)").performTextInput(PASSWORD)
        screen.waitForIdle()
        val saved = Bundle()
        screen.runOnUiThread { InstrumentationRegistry.getInstrumentation().callActivityOnSaveInstanceState(screen.activity, saved) }
        val parcel = Parcel.obtain().apply { writeBundle(saved) }
        for (charset in listOf(Charsets.UTF_8, Charsets.UTF_16LE)) assertFalse(parcel.marshall().toString(charset).contains(PASSWORD))
        parcel.recycle()
    }

    @Test
    fun `forgot password opens the website's page in the browser`() {
        openSignedOut()
        screen.onNodeWithText("Forgot password?").performClick()
        assertEquals(Intent.ACTION_VIEW to "https://course-manager.piragenth.dev/reset-password", openedInBrowser())
    }

    @Test
    fun `a session the server ended brings Sign in back and says why`() {
        openAppSettings()
        server.answer(401)
        assertEquals(ApiResult.SignedOut, runBlocking { parts.api.get<String>("/anything") })
        waitFor("You were signed out. Sign in again.")
        screen.onNodeWithText("Password (required)").assertIsDisplayed()

        // And the next sign-in starts at Home, not where the last one ended.
        server.answer(200, "{}", "Set-Cookie" to SET_COOKIE)
        typeAndSignIn()
        waitFor("You're signed in.")
    }

    @Test
    fun `sign out ends the session on the server and shows an empty Sign in`() {
        openSignedOut()
        server.answer(200, "{}", "Set-Cookie" to SET_COOKIE)
        typeAndSignIn()
        waitFor("You're signed in.")
        server.request()
        screen.onNodeWithContentDescription("App settings").performClick()
        server.answer(200, """{"success":true}""")
        screen.onNodeWithText("Sign out").performClick()
        waitFor("Sign in to see what's due.")
        assertEquals("/api/auth/sign-out", server.request().target)
        assertFalse(server.sessionFile.exists())
        screen.onNodeWithText("You were signed out. Sign in again.").assertDoesNotExist()
        for (field in listOf("Email (required)", "Password (required)")) {
            assertEquals("", screen.onNodeWithText(field).fetchSemanticsNode().config[SemanticsProperties.InputText].text)
        }
    }

    @Test
    fun `sign out without a connection asks, and nothing is erased until the Student says so`() {
        openAppSettings()
        server.disconnect()
        screen.onNodeWithText("Sign out").performClick()
        waitFor("Couldn't sign out")
        assertTrue(parts.sessions.isSignedIn)
        screen.onNodeWithText("Try again").performClick()
        waitFor("Couldn't sign out")
        assertTrue(server.sessionFile.exists())

        screen.onNodeWithText("Sign out on this phone only").performClick()
        waitFor("Sign in to see what's due.")
        assertFalse(server.sessionFile.exists())
    }

    @Test
    fun `app settings shows the version, opens the website, and goes back to Home`() {
        openAppSettings()
        screen.onNodeWithText("Version 0.1.0").assertIsDisplayed()
        screen.onNodeWithText("Open the website").performClick()
        assertEquals(Intent.ACTION_VIEW to "https://course-manager.piragenth.dev/", openedInBrowser())
        screen.onNodeWithContentDescription("Back").performClick()
        waitFor("You're signed in.")
    }

    private companion object {
        const val WAIT = 10_000L
    }
}
