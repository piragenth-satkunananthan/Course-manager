package dev.piragenth.coursemanager.ui.ask

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import dev.piragenth.coursemanager.PretendServer.Companion.CHAT
import dev.piragenth.coursemanager.PretendServer.Companion.DASHBOARD
import dev.piragenth.coursemanager.PretendServer.Companion.NO_CHAT
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.exampleText
import dev.piragenth.coursemanager.openFromMore
import dev.piragenth.coursemanager.ui.OpenedApp
import dev.piragenth.coursemanager.ui.timetable.TIMETABLE_LIST
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w360dp-h4000dp-mdpi")
class AskTest : OpenedApp() {
    private val box get() = screen.onNode(hasSetTextAction())
    private val send get() = screen.onNodeWithContentDescription("Send")

    private fun openAsk(chat: String = example("chat")) {
        openHome()
        server.pages[CHAT] = server.page(200, chat)
        screen.openFromMore("Ask")
        waitForScreen(CHAT_LIST)
        waitFor(if (chat == NO_CHAT) "Try one of these:" else "And what the group said about the exam?")
    }

    private fun ask(question: String = QUESTION) {
        box.performTextInput(question)
        send.performClick()
    }

    /** What the server has once it has answered. */
    private fun answered() = """{"answering":false,"messages":${exampleText("chat-events.txt").substringAfterLast("\"messages\":").trim().removeSuffix("}")}}"""

    private fun posts() = generateSequence { if (server.noMoreRequests()) null else server.request() }.map { "${it.method} ${it.target}" }.toList()

    @Test
    fun `a new chat says what can be asked, and where it goes`() {
        openAsk(NO_CHAT)
        for (text in listOf("What's due this week?", "How many more classes can I miss?", "Mark today's classes as present")) assertTrue(text, there(text))
        assertTrue(there("Sent to NVIDIA's AI. Check important dates."))
        assertFalse(there("Clear chat"))
        send.assertIsNotEnabled()
        server.answer(server.pieces())
        tap("What's due this week?")
        assertEquals("""{"text":"What's due this week?"}""", server.request().body?.utf8())
        waitFor("The Group report is due today.")
    }

    @Test
    fun `it says what it is doing, then answers, and the box is empty again`() {
        openAsk(NO_CHAT)
        val (first, second, rest) = exampleText("chat-events.txt").split("\n\n", limit = 3)
        server.answer(server.pieces("$first\n\n$second\n\n" + ": wait\n".repeat(60) + rest).newBuilder().throttleBody(200, 300, TimeUnit.MILLISECONDS).build())
        ask()
        waitFor("Looking at your Deadlines…")
        box.performTextInput("next")
        send.assertIsNotEnabled() // one at a time
        waitFor("The Group report is due today.")
        assertFalse(there("Looking at your Deadlines…"))
        box.assertTextContains("next")
        assertEquals(listOf("POST /api/v1/assistant/messages"), posts())
    }

    @Test
    fun `an answer that changed something loads the other screens again`() {
        openAsk(NO_CHAT)
        val before = asked(DASHBOARD)
        val action = example("chat-undone").replace("\n", "")
        server.answer(server.pieces(exampleText("chat-events.txt").replace(Regex(""""actions":\[](?!.*"actions":\[])"""), "\"actions\":[$action]")))
        server.pages[CHAT] = server.page(200, answered())
        ask()
        waitFor("The Group report is due today.")
        screen.waitUntil("everything is loaded again", WAIT) { asked(DASHBOARD) > before }
    }

    @Test
    fun `the connection drops, and the answer is shown when the server has it, without asking again`() {
        openAsk(NO_CHAT)
        server.pages[CHAT] = server.page(200, """{"answering":true,"messages":[]}""")
        server.answer(server.lostConnection())
        ask()
        waitFor("Still answering.")
        assertTrue(there(QUESTION))
        assertFalse(there("Try one of these:"))
        server.pages[CHAT] = server.page(200, answered())
        waitFor("The Group report is due today.")
        assertFalse(there("Still answering."))
        assertEquals(listOf("POST /api/v1/assistant/messages"), posts())
    }

    @Test
    fun `it drops halfway through the answer too`() {
        openAsk(NO_CHAT)
        server.pages[CHAT] = server.page(200, """{"answering":true,"messages":[]}""")
        server.answer(server.pieces(exampleText("chat-events.txt").substringBefore("\"role\":\"assistant\"")))
        ask()
        waitFor("Still answering.")
        server.pages[CHAT] = server.page(200, answered())
        waitFor("The Group report is due today.")
        assertEquals(listOf("POST /api/v1/assistant/messages"), posts())
    }

    @Test
    fun `it drops and no answer ever comes, so the question is back in the box`() {
        openAsk()
        server.answer(server.lostConnection())
        ask("What's due next week?") // not in the chat
        waitFor("No answer came. Send it again if you still need it.")
        box.assertTextContains("What's due next week?")
        assertEquals(listOf("POST /api/v1/assistant/messages"), posts())
    }

