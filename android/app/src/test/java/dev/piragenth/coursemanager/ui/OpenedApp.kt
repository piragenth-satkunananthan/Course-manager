package dev.piragenth.coursemanager.ui

import androidx.activity.ComponentActivity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.espresso.Espresso
import dev.piragenth.coursemanager.AppParts
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.ui.home.HOME_LIST
import dev.piragenth.coursemanager.ui.theme.AppTheme
import java.io.File
import java.time.Instant
import java.util.TimeZone
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

/** The whole app on a phone far from Colombo, for a Student who is signed in. */
abstract class OpenedApp {
    @get:Rule(order = 0)
    val server = PretendServer(opened = File(RuntimeEnvironment.getApplication().cacheDir, "files")) // a viewer gets nothing from another folder

    @get:Rule(order = 1)
    val screen = createAndroidComposeRule<ComponentActivity>()

    private val phoneZone = TimeZone.getDefault()

    /** Behind Colombo: a date read in the phone's own time zone would be a day off. */
    @Before
    fun elsewhere() = TimeZone.setDefault(TimeZone.getTimeZone("America/Los_Angeles"))

    @After
    fun backHome() = TimeZone.setDefault(phoneZone)

    protected fun there(text: String) = screen.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    protected fun waitFor(text: String) = screen.waitUntil("\"$text\" shows", WAIT) { there(text) }

    protected fun shows(tag: String) = screen.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    protected fun waitForScreen(tag: String) = screen.waitUntil("$tag shows", WAIT) { shows(tag) }

    protected fun tap(text: String) = screen.onNodeWithText(text).performClick()

    protected fun tab(name: String) = screen.onNode(hasText(name) and hasClickAction()).performClick()

    protected fun back() {
        Espresso.pressBack()
        screen.waitForIdle()
    }

    protected fun show(parts: AppParts = server.parts) = screen.setContent { AppTheme { App(parts) } }

    protected fun openHome(now: String? = null, change: (String) -> String = { it }) {
        if (now != null) server.clock.now = Instant.parse(now)
        server.signedIn()
        server.fullAccount(change)
        show()
        waitForScreen(HOME_LIST)
        waitFor("Overdue")
    }

    /** What one load keeps on the phone, and the app started again without a connection. */
    protected fun openOffline() {
        server.signedIn()
        server.fullAccount()
        val model = StudentViewModel(server.parts)
        screen.runOnUiThread { model.load() }
        screen.waitUntil(WAIT) {
            screen.waitForIdle()
            !model.loading && server.copyFile.exists()
        }
        server.disconnect()
        show(server.newParts().apply { sessions.load() })
        waitFor("Offline. Last updated")
    }

    protected fun headings() =
        screen.onAllNodes(isHeading()).fetchSemanticsNodes().sortedBy { it.boundsInRoot.top }.map { it.config[SemanticsProperties.Text].joinToString(" ") { t -> t.text } }

    /** What TalkBack reads for the row that has [text]. */
    protected fun sentence(text: String): List<String> =
        screen.onNode(hasText(text) and SemanticsMatcher("a row") { it.config.isMergingSemanticsOfDescendants }).fetchSemanticsNode().config.let { row ->
            row.getOrNull(SemanticsProperties.ContentDescription).orEmpty() + row.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text }
        }

    protected fun asked(path: String) = server.pagesRead.count { it == path }

    /** The page of the website that was opened last. */
    protected fun openedPage() = shadowOf(screen.activity).nextStartedActivity.dataString?.removePrefix("https://course-manager.piragenth.dev")

    protected companion object {
        const val WAIT = 10_000L
    }
}
