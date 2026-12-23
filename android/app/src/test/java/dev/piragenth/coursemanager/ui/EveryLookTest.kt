package dev.piragenth.coursemanager.ui

import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.ui.home.HOME_LIST
import dev.piragenth.coursemanager.ui.theme.AppTheme
import dev.piragenth.coursemanager.ui.theme.Colour
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.RuntimeEnvironment

/** Each screen and state, light and dark, at normal and 200% text, on a screen as small as the phone's. */
@RunWith(ParameterizedRobolectricTestRunner::class)
class EveryLookTest(private val dark: Boolean, private val textSize: Float) {
    @get:Rule(order = 0)
    val look = object : ExternalResource() {
        override fun before() {
            RuntimeEnvironment.setQualifiers(if (dark) "+night" else "+notnight")
            RuntimeEnvironment.setFontScale(textSize)
        }
    }

    @get:Rule(order = 1)
    val server = PretendServer()

    @get:Rule(order = 2)
    val screen = createAndroidComposeRule<ComponentActivity>()

    private fun open() = screen.setContent { AppTheme { App(server.parts) } }

    private fun waitFor(text: String) = screen.waitUntil(10_000) { screen.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }

    /** Everything can be reached and read, no text is cut off, and everything tappable is at least 48 dp. */
    private fun check(name: String, vararg texts: String) {
        screen.waitForIdle()
        picture(name)
        for (text in texts) {
            val node = screen.onNodeWithText(text, useUnmergedTree = true)
            if (node.fetchSemanticsNode().canScroll()) node.performScrollTo()
            node.assertIsDisplayed()
            val visible = node.fetchSemanticsNode().let { it.boundsInRoot.height >= it.size.height - 1 && it.boundsInRoot.width >= it.size.width - 1 }
            assertTrue("$name: \"$text\" is partly hidden", visible)
            val layouts = mutableListOf<TextLayoutResult>()
            assertEquals(true, node.fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action?.invoke(layouts))
            val shown = layouts.single()
            val whole = !shown.didOverflowHeight &&
                (0 until shown.lineCount).all { !shown.isLineEllipsized(it) && shown.getLineRight(it) <= shown.size.width + 1 }
            assertTrue("$name: \"$text\" is cut off", whole)
        }
        val tappable = screen.onAllNodes(hasClickAction())
        repeat(tappable.fetchSemanticsNodes().size) {
            val node = tappable[it].fetchSemanticsNode()
            // The part of a list's row that is scrolled away has no touch area, so its own size counts too.
            val height = maxOf(node.touchBoundsInRoot.height, node.size.height.toFloat())
            val width = maxOf(node.touchBoundsInRoot.width, node.size.width.toFloat())
            with(screen.density) {
                assertTrue("$name: ${node.config} is $width x $height", height.toDp() >= 47.9.dp && width.toDp() >= 47.9.dp)
            }
        }
    }

    private fun SemanticsNode.canScroll() = generateSequence(this) { it.parent }.any { SemanticsActions.ScrollBy in it.config }

    /** The page has the scheme's background. With LOOKS set to a folder, the pictures are kept there to look at. */
    private fun picture(name: String) {
        val dialog = screen.onAllNodes(isDialog()).fetchSemanticsNodes().isNotEmpty()
        val bitmap = screen.onNode(if (dialog) isDialog() else isRoot()).captureToImage().asAndroidBitmap()
        if (!dialog) assertEquals(Colour.Background.of(dark).toArgb(), bitmap.getPixel(2, bitmap.height - 2))
        System.getenv("LOOKS")?.let { folder ->
            val look = "$name-${if (dark) "dark" else "light"}-${(textSize * 100).toInt()}-sdk${android.os.Build.VERSION.SDK_INT}"
            File(folder, "$look.png").outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    @Test
    fun `sign in`() {
        server.parts.sessions.load()
        open()
        check("sign-in", screen.activity.getString(R.string.app_name), "Sign in to see what's due.", "Email (required)", "Password (required)", "Sign in", "Forgot password?")
    }

    @Test
    fun `sign in with every message`() {
        server.parts.sessions.load()
        open()
        screen.onNodeWithText("Sign in").performScrollTo().performClick()
        check("sign-in-empty-fields", "Enter your email", "Enter your password")
    }

    @Test
    fun `sign in after the server ended the session`() {
        server.signedIn()
        server.parts.sessions.ended(checkNotNull(server.parts.sessions.session))
        open()
        check("sign-in-ended", "You were signed out. Sign in again.", "Sign in", "Forgot password?")
    }

    /** Every text on the way down Home: nothing is cut off, whatever the size. */
    private fun checkHome(name: String, last: String, vararg texts: String) {
        waitFor("Home")
        screen.waitUntil(10_000) { screen.onAllNodes(hasTestTag(HOME_LIST)).fetchSemanticsNodes().isNotEmpty() }
        for ((n, text) in (texts.toList() + last).withIndex()) {
            screen.onNodeWithTag(HOME_LIST).performScrollToNode(hasText(text))
            check("$name-$n", text)
        }
    }

    @Test
    fun home() {
        server.signedIn()
        server.pages[PretendServer.DASHBOARD] = server.page(200, example("dashboard"))
        open()
        checkHome(
            "home", "Recent changes (48 h)",
            "WhatsApp disconnected since 09:45. New announcements aren't being read.", "Resume", "Today · Thu 19 Nov", "EX2050 Lecture",
            "EX2030 attendance: 44% (min 80%). You can't reach 80% even if you attend every class left.", "Overdue (2)", "Reading summary",
            "Lab sheet 4", "Check these (4)", "Group report: due Wed 18 Nov → Thu 19 Nov, 16:30", "Exams with date TBA (1)",
        )
    }

    @Test
    fun `an empty home, and one that couldn't load`() {
        server.signedIn()
        server.pages[PretendServer.DASHBOARD] = server.page(500)
        open()
        waitFor("Try again")
        check("home-failed", "Something went wrong. Try again.", "Try again", "Open the website")
        server.pages[PretendServer.DASHBOARD] = server.page(200, example("dashboard-empty"))
        screen.onNodeWithText("Try again").performClick()
        waitFor("No classes today.")
        checkHome("home-empty", "Nothing due in the next 14 days.", "No classes today.")
    }

    @Test
    fun `app settings, and sign out without a connection`() {
        server.signedIn()
        open()
        screen.onNodeWithContentDescription("App settings").performClick()
        waitFor("Sign out")
        check("app-settings", "App settings", "Open the website", "Sign out", "Version 0.1.0")
        server.disconnect()
        screen.onNodeWithText("Sign out").performScrollTo().performClick()
        waitFor("Couldn't sign out")
        check("sign-out-failed", "Couldn't sign out", "Try again", "Sign out on this phone only")
    }

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "dark {0}, text x{1}")
        fun looks() = listOf(arrayOf<Any>(false, 1f), arrayOf<Any>(true, 1f), arrayOf<Any>(false, 2f), arrayOf<Any>(true, 2f))
    }
}
