// The editor: each text block is a field of its own. The fields only show the Note and report what was typed; the Note
// itself is the tree (Tree.kt), so saving never reads anything back out of a field.
package note

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.OutputTransformation
import androidx.compose.foundation.text.input.TextFieldBuffer
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * An invisible character at the start of every field. A keyboard's Backspace at the start of a field changes nothing, so
 * nobody would hear of it; with this, it deletes a character we can miss.
 */
const val START = "\u200B"

class Block(val id: Int, path: Path, node: JsonObject) {
    var path by mutableStateOf(path)
    var node by mutableStateOf(node)
    val focus = FocusRequester()
    val view = BringIntoViewRequester()
    var layout: () -> TextLayoutResult? = { null }
    val field = TextFieldState(START + node.plain, TextRange(1))
}

class NoteEditor(loaded: JsonObject) {
    var doc = loaded
        private set
    var blocks by mutableStateOf(emptyList<Block>())
        private set
    var focused: Block? by mutableStateOf(null)
    /** The block an Undo went to while no field had the cursor. Every other move keeps the field that has it, see [show]. */
    var needsFocus: Block? by mutableStateOf(null)
    /** The block a key moved the cursor to: a new pair each time, so the same block again counts. */
    var moved: Pair<Block, Any>? by mutableStateOf(null)
        private set
    val list = LazyListState()
    /** The Note has a shape the website's editor would never make: shown, never changed. */
    val readOnly = !canEdit(loaded)
    private var ids = 0
    private val undo = ArrayDeque<Triple<JsonObject, Path, Int>>()
    private var lastTyped: Pair<Block, Int>? = null // where the next letter still belongs to the same Undo
    private var styleHere: Triple<Block, Int, JsonElement>? = null // after Enter in bold text the next letter is bold too

    init { show(loaded) }

    /** The field has changed from its block's text to [new]. Compose calls this before the change is final, so it can still be another one. */
    fun changed(block: Block, buffer: TextFieldBuffer) {
        val old = START + block.node.plain
        val new = buffer.asCharSequence().toString()
        if (new == old) { // only the cursor moved: keep it behind the invisible character
            styleHere = styleHere?.takeIf { it.first === block && buffer.selection == TextRange(it.second + 1) }
            if (buffer.selection.min == 0) buffer.selection = TextRange(maxOf(1, buffer.selection.start), maxOf(1, buffer.selection.end))
            return
        }
        // What was typed: a keyboard often replaces the whole word, so only the part that differs counts, ending at the cursor if it can
        val cursor = buffer.selection.end
        val most = minOf(old.length, new.length)
        var tail = 0
        while (tail < most && tail < new.length - cursor && old[old.length - 1 - tail] == new[new.length - 1 - tail]) tail++
        var head = 0
        while (head < most - tail && old[head] == new[head]) head++
        while (tail < most - head && old[old.length - 1 - tail] == new[new.length - 1 - tail]) tail++
        // Never half an emoji, neither left in the Note nor put into it
        if (head > 0 && old[head - 1].isHighSurrogate() && head < old.length) head--
        if (tail > 0 && old[old.length - tail].isLowSurrogate() && tail < old.length) tail--
        head = minOf(head, new.length - tail)
        val (to, text) = old.length - tail to new.substring(head, new.length - tail).replace(START, "").withoutHalves()

        val from = maxOf(head - 1, 0)
        val style = styleHere?.takeIf { it.first === block && it.second == from && to - 1 == from }?.third
        styleHere = null
        if (head == 0 && to == 1 && text.isEmpty()) { // Backspace took only the invisible character
            change(backspace(doc, block.path) ?: Step(doc, block.path, 0), block, buffer)
        } else if (head > 0 && "\n" !in text) {
            if (lastTyped != block to from || to > head || text.isEmpty()) remember(Step(doc, block.path, to - 1))
            doc = type(doc, block.path, from, to - 1, text, style).doc
            block.node = doc.at(block.path)
            if (new != START + block.node.plain) { // the keyboard took half an emoji
                buffer.replace(0, buffer.length, START + block.node.plain)
                buffer.selection = TextRange(from + text.length + 1)
            }
            lastTyped = (block to from + text.length).takeIf { text.isNotEmpty() }
        } else { // Enter, or several lines pasted
            var step = type(doc, block.path, from, to - 1, "")
            text.split("\n").forEachIndexed { i, line ->
                if (i > 0) step = enter(step.doc, step.path, step.at)
                if (line.isNotEmpty()) step = type(step.doc, step.path, step.at, step.at, line, if (i == 0) style else step.style)
            }
            change(step, block, buffer)
        }
    }

    fun undo() {
        val (doc, path, at) = undo.removeLastOrNull() ?: return
        lastTyped = null
        styleHere = null
        this.doc = doc
        show(doc, Step(doc, path, at))
    }

    private fun remember(before: Step) = undo.addLast(Triple(before.doc, before.path, before.at))

    private fun change(step: Step, editing: Block, buffer: TextFieldBuffer) {
        if (step.doc !== doc) remember(Step(doc, editing.path, (buffer.originalSelection.end - 1).coerceAtLeast(0)))
        lastTyped = null
        doc = step.doc
        show(doc, step, editing, buffer)
    }

