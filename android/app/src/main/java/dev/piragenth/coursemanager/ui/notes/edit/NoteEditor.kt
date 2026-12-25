// The editor: each text block is a field of its own. The fields only show the Note and report what was typed; the Note
// itself is the tree (NoteTree.kt), so saving never reads anything back out of a field.
package dev.piragenth.coursemanager.ui.notes.edit

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.text.input.TextFieldBuffer
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * An invisible character at the start of every field. A keyboard's Backspace at the start of a field changes nothing, so
 * nobody would hear of it; with this, it deletes a character we can miss.
 */
const val START = "\u200B"

private const val MOST_UNDO = 500

class Block(val id: Int, path: Path, node: JsonObject) {
    var path by mutableStateOf(path)
    var node by mutableStateOf(node)
    val focus = FocusRequester()
    val view = BringIntoViewRequester()
    var layout: () -> TextLayoutResult? = { null }
    val field = TextFieldState(START + node.plain, TextRange(1))
}

class NoteEditor(loaded: JsonObject) {
    /** Hears of every change of the Note. */
    var onChange: () -> Unit = {}

    var doc by mutableStateOf(loaded)
        private set

    /** How many rows of [list] stand above the Note. */
    var above = 0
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
    var canUndo by mutableStateOf(false)
        private set
    private var lastTyped: Pair<Block, Int>? = null // where the next letter still belongs to the same Undo
    // After Enter in bold text the next letter is bold too, and after a button without a selection
    private var styleHere by mutableStateOf<Triple<Block, Int, JsonElement>?>(null)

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
            onChange()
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
        canUndo = undo.isNotEmpty()
        onChange()
    }

    private fun remember(before: Step) {
        undo.addLast(Triple(before.doc, before.path, before.at))
        if (undo.size > MOST_UNDO) undo.removeFirst()
        canUndo = true
    }

    private fun change(step: Step, editing: Block, buffer: TextFieldBuffer) {
        if (step.doc !== doc) remember(Step(doc, editing.path, (buffer.originalSelection.end - 1).coerceAtLeast(0)))
        lastTyped = null
        doc = step.doc
        show(doc, step, editing, buffer)
        onChange()
    }

    /** What the buttons work on: the block with the cursor, and what is selected in it. */
    class Place(val block: Block, val from: Int, val to: Int)

    val place: Place? get() = focused?.takeIf { !readOnly && it in blocks && it.node.isTextBlock }?.let { b ->
        val selected = b.field.selection
        Place(b, maxOf(selected.min - 1, 0), maxOf(selected.max - 1, 0))
    }

    fun isMarked(at: Place, type: String) = if (at.from < at.to) isMarked(doc, at.block.path, at.from, at.to, type) else (stylesAt(at) as List<*>).any { (it as JsonObject).type == type }

    private fun stylesAt(at: Place): List<JsonObject> =
        styleHere?.takeIf { it.first === at.block && it.second == at.from }?.let { s -> (s.third as JsonArray).map { it as JsonObject } } ?: stylesAt(doc, at.block.path, at.from)

    /** Bold or italic, on or off: what is selected, or else what is typed next. */
    fun toggle(type: String) {
        val at = place ?: return
        val path = at.block.path
        when {
            at.block.node.type == "codeBlock" -> Unit
            at.from == at.to -> styleHere = Triple(at.block, at.from, toggled(stylesAt(at), type))
            isMarked(at, type) -> press(unstyle(doc, path, at.from, at.to, type), at)
            else -> press(style(doc, path, at.from, at.to, mark(type)), at)
        }
    }

    fun toggleHeading() = place?.let { press(Step(heading(doc, it.block.path), it.block.path, it.from, to = it.to), it) }

    fun toggleCode() = place?.let { press(Step(code(doc, it.block.path), it.block.path, it.from, to = it.to), it) }

    fun toggleList() = place?.let { at ->
        val (new, path) = bullets(doc, at.block.path)
        press(Step(new, path, at.from, to = at.to), at)
    }

    fun linkAt(at: Place) = linkAt(doc, at.block.path, at.to)

    /** A link on what is selected at [at], or on the link that is there; else the address itself is written. Empty: no link. */
    fun link(at: Place, href: String) {
        if (at.block !in blocks) return
        val path = at.block.path
        val old = linkAt(at)
        val (from, to) = if (at.from < at.to) at.from to at.to else old?.let { it.first to it.second } ?: (at.from to at.from)
        press(
            when {
                href.isEmpty() -> if (from == to) return else unstyle(doc, path, from, to, "link").copy(at = at.to, to = at.to)
                from == to -> type(doc, path, from, from, href, JsonArray(listOf(link(href))))
                else -> style(doc, path, from, to, link(href)).copy(at = at.to, to = at.to)
            },
            at,
        )
    }

    private fun press(step: Step, at: Place) {
        if (step.doc == doc) return
        remember(Step(doc, at.block.path, at.to))
        lastTyped = null
        styleHere = null
        doc = step.doc
        show(doc, step)
        onChange()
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
        val selected = TextRange(cursor.at + 1, cursor.to + 1)
        if (block === editing) buffer!!.selection = selected else block.field.edit { selection = selected }
        styleHere = cursor.style?.let { Triple(block, cursor.at, it) }
        moved = block to Any()
        if (holder == null) needsFocus = block
        // The list would follow the field at its top. It has to stay where it is, or go to the cursor if that is off the screen
        if (list.layoutInfo.visibleItemsInfo.any { it.index == target + above }) list.requestScrollToItem(list.firstVisibleItemIndex, list.firstVisibleItemScrollOffset)
        else list.requestScrollToItem(target + above, -list.layoutInfo.viewportSize.height * 2 / 3)
    }
}

/** Without the halves of an emoji whose other half is missing. */
private fun String.withoutHalves() = filterIndexed { i, c -> if (c.isHighSurrogate()) getOrNull(i + 1)?.isLowSurrogate() == true else !c.isLowSurrogate() || getOrNull(i - 1)?.isHighSurrogate() == true }