    /** The same words were asked before: that isn't the answer to this one. */
    @Test
    fun `an older question with the same words isn't taken for this one`() {
        openAsk()
        server.answer(server.lostConnection())
        ask(QUESTION)
        waitFor("No answer came.")
    }

    @Test
    fun `offline while it waits, it says so`() {
        openAsk(NO_CHAT)
        server.pages[CHAT] = server.lostConnection()
        server.answer(server.lostConnection())
        ask()
        waitFor("No connection. Your question isn't sent again")
        server.pages[CHAT] = server.page(200, answered())
        waitFor("The Group report is due today.")
    }

    @Test
    fun `opened while the server still answers, it waits for that`() {
        openHome()
        server.pages[CHAT] = server.page(200, """{"answering":true,"messages":[]}""")
        screen.openFromMore("Ask")
        waitFor("Still answering.")
        server.pages[CHAT] = server.page(200, answered())
        waitFor("The Group report is due today.")
        assertTrue(posts().isEmpty())
    }

    @Test
    fun `why there is no answer, in the server's words`() {
        openAsk(NO_CHAT)
        server.answer(server.pieces("data: {\"type\":\"failed\",\"message\":\"The AI is busy. Try again in a minute.\"}\n\n"))
        ask()
        waitFor("The AI is busy. Try again in a minute.")
        box.assertTextContains(QUESTION)
        server.answer(429, """{"error":{"code":"RATE_LIMITED","message":"Too many messages. Wait a minute and try again."}}""")
        send.performClick()
        waitFor("Too many messages. Wait a minute and try again.")
        assertFalse(there("The AI is busy."))
        box.assertTextContains(QUESTION)
    }

    @Test
    fun `an unknown piece is skipped`() {
        openAsk(NO_CHAT)
        server.answer(server.pieces("data: {\"type\":\"new\",\"text\":\"?\"}\n\ndata: not json\n\n" + exampleText("chat-events.txt")))
        ask()
        waitFor("The Group report is due today.")
    }

    @Test
    fun `cards say what was changed, what can be undone and what waits`() {
        openAsk()
        for (text in listOf(
            "Lab sheet 4: due Thu 19 Nov → Fri 20 Nov", "This can't be undone", "Undone",
            "Cancelled: nothing was changed", "Delete EX2010 Lab report 3", "Nothing has changed yet. Apply this?", "EX2010 Group report: submitted",
        )) assertTrue(text, there(text))
        screen.onNodeWithContentDescription("Undo: Lab sheet 4: due Thu 19 Nov → Fri 20 Nov").assertIsEnabled()
        screen.onNodeWithContentDescription("Undo: Deleted the Course EX2090").assertIsNotEnabled()
        assertEquals(2, screen.onAllNodesWithText("Apply").fetchSemanticsNodes().size)
        assertFalse(there("Lab report 3?")) // the choices of a question that was answered are gone
        assertEquals(0, screen.onAllNodes(hasText("Lab report 3") and SemanticsMatcher.keyIsDefined(SemanticsActions.OnClick)).fetchSemanticsNodes().size)
    }

    @Test
    fun `Undo on a card, once`() {
        openAsk()
        server.answer(200, example("chat-undone"), delayMs = 500)
        server.pages[CHAT] = server.page(500) // so it is the app's own doing
        val undo = screen.onNodeWithContentDescription("Undo: Lab sheet 4: due Thu 19 Nov → Fri 20 Nov")
        undo.performClick()
        undo.assertIsNotEnabled()
        waitFor("Undone: Lab sheet 4")
        undo.assertDoesNotExist()
        assertEquals(listOf("POST /api/v1/assistant/actions/00000000-0000-4000-8000-000000000701/undo"), posts())
    }

    @Test
    fun `Apply does it and lists what was done, and Cancel does nothing`() {
        openAsk()
        server.answer(200, example("chat-applied"))
        server.pages[CHAT] = server.page(500)
        screen.onAllNodesWithText("Apply")[1].performClick()
        screen.waitUntil("one card is left", WAIT) { screen.onAllNodesWithText("Apply").fetchSemanticsNodes().size == 1 }
        screen.onNodeWithContentDescription("Undo: EX2010 Group report: submitted").assertExists()
        server.answer(200, example("chat-cancelled"))
        screen.waitUntil("it can be pressed", WAIT) { screen.onAllNodes(hasText("Cancel") and isEnabled()).fetchSemanticsNodes().isNotEmpty() }
        tap("Cancel")
        screen.waitUntil("both cards say so", WAIT) { screen.onAllNodesWithText("Cancelled: nothing was changed").fetchSemanticsNodes().size == 2 }
        assertEquals(listOf("$PROPOSAL/00000000-0000-4000-8000-000000000721/apply", "$PROPOSAL/00000000-0000-4000-8000-000000000722/cancel"), posts())
    }

