package note

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The app for the phone opens, takes what is typed, and shows no false alarm. */
@RunWith(RobolectricTestRunner::class)
class PhoneTestTest {
    @get:Rule
    val screen = createAndroidComposeRule<PhoneTest>()

    private fun wrong() = screen.onAllNodes(hasText("WRONG", substring = true)).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `it can be written in, looked at and undone`() {
        screen.onNodeWithText("A made-up Note", substring = true).performClick()
        screen.onNodeWithText("A made-up Note", substring = true).performTextInput("New ")
        screen.waitForIdle()
        assertTrue(!wrong())
        screen.onNodeWithText("What the Note holds").performClick()
        screen.onNode(hasText("New ", substring = true) and hasText("heading:", substring = true)).assertIsDisplayed()
        screen.onNodeWithText("Back to writing").performClick()
        screen.onNodeWithText("Undo").performClick()
        screen.waitForIdle()
        assertTrue(!wrong())
        assertTrue(screen.onAllNodes(hasText("New ", substring = true)).fetchSemanticsNodes().isEmpty())
    }
}
