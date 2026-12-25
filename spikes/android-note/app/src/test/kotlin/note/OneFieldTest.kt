package note

import androidx.activity.ComponentActivity
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInputSelection
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.text.TextRange
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

private fun note(vararg blocks: String) = Json.parseToJsonElement("""{"type":"doc","content":[${blocks.joinToString(",")}]}""").jsonObject
private fun t(text: String, marks: String = "") = """{"type":"text","text":"$text"${if (marks.isEmpty()) "" else ""","marks":[$marks]"""}}"""
private fun b(type: String, vararg content: String, attrs: String = "") = """{"type":"$type"${if (attrs.isEmpty()) "" else ""","attrs":{$attrs}"""}${if (content.isEmpty()) "" else ""","content":[${content.joinToString(",")}]"""}}"""
private fun p(vararg c: String) = b("paragraph", *c)
private fun li(vararg c: String) = b("listItem", *c)

private val SMALL = mapOf(
    "plain paragraphs" to note(p(t("a")), p(), p(t("b"))),
    "bold, italic, struck, underlined, code" to note(p(t("a", """{"type":"bold"}"""), t("b", """{"type":"italic"}"""), t("c", """{"type":"strike"}"""), t("d", """{"type":"underline"}"""), t("e", """{"type":"code"}"""))),
    "headings" to note(b("heading", t("a"), attrs = """"level":2"""), b("heading", t("b"), attrs = """"level":3""")),
    "line break in a paragraph" to note(p(t("a"), """{"type":"hardBreak"}""", t("b"))),
    "simple list" to note(b("bulletList", li(p(t("a"))), li(p(t("b"))))),
    "list in a list" to note(b("bulletList", li(p(t("a")), b("orderedList", li(p(t("b"))))), li(p(t("c"))))),
    "dividing line" to note(p(t("a")), b("horizontalRule"), p(t("b"))),
    "code block" to note(b("codeBlock", t("a\\nb"))),
    "link" to note(p(t("a", """{"type":"link","attrs":{"href":"https://example.com"}}"""))),
    "code block's language" to note(b("codeBlock", t("a"), attrs = """"language":"sql"""")),
    "empty heading" to note(b("heading", attrs = """"level":2"""), p()),
    "empty code block" to note(b("codeBlock"), p()),
    "quote" to note(b("blockquote", p(t("a")))),
    "two lists of one kind in a row" to note(b("bulletList", li(p(t("a")))), b("bulletList", li(p(t("b"))))),
    "item with an empty second paragraph" to note(b("bulletList", li(p(t("a")), p()))),
    "a typed line that looks like a dividing line" to note(p(t("———"))),
)

@RunWith(RobolectricTestRunner::class)
class OneFieldTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    @Test fun `one formatted field cannot hold a Note`() {
        val lost = SMALL.filter { (_, n) -> save(load(n)) != n }.keys
        println("One field, nothing typed. Kept: ${SMALL.keys - lost}\n  Lost or changed: $lost")
        assertEquals(setOf("link", "code block's language", "empty heading", "empty code block", "quote", "two lists of one kind in a row", "item with an empty second paragraph", "a typed line that looks like a dividing line"), lost)
        assertEquals(notes.filterValues(::canEdit).keys - "empty", notes.filterValues(::canEdit).filter { (_, n) -> save(load(n)) != n }.keys)
    }

    @OptIn(ExperimentalTestApi::class, ExperimentalFoundationApi::class)
    @Test fun `the field's own Undo brings back the letters without their style`() {
        val note = SMALL.getValue("bold, italic, struck, underlined, code")
        val state = load(note)
        compose.setContent { BasicTextField(state) }
        val field = compose.onNode(hasSetTextAction())
        field.performSemanticsAction(SemanticsActions.RequestFocus)
        field.performTextInputSelection(TextRange(1))
        field.performKeyInput { pressKey(Key.Backspace) }
        compose.runOnIdle { assertEquals("bcde", state.text.toString()); state.undoState.undo() }
        compose.waitForIdle()
        assertEquals("abcde", state.text.toString())
        assertEquals(note(p(t("a"), *note.children[0].children.drop(1).map { it.toString() }.toTypedArray())), save(state))
    }
}