    /**
     * Gives the tree's blocks to the fields. A block that is the same as before keeps its field, and the field that has the
     * cursor becomes the field of the block the cursor goes to. So the focus never moves between fields: there is no moment
     * in which the next letter could land in the old paragraph, and the keyboard stays connected.
     */
    private fun show(doc: JsonObject, cursor: Step? = null, editing: Block? = null, buffer: TextFieldBuffer? = null) {
        val new = rows(doc).map { it to doc.at(it) }
        val old = blocks
        val head = old.zip(new).takeWhile { (o, n) -> o.node == n.second }.size
        val tail = old.drop(head).asReversed().zip(new.drop(head).asReversed()).takeWhile { (o, n) -> o.node == n.second }.size
        val between = old.subList(head, old.size - tail)
        val fields = new.indices.map { i -> if (i < head) old[i] else if (i >= new.size - tail) old[old.size - (new.size - i)] else between.getOrNull(i - head) }.toMutableList()
        val target = cursor?.let { c -> new.indexOfFirst { it.first == c.path } } ?: -1
        val holder = editing ?: focused?.takeIf { it in old }
        if (target >= 0 && holder != null) {
            val was = fields.indexOf(holder)
            if (was >= 0) fields[was] = fields[target]
            fields[target] = holder
        }
        blocks = new.mapIndexed { i, (path, node) -> (fields[i] ?: Block(ids++, path, node)).also { it.path = path; it.node = node } }
        // The field being edited can only be changed through the change it is in the middle of
        if (editing != null && buffer != null) buffer.replace(0, buffer.length, START + editing.node.plain)
        for (b in blocks) if (b !== editing && b.field.text.toString() != START + b.node.plain) b.field.edit { replace(0, length, START + b.node.plain) }
        if (cursor == null) return
        val block = blocks[target]
        if (block === editing) buffer!!.selection = TextRange(cursor.at + 1) else block.field.edit { selection = TextRange(cursor.at + 1) }
        styleHere = cursor.style?.let { Triple(block, cursor.at, it) }
        moved = block to Any()
        if (holder == null) needsFocus = block
        // The list would follow the field at its top. It has to stay where it is, or go to the cursor if that is off the screen
        if (list.layoutInfo.visibleItemsInfo.any { it.index == target }) list.requestScrollToItem(list.firstVisibleItemIndex, list.firstVisibleItemScrollOffset)
        else list.requestScrollToItem(target, -list.layoutInfo.viewportSize.height * 2 / 3)
    }
}

/** Without the halves of an emoji whose other half is missing. */
private fun String.withoutHalves() = filterIndexed { i, c -> if (c.isHighSurrogate()) getOrNull(i + 1)?.isLowSurrogate() == true else !c.isLowSurrogate() || getOrNull(i - 1)?.isHighSurrogate() == true }

@Composable
fun NoteEditorScreen(editor: NoteEditor) {
    LaunchedEffect(editor.needsFocus) {
        val block = editor.needsFocus ?: return@LaunchedEffect
        withFrameNanos {} // the list has gone there by now
        block.focus.requestFocus()
        editor.needsFocus = null
    }
    LaunchedEffect(editor.moved) {
        val block = editor.moved?.first ?: return@LaunchedEffect
        withFrameNanos {}
        // The field does this itself only when its cursor has moved within it, not when the field has moved
        block.layout()?.let { block.view.bringIntoView(it.getCursorRect(minOf(block.field.selection.end, it.layoutInput.text.length))) }
    }
    LazyColumn(
        // The fields' own Undo knows neither the styles nor the other blocks
        Modifier.onPreviewKeyEvent { e -> (e.isCtrlPressed && e.key == Key.Z).also { if (it && e.type == KeyEventType.KeyDown) editor.undo() } },
        editor.list,
    ) { items(editor.blocks, key = { it.id }) { BlockField(editor, it) } }
}

@Composable
private fun BlockField(editor: NoteEditor, block: Block) {
    val parents = remember(block.path, block.node) { (1 until block.path.size).map { editor.doc.at(block.path.take(it)) } }
    val item = parents.indexOfLast { it.type == "listItem" }
    Row(Modifier.fillMaxWidth().padding(start = (16 * parents.count { it.type == "listItem" || it.type == "blockquote" }).dp)) {
        if (item > 0 && block.path.drop(item + 1).all { it == 0 }) Text(if (parents[item - 1].type == "orderedList") "${block.path[item] + 1}. " else "• ")
        when {
            block.node.isTextBlock -> BasicTextField(
                state = block.field,
                readOnly = editor.readOnly,
                onTextLayout = { block.layout = it },
                modifier = Modifier.weight(1f).testTag("block").bringIntoViewRequester(block.view).focusRequester(block.focus).onFocusChanged { if (it.isFocused) editor.focused = block else if (editor.focused === block) editor.focused = null },
                textStyle = when (block.node.type) {
                    "heading" -> TextStyle(fontSize = 22.sp, fontWeight = FontWeight.Bold)
                    "codeBlock" -> TextStyle(fontFamily = FontFamily.Monospace)
                    else -> TextStyle(fontSize = 16.sp)
                },
                inputTransformation = remember(block) { InputTransformation { editor.changed(block, this) } },
                outputTransformation = remember(block) { OutputTransformation { showStyles(block.node) } },
            )
            block.node.type == "horizontalRule" -> HorizontalDivider()
            else -> Text(block.node.children.joinToString("") { it.plain }.ifEmpty { "Something only the website can show" })
        }
    }
}

private fun TextFieldBuffer.showStyles(node: JsonObject) {
    var at = START.length
    for (n in node.children) {
        val end = at + n.plain.length
        for (m in (n["marks"] as? JsonArray).orEmpty()) if (end <= length) addStyle(LOOKS.getValue((m as JsonObject).type), at, end)
        at = end
    }
}

val LOOKS = mapOf(
    "bold" to SpanStyle(fontWeight = FontWeight.Bold),
    "italic" to SpanStyle(fontStyle = FontStyle.Italic),
    "strike" to SpanStyle(textDecoration = TextDecoration.LineThrough),
    "underline" to SpanStyle(textDecoration = TextDecoration.Underline),
    "code" to SpanStyle(fontFamily = FontFamily.Monospace),
    "link" to SpanStyle(color = Color.Blue),
)
