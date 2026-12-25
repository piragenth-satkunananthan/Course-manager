package dev.piragenth.coursemanager.ui.notes.edit

import android.os.Looper
import android.view.KeyEvent
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.text.TextLayoutResult
import kotlin.random.Random
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** A screen tall enough to show the whole Note. */
@Config(qualifiers = "w360dp-h6000dp-mdpi")
class TallScreenTest : BlockEditorTest()

/** A phone's screen: most of a Note is off it. */
@Config(qualifiers = "w360dp-h640dp-mdpi")
class PhoneScreenTest : BlockEditorTest()

/** What a phone's screen has left while the keyboard is open. */
@Config(qualifiers = "w360dp-h300dp-mdpi")
class PhoneWithKeyboardTest : BlockEditorTest()

/** Types through the connection Compose gives to a real keyboard. */
@RunWith(RobolectricTestRunner::class)
abstract class BlockEditorTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()
    private lateinit var editor: NoteEditor

    private fun open(note: JsonObject) { editor = NoteEditor(note); compose.setContent { NoteFields(editor) } }
    private fun open(note: String) = open(notes.getValue(note))
    private fun keyboard(use: InputConnection.() -> Unit) {
        compose.waitForIdle()
        compose.runOnUiThread { checkNotNull(compose.activity.window.decorView.findFocus().onCreateInputConnection(EditorInfo())).use() }
        compose.waitForIdle()
        fieldsShowTheNote()
        cursorOnScreen()
    }
    /** Android puts a key in a queue, so text sent at the same moment would overtake it, in any app. Here the queue is emptied, but the screen isn't drawn again. */
    private fun InputConnection.press(code: Int, meta: Int = 0) {
        listOf(KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP).forEach { sendKeyEvent(KeyEvent(0, 0, it, code, 0, meta)) }
        shadowOf(Looper.getMainLooper()).idle()
    }
    private fun scrollTo(block: Block) { compose.onNode(hasScrollToIndexAction()).performScrollToIndex(editor.blocks.indexOf(block)); compose.waitForIdle() }
    private fun tap(block: Block, at: Int) {
        compose.waitForIdle()
        if (editor.list.layoutInfo.run { visibleItemsInfo.none { it.key == block.id && it.offset >= 0 && it.offset + it.size <= viewportEndOffset } }) scrollTo(block)
        compose.runOnIdle { block.focus.requestFocus() }
        keyboard { setSelection(at + 1, at + 1) }
        assertSame(block, editor.focused)
    }
    private fun tap(text: String, at: Int = text.length) = tap(editor.blocks.first { it.node.plain == text }, at)
    private fun fieldsShowTheNote() {
        assertEquals(rows(editor.doc).map { START + editor.doc.at(it).plain }, editor.blocks.map { it.field.text.toString() })
        assertEquals(rows(editor.doc), editor.blocks.map { it.path })
    }
    /** Whoever types must see it: the cursor is inside the window. */
    private fun cursorOnScreen() {
        val field = compose.onNode(isFocused()).fetchSemanticsNode()
        val text = mutableListOf<TextLayoutResult>().also { l -> compose.runOnUiThread { assertTrue(field.config[SemanticsActions.GetTextLayoutResult].action!!(l)) } }.single()
        val cursor: Rect = text.getCursorRect(editor.focused!!.field.selection.end).translate(field.positionInRoot)
        val screen = compose.onNode(hasScrollToIndexAction()).fetchSemanticsNode().boundsInRoot
        assertTrue("cursor $cursor, screen $screen", cursor.top >= screen.top - 1 && cursor.bottom <= screen.bottom + 1)
    }
    private fun undo() { compose.runOnIdle { editor.undo() }; compose.waitForIdle(); fieldsShowTheNote() }
    private fun texts() = editor.blocks.map { it.node.plain }
    private fun lines(n: Int, text: (Int) -> String = { "line $it" }) = JsonObject(mapOf("type" to JsonPrimitive("doc"), "content" to JsonArray(List(n) { paragraph(text(it)) })))
    private fun paragraph(text: String) = Json.parseToJsonElement("""{"type":"paragraph","content":[{"type":"text","text":"$text"}]}""").jsonObject
    private fun lastOnScreen() = compose.runOnIdle { editor.blocks[editor.list.layoutInfo.run { visibleItemsInfo.last { it.offset + it.size <= viewportEndOffset } }.index] }
    /** The Note with one piece of its JSON text replaced: nothing of ours decides what "only the typed part" is. */
    private fun with(note: String, old: String, new: String) = notes.getValue(note).toString().also { assertEquals(2, it.split(old).size) }.replace(old, new)
    private fun cursor() = editor.focused!!.let { it.node.plain to it.field.selection.start - 1 }

    @Test fun `opening Notes and moving about changes nothing`() {
        open("lists")
        for (b in editor.blocks.filter { it.node.isTextBlock }) { tap(b, 0); tap(b, b.node.plain.length); keyboard { performContextMenuAction(android.R.id.selectAll); setSelection(0, 0) } }
        assertSame(notes.getValue("lists"), editor.doc)
        for ((name, n) in notes) assertEquals(name, n.toString(), NoteEditor(n).doc.toString())
    }

    @Test fun `a word typed deep in a list, as a keyboard with suggestions types it`() {
        open("lists")
        tap("two one b")
        for (s in listOf(" ", " h", " he", " helo")) keyboard { setComposingText(s, 1) }
        keyboard { commitText(" hello", 1) }
        keyboard { commitText(" ", 1) }
        assertEquals(with("lists", "\"two one b\"", "\"two one b hello \""), editor.doc.toString())
        repeat(3) { keyboard { press(KeyEvent.KEYCODE_Z, KeyEvent.META_CTRL_ON) } } // the letters, the correction, the space after it
        assertEquals("two one b" to 9, cursor())
        assertSame(notes.getValue("lists"), editor.doc)
    }

    @Test fun `correcting a word keeps the bold beside it and the link's address`() {
        open("lists")
        tap("two bold")
        keyboard { setComposingRegion(5, 9); commitText("bolder", 1) }
        tap("deep link", 6)
        keyboard { setComposingRegion(6, 10); setComposingText("linnk", 1); finishComposingText() }
        val want = with("lists", "\"bold\",\"marks\"", "\"bolder\",\"marks\"").replace("\"link\",\"marks\"", "\"linnk\",\"marks\"")
        assertEquals(want, editor.doc.toString())
        tap("two bolder", 5)
        keyboard { deleteSurroundingText(1, 0) }
        keyboard { deleteSurroundingTextInCodePoints(1, 0) }
        assertEquals(want.replace("\"two \"", "\"two\"").replace("\"bolder\"", "\"older\""), editor.doc.toString())
        repeat(4) { compose.runOnIdle { editor.undo() } }
        assertSame(notes.getValue("lists"), editor.doc)
    }

    @Test fun `Enter and Backspace in lists in lists, and Undo`() {
        open("lists")
        tap("two one a", 4)
        keyboard { commitText("\n", 1) }
        assertEquals(with("lists", "\"two one a\"}]}]}", "\"two \"}]}]},{\"type\":\"listItem\",\"content\":[{\"type\":\"paragraph\",\"content\":[{\"type\":\"text\",\"text\":\"one a\"}]}]}"), editor.doc.toString())
        assertEquals("one a" to 0, cursor())
        keyboard { commitText("x", 1) }
        keyboard { deleteSurroundingText(1, 0) }
        keyboard { deleteSurroundingText(1, 0) } // at the start: out of the innermost list
        assertEquals("one a" to 0, cursor())
        assertEquals(3, editor.doc.at(editor.focused!!.path.dropLast(1)).children.size + 1)
        repeat(4) { keyboard { press(KeyEvent.KEYCODE_Z, KeyEvent.META_CTRL_ON) } }
        assertSame(notes.getValue("lists"), editor.doc)

        tap("second paragraph of first", 0) // two paragraphs of one item become one
        keyboard { press(KeyEvent.KEYCODE_DEL) }
        assertEquals("firstsecond paragraph of first" to 5, cursor())
        assertEquals(with("lists", "\"first\"}]},{\"type\":\"paragraph\",\"content\":[{\"type\":\"text\",\"text\":\"second", "\"firstsecond"), editor.doc.toString())
        keyboard { press(KeyEvent.KEYCODE_ENTER) }
        assertEquals("second paragraph of first" to 0, cursor())
        repeat(2) { compose.runOnIdle { editor.undo() } }
        compose.waitForIdle()
        fieldsShowTheNote()
        assertSame(notes.getValue("lists"), editor.doc)
    }

    @Test fun `code blocks, dividing lines and quotes`() {
        open("blocks")
        tap("no language")
        repeat(3) { keyboard { commitText("\n", 1) } } // two empty lines, then out of the code
        assertEquals("" to 0, cursor())
        keyboard { commitText("out", 1) }
        val typed = "{\"type\":\"paragraph\",\"content\":[{\"type\":\"text\",\"text\":\"out\"}]}"
        assertEquals(with("blocks", "\"no language\"}]}", "\"no language\"}]},$typed"), editor.doc.toString())
        tap("Between two lines", 0)
        keyboard { deleteSurroundingText(1, 0) } // takes the line above
        assertEquals("Between two lines" to 0, cursor())
        assertEquals(notes.getValue("blocks").toString().split("horizontalRule").size - 1, editor.doc.toString().split("horizontalRule").size)
        tap("Quoted twice", 0)
        keyboard { deleteSurroundingText(1, 0) }
        assertEquals("blockquote", editor.doc.at(editor.focused!!.path.dropLast(1)).type) // out of the inner quote only
        repeat(9) { compose.runOnIdle { editor.undo() } }
        assertSame(notes.getValue("blocks"), editor.doc)
    }

    @Test fun `after Enter at the last line on the screen the next letter goes into the new paragraph`() {
        open(lines(60))
        for (pause in listOf(true, false)) {
            compose.runOnIdle { editor.list.requestScrollToItem(0) }
            val block = lastOnScreen().let { if (editor.blocks.indexOf(it) == 59) editor.blocks[40] else it }
            val (i, text) = editor.blocks.indexOf(block) to block.node.plain
            tap(block, text.length - 1)
            if (pause) { keyboard { commitText("\n", 1) }; keyboard { commitText("X", 1) } }
            else keyboard { commitText("\n", 1); commitText("X", 1) } // the keyboard doesn't wait for the screen
            assertEquals(listOf(text.dropLast(1), "X${text.last()}"), texts().subList(i, i + 2))
            undo(); undo()
            assertEquals(lines(60), editor.doc)
        }
        tap(lastOnScreen(), 0)
        val at = editor.blocks.indexOf(editor.focused)
        repeat(25) { keyboard { press(KeyEvent.KEYCODE_ENTER); commitText("n$it", 1) } } // far past the edge
        assertEquals(List(25) { "n$it" }, texts().subList(at + 1, at + 26).map { it.removeSuffix("line $at") })
    }

    @Test fun `the cursor stays in sight when nothing is typed after Enter`() {
        open(lines(60))
        tap(lastOnScreen(), 0)
        val at = editor.blocks.indexOf(editor.focused)
        repeat(30) { keyboard { commitText("\n", 1) } } // the cursor stays at the start of its field, only the field moves
        assertEquals(List(30) { "" } + "line $at", texts().subList(at, at + 31))
        repeat(30) { keyboard { deleteSurroundingText(1, 0) } }
        assertEquals(lines(60), editor.doc)
    }

    @Test fun `Backspace into a paragraph above the screen`() {
        open(lines(60))
        compose.runOnIdle { editor.list.requestScrollToItem(30) }
        compose.waitForIdle()
        tap(editor.blocks[30], 0)
        keyboard { deleteSurroundingText(1, 0); commitText("X", 1) }
        keyboard { commitText("Y", 1) }
        assertEquals(listOf("line 28", "line 29XYline 30", "line 31"), texts().subList(28, 31))
        repeat(10) { keyboard { press(KeyEvent.KEYCODE_DEL) } } // nine characters, then the start of the line
        keyboard { commitText("Z", 1) }
        assertEquals(listOf("line 27", "line 28Zline 30", "line 31"), texts().subList(27, 30))
    }

    @Test fun `many lines pasted at the last line on the screen, and one Undo`() {
        for (n in listOf(3, 150)) {
            if (n == 3) open(lines(60)) else { undo(); undo(); assertEquals(lines(60), editor.doc) }
            tap(lastOnScreen(), 4)
            val i = editor.blocks.indexOf(editor.focused)
            val (left, right) = texts()[i].let { it.take(4) to it.drop(4) }
            keyboard { commitText(List(n) { "pasted $it" }.joinToString("\n"), 1); commitText("X", 1) }
            assertEquals(listOf("${left}pasted 0") + List(n - 2) { "pasted ${it + 1}" } + "pasted ${n - 1}X$right", texts().subList(i, i + n))
            assertEquals(59 + n, texts().size)
        }
    }

    @Test fun `Undo of something far off the screen takes the cursor there`() {
        open(lines(200))
        tap(editor.blocks[1], 4)
        keyboard { press(KeyEvent.KEYCODE_ENTER) }
        tap(editor.blocks[192], 3)
        undo()
        keyboard { commitText("X", 1) }
        assertEquals("lineX 1", texts()[1])
        tap(editor.blocks[190], 0)
        keyboard { press(KeyEvent.KEYCODE_DEL) } // and from the top to the bottom
        tap(editor.blocks[0], 2)
        undo()
        keyboard { commitText("Y", 1) }
        assertEquals(listOf("line 189", "Yline 190"), texts().subList(189, 191))
        undo(); undo()
        assertEquals(lines(200), editor.doc)
    }

    @Test fun `typing after a finger has scrolled far away`() {
        open(lines(200))
        tap(editor.blocks[2], 6)
        scrollTo(editor.blocks[190])
        keyboard { commitText("X", 1) }
        assertEquals("line 2X", texts()[2])
        scrollTo(editor.blocks[190])
        keyboard { press(KeyEvent.KEYCODE_ENTER); commitText("Z", 1) }
        assertEquals(listOf("line 2X", "Z", "line 3"), texts().subList(2, 5))
    }

    @Test fun `paragraphs longer than the screen`() {
        val long = List(400) { "word$it" }.joinToString(" ")
        open(lines(6) { long })
        tap(editor.blocks[2], long.length - 7)
        keyboard { commitText("\n", 1); commitText("X", 1) }
        assertEquals(listOf(long.dropLast(7), "X" + long.takeLast(7)), texts().subList(2, 4))
        keyboard { setSelection(1, 1) }
        keyboard { deleteSurroundingText(1, 0); commitText("Y", 1) }
        assertEquals(long.dropLast(7) + "YX" + long.takeLast(7), texts()[2])
        tap(editor.blocks[4], 0)
        keyboard { press(KeyEvent.KEYCODE_DEL); commitText("Z", 1) }
        assertEquals("${long}Z$long", texts()[3])
    }

    @Test fun `Enter near the end of a Note of 300 KB`() {
        open(big)
        val i = editor.blocks.indexOfLast { it.node.plain == "After" }
        tap(editor.blocks[i], 2)
        val times = List(20) {
            var took = 0L
            keyboard { val start = System.nanoTime(); commitText("\n", 1); took = System.nanoTime() - start; commitText("X", 1) }
            took / 1_000_000
        }
        assertEquals(List(19) { "X" } + "Xter", texts().subList(i + 1, i + 21))
        println("Enter among ${editor.blocks.size} blocks: ${times.sorted()[10]} ms, without drawing")
    }

    @Test fun `Undo while no field has the cursor`() {
        editor = NoteEditor(lines(200))
        val title = FocusRequester()
        compose.setContent { Column { BasicTextField(rememberTextFieldState("Title"), Modifier.focusRequester(title)); NoteFields(editor) } }
        tap(editor.blocks[1], 4)
        keyboard { press(KeyEvent.KEYCODE_ENTER) }
        scrollTo(editor.blocks[150])
        compose.runOnIdle { title.requestFocus() }
        compose.waitForIdle()
        assertEquals(null, editor.focused)
        undo()
        keyboard { commitText("X", 1) }
        assertEquals("lineX 1", texts()[1])
    }

    @Test fun `the letter after Enter in bold text is bold, and after a link it isn't one`() {
        open("styles")
        tap("bold firstbold and italicfour at onceitalic last", 5)
        keyboard { press(KeyEvent.KEYCODE_ENTER); commitText("X", 1) }
        assertEquals("""{"type":"text","text":"Xfirst","marks":[{"type":"bold"}]}""", editor.focused!!.node.children[0].toString())
        tap("one linknext link")
        keyboard { press(KeyEvent.KEYCODE_ENTER); commitText("X", 1) }
        assertEquals("""[{"type":"text","text":"X"}]""", editor.focused!!.node["content"].toString())
        tap("Xfirstbold and italicfour at onceitalic last")
        keyboard { press(KeyEvent.KEYCODE_ENTER) }
        keyboard { setComposingText("n", 1); setComposingText("ne", 1); commitText("new ", 1) }
        assertEquals("""[{"type":"text","text":"new ","marks":[{"type":"italic"}]}]""", editor.focused!!.node["content"].toString())
    }

    @Test fun `two lines pasted into bold text in a list item`() {
        open("lists")
        tap("two bold", 6)
        keyboard { commitText("one\ntwo", 1) }
        val bold = "\"marks\":[{\"type\":\"bold\"}]"
        assertEquals(
            with("lists", "{\"type\":\"text\",\"text\":\"bold\",$bold}]}", "{\"type\":\"text\",\"text\":\"boone\",$bold}]}]},{\"type\":\"listItem\",\"content\":[{\"type\":\"paragraph\",\"content\":[{\"type\":\"text\",\"text\":\"twold\",$bold}]}"),
            editor.doc.toString(),
        )
        assertEquals("twold" to 3, cursor())
        undo()
        assertSame(notes.getValue("lists"), editor.doc)
    }

    @Test fun `typing over a selection`() {
        open("lists")
        tap("two bold", 0)
        keyboard { setSelection(3, 7); commitText("X", 1) } // "o bo": the new letter takes the style the selection starts with
        assertEquals(with("lists", "\"two \"", "\"twX\"").replace("\"bold\",\"marks\"", "\"ld\",\"marks\""), editor.doc.toString())
        undo()
        tap("two bold", 0)
        keyboard { setSelection(6, 8); commitText("X", 1) }
        assertEquals(with("lists", "\"bold\",\"marks\"", "\"bXd\",\"marks\""), editor.doc.toString())
        undo()
        tap("two bold", 0)
        keyboard { setSelection(5, 9); commitText("X", 1) } // all of the bold, with plain text before it
        assertEquals(with("lists", "\"bold\",\"marks\"", "\"X\",\"marks\""), editor.doc.toString())
        undo()
        tap("deep link", 0)
        keyboard { setSelection(0, 10); commitText("", 1) } // everything, the invisible character too
        assertEquals("" to 0, cursor())
        undo()
        assertSame(notes.getValue("lists"), editor.doc)
    }

    @Test fun `an emoji is deleted or replaced whole`() {
        open(lines(1) { "a👍b" })
        tap("a👍b", 3)
        keyboard { deleteSurroundingText(1, 0) } // half of it
        assertEquals(lines(1) { "ab" }, editor.doc)
        assertEquals("ab" to 1, cursor())
        undo()
        tap("a👍b", 1)
        keyboard { deleteSurroundingText(0, 1) } // the other half
        assertEquals(lines(1) { "ab" }, editor.doc)
        undo()
        tap("a👍b", 3)
        keyboard { setComposingRegion(2, 4); commitText("👎", 1) } // both start with the same half
        assertEquals(lines(1) { "a👎b" }, editor.doc)
        keyboard { commitText("👍", 1) }
        assertEquals(lines(1) { "a👎👍b" }, editor.doc)
    }

    @Test fun `a Note the website would never make is shown and can't be changed`() {
        val odd = notes.filterValues { !canEdit(it) }
        assertEquals(setOf("item outside a list", "loose text in an item", "paragraph in a paragraph", "loose text in a quote", "item starting with a list", "empty list", "text in a list"), odd.keys)
        editor = NoteEditor(notes.getValue("empty"))
        val shown = mutableStateOf(editor)
        compose.setContent { key(shown.value) { NoteFields(shown.value) } }
        for ((name, n) in odd) {
            editor = NoteEditor(n)
            shown.value = editor
            compose.waitForIdle()
            for (b in editor.blocks.filter { it.node.isTextBlock }) {
                compose.runOnIdle { b.focus.requestFocus() }
                compose.waitForIdle()
                compose.runOnUiThread { compose.activity.window.decorView.findFocus()?.onCreateInputConnection(EditorInfo())?.run { commitText("x", 1); press(KeyEvent.KEYCODE_ENTER); press(KeyEvent.KEYCODE_DEL); deleteSurroundingText(1, 0) } }
                compose.waitForIdle()
            }
            assertSame(name, n, editor.doc)
            fieldsShowTheNote()
        }
    }

    /** What must be in the Note after each key is worked out here from Tree.kt (compared with the website), never from the editor. */
    @Test fun `hundreds of keys anywhere, each followed by a letter, and every one of them undone`() {
        var keys = 0
        editor = NoteEditor(notes.getValue("empty"))
        val shown = mutableStateOf(editor)
        compose.setContent { key(shown.value) { NoteFields(shown.value) } }
        for ((name, n) in notes.filterValues(::canEdit)) {
            editor = NoteEditor(n)
            shown.value = editor
            compose.waitForIdle()
            val random = Random(7)
            repeat(80) {
                val block = editor.blocks.filter { it.node.isTextBlock }.random(random)
                val at = if (random.nextInt(3) == 0) 0 else block.node.plain.places().random(random)
                tap(block, at)
                val (before, path) = editor.doc to block.path
                fun typed(text: String, then: (Step) -> Step = { it }) = then(type(before, path, at, at, text))
                fun back(chars: Int) = if (at == 0) backspace(before, path) ?: Step(before, path, 0) else type(before, path, at - chars, at, "")
                val one = if (at > 0) Character.charCount(block.node.plain.codePointBefore(at)) else 0
                val emoji = if (at > 0 && block.node.plain.take(at).endsWith("👩‍🔬")) 5 else if (at > 0 && block.node.plain.take(at).endsWith("👍🏽")) 4 else one // the Backspace key takes a joined emoji whole
                val (press, want) = when (random.nextInt(8)) {
                    0 -> pair({ commitText("new", 1) }, typed("new"))
                    1 -> pair({ setComposingText("n", 1); setComposingText("ne", 1); commitText("new ", 1) }, typed("new "))
                    2 -> pair({ commitText("\n", 1) }, enter(before, path, at))
                    3 -> pair({ press(KeyEvent.KEYCODE_ENTER) }, enter(before, path, at))
                    4 -> pair({ commitText("two\nlines", 1) }, typed("two") { enter(it.doc, it.path, it.at) }.let { type(it.doc, it.path, it.at, it.at, "lines", it.style) })
                    5 -> pair({ setComposingText("half", 1); finishComposingText(); commitText("\n", 1) }, typed("half") { enter(it.doc, it.path, it.at) })
                    6 -> pair({ deleteSurroundingText(1, 0) }, back(one))
                    else -> pair({ press(KeyEvent.KEYCODE_DEL) }, back(emoji))
                }
                val what = "$name, key $it, block $path at $at"
                if (random.nextBoolean()) {
                    keyboard(press)
                    assertEquals(what, want.doc.toString(), editor.doc.toString())
                    assertEquals(what, want.path to want.at, editor.focused!!.let { it.path to it.field.selection.start - 1 })
                    keyboard { commitText("z", 1) }
                } else keyboard { press(); commitText("z", 1) } // without a pause
                assertEquals("$what, then z", type(want.doc, want.path, want.at, want.at, "z", want.style).doc.toString(), editor.doc.toString())
                keys += 2
            }
            repeat(400) { compose.runOnUiThread { editor.undo() } }
            compose.waitForIdle()
            fieldsShowTheNote()
            assertSame(name, n, editor.doc)
        }
        println("$keys keys through the keyboard connection, all as expected and undone")
    }
    private fun pair(press: InputConnection.() -> Unit, want: Step) = press to want
}