    @Test
    fun `Apply that was refused, or stopped halfway, says why`() {
        openAsk()
        server.answer(409, example("chat-already-applied"))
        screen.onAllNodesWithText("Apply")[1].performClick()
        waitFor("This was already applied")
        server.answer(200, example("chat-applied").replace("\"problem\": null", "\"problem\": \"Done 1 of 2: the rest changed meanwhile.\""))
        screen.waitUntil("it can be pressed", WAIT) { screen.onAllNodes(hasText("Apply") and isEnabled()).fetchSemanticsNodes().size == 2 }
        screen.onAllNodesWithText("Apply")[1].performClick()
        waitFor("Done 1 of 2: the rest changed meanwhile.")
    }

    @Test
    fun `a card that waited too long has no buttons, and a reply without its message changes nothing`() {
        openAsk(example("chat").replaceFirst("\"status\": \"open\"", "\"status\": \"expired\""))
        waitFor("Not applied")
        assertEquals(1, screen.onAllNodesWithText("Apply").fetchSemanticsNodes().size)
        server.answer(200, """{"message":null,"problem":"This chat was cleared."}""")
        tap("Apply")
        waitFor("This chat was cleared.")
        assertEquals(1, screen.onAllNodesWithText("Apply").fetchSemanticsNodes().size)
    }

    @Test
    fun `an answer to a question back is sent with one tap`() {
        val messages = example("chat")
        openAsk(NO_CHAT)
        val asks = messages.substringAfter("\"text\": \"Which one?\"").substringBefore("\"actions\"")
        server.answer(server.pieces(exampleText("chat-events.txt").replace("The Group report is due today.", "Which one?").replace(Regex(""""choices":\[](?!.*"choices":\[])"""), "\"choices\":" + asks.substringAfter("\"choices\": ").substringBeforeLast(",").replace("\n", ""))))
        ask()
        waitFor("Lab report 3")
        server.answer(server.pieces(exampleText("chat-events.txt").replace("00000000073", "00000000074")))
        server.request()
        tap("Lab report 3")
        assertEquals("""{"text":"Lab report 3"}""", server.request().body?.utf8())
        waitFor("The Group report is due today.")
        assertFalse(there("Lab report 3")) // no longer a button
    }

    @Test
    fun `its links open in the app, and Back returns to the chat`() {
        openAsk()
        tap("Timetable")
        waitForScreen(TIMETABLE_LIST)
        waitFor("Fri 20 Nov")
        screen.openFromMore("Ask")
        waitFor("Week 5: Trees")
        tap("Week 5: Trees")
        waitFor("What a tree is")
        back()
        waitForScreen(CHAT_LIST)
        tap("Settings")
        assertEquals("/settings", openedPage())
    }

    @Test
    fun `a link to an Assignment opens its details`() {
        openAsk()
        tap("Group report")
        waitFor("Edit")
    }

    @Test
    fun `Clear chat asks first`() {
        openAsk()
        tap("Clear chat")
        waitFor("Clear this chat?")
        screen.onNode(hasText("Cancel") and hasAnyAncestor(isDialog())).performClick()
        assertTrue(posts().isEmpty())
        tap("Clear chat")
        server.answer(204, "")
        server.pages[CHAT] = server.page(200, NO_CHAT)
        screen.onAllNodesWithText("Clear chat")[1].performClick()
        waitFor("Try one of these:")
        assertEquals(listOf("DELETE /api/v1/assistant/messages"), posts())
    }

    @Test
    fun `offline the chat can be read but nothing sent`() {
        openAsk()
        server.disconnect()
        screen.onNodeWithContentDescription("Refresh").performClick()
        waitFor("Offline.")
        screen.onNodeWithContentDescription("Your message").assertIsNotEnabled()
        assertTrue(there("What's due this week?"))
    }

    @Test
    fun `without a connection from the start it says that the chat isn't kept`() {
        openOffline()
        screen.openFromMore("Ask")
        waitFor("The chat isn't kept on this phone. Connect to see it.")
        screen.onNodeWithContentDescription("Your message").assertIsNotEnabled()
    }

    @Test
    fun `nothing of the chat or the typed text is saved on the phone`() {
        openAsk()
        box.performTextInput("a private question")
        screen.waitForIdle()
        screen.activityRule.scenario.recreate()
        val texts = server.savedFiles.map { it.readText(Charsets.ISO_8859_1) }
        assertTrue(texts.isNotEmpty())
        assertTrue(texts.none { "private" in it || "Lab sheet 4: due" in it })
    }

    @Test
    fun `TalkBack hears who said what`() {
        openAsk()
        screen.onNodeWithContentDescription("You: What's due this week?").assertExists()
        screen.onNode(hasContentDescription("Answer: Two things are due:", substring = true)).assertExists()
        assertTrue(screen.onAllNodes(hasScrollToNodeAction()).fetchSemanticsNodes().isNotEmpty())
        screen.onNodeWithContentDescription("Your message").assertExists()
    }

    private companion object {
        const val QUESTION = "What's due this week?"
        const val PROPOSAL = "POST /api/v1/assistant/proposals"
    }
}
