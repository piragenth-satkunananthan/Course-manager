package dev.piragenth.coursemanager.ui.notes

import java.text.BreakIterator
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull

/** Some text in one style. [href] is where it leads. */
data class Run(val text: String, val marks: Set<String> = emptySet(), val href: String? = null)

/** What stands to the left of a row, from the outside in. */
sealed interface Side {
    data object Quote : Side

    /** Of a list. [marker], "•" or "2.", is only beside an item's first row. [digits]: how wide the list's numbers are. */
    data class Item(val marker: String?, val digits: Int) : Side
}

enum class RowKind { Text, Heading2, Heading3, Code, Rule, Unknown }

/**
 * A Note can be 512 KB, so it is shown as rows of a lazy list. Long text is several rows: [starts] and [ends] say which is
 * the first and the last of its block. [gap]: a new block of the Note begins here.
 */
data class NoteRow(
    val kind: RowKind,
    val runs: List<Run>,
    val sides: List<Side>,
    val gap: Boolean,
    val starts: Boolean = true,
    val ends: Boolean = true,
)

/**
 * A Note's body (Tiptap JSON) as rows. The server checks which blocks there are and not how they stand in one another, so
 * nothing is taken for granted here. A block this version doesn't know shows its words, or says that something is missing.
 */
fun noteRows(body: JsonElement): List<NoteRow> = Rows().apply { block(body); flush() }.rows

/** Nothing but blank lines. */
fun List<NoteRow>.isEmptyNote() = all { it.kind == RowKind.Text && it.runs.isEmpty() && it.sides.isEmpty() }

private const val LONGEST = 2000
private val LINK = Regex("(https?://|mailto:).*", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))

private class Rows {
    val rows = mutableListOf<NoteRow>()
    private val line = mutableListOf<Run>()
    private val sides = ArrayDeque<Side>()
    private var gap = false

    fun block(node: JsonElement) {
        if (node !is JsonObject) return
        when (node.word("type")) {
            "text" -> text(node)
            "hardBreak" -> add(Run("\n"))
            "doc" -> node.children.forEachIndexed { i, child ->
                flush()
                gap = i > 0
                block(child)
            }
            "paragraph" -> line(node, RowKind.Text)
            "heading" -> line(node, if ((node.attribute("level")?.intOrNull ?: 2) <= 2) RowKind.Heading2 else RowKind.Heading3)
            "codeBlock" -> {
                flush()
                val code = buildString { words(node) }
                if (code.isNotEmpty()) line += Run(code)
                flush(RowKind.Code, evenIfEmpty = true)
            }
            "blockquote" -> inside(Side.Quote) { node.children.forEach(::block) }
            "bulletList" -> list(node) { "•" }
            "orderedList" -> list(node) { "${it + 1}." }
            "horizontalRule" -> {
                flush()
                row(RowKind.Rule, emptyList())
            }
            "listItem" -> { // outside a list
                flush()
                node.children.forEach(::block)
                flush()
            }
            else -> unknown(node)
        }
    }

    private fun text(node: JsonObject) {
        val text = node.word("text") ?: return
        val marks = (node["marks"] as? JsonArray).orEmpty().filterIsInstance<JsonObject>()
        val href = marks.firstOrNull { it.word("type") == "link" }?.attribute("href")?.contentOrNull?.takeIf(LINK::matches)
        add(Run(text, marks.mapNotNull { it.word("type") }.filter { it != "link" }.toSet(), href))
    }

    private fun add(run: Run) {
        if (run.text.isEmpty()) return
        val last = line.lastOrNull()
        // One link that is bold in the middle stays three runs: they look different.
        if (last != null && last.marks == run.marks && last.href == run.href) line[line.lastIndex] = last.copy(text = last.text + run.text)
        else line += run
    }

    /** A block with only text in it. Empty, it is a blank line. */
    private fun line(node: JsonObject, kind: RowKind) {
        flush()
        val before = rows.size
        node.children.forEach(::block)
        flush(kind, evenIfEmpty = rows.size == before)
    }

    private fun list(node: JsonObject, marker: (Int) -> String) {
        flush()
        val items = node.children
        items.forEachIndexed { i, item ->
            inside(Side.Item(marker(i), items.size.toString().length)) {
                if ((item as? JsonObject)?.word("type") == "listItem") item.children.forEach(::block) else block(item)
                flush()
                // Nothing in it: its number still counts.
                if ((sides.last() as Side.Item).marker != null) row(RowKind.Text, emptyList())
            }
        }
    }

    private fun inside(side: Side, content: () -> Unit) {
        flush()
        sides.addLast(side)
        content()
        flush()
        sides.removeLast()
    }

    private fun unknown(node: JsonObject) {
        if (buildString { words(node) }.isBlank()) {
            flush()
            row(RowKind.Unknown, emptyList())
        } else {
            node.word("text")?.let { add(Run(it)) }
            node.children.forEach(::block)
        }
    }

    /** All the text in [node], as it is. */
    private fun StringBuilder.words(node: JsonElement) {
        if (node !is JsonObject) return
        node.word("text")?.let(::append)
        if (node.word("type") == "hardBreak") append('\n')
        node.children.forEach { words(it) }
    }

    /** Ends the open line. Before and after every block, so that text straight in a list or a quote is shown too. */
    fun flush(kind: RowKind = RowKind.Text, evenIfEmpty: Boolean = false) {
        if (line.isEmpty()) {
            if (evenIfEmpty) row(kind, emptyList())
            return
        }
        val pieces = cut(line.toList())
        line.clear()
        pieces.forEachIndexed { i, piece -> row(kind, piece, starts = i == 0, ends = i == pieces.lastIndex) }
    }

    private fun row(kind: RowKind, runs: List<Run>, starts: Boolean = true, ends: Boolean = true) {
        rows += NoteRow(kind, runs, sides.toList(), gap, starts, ends)
        gap = false
        for (i in sides.indices) (sides[i] as? Side.Item)?.let { sides[i] = it.copy(marker = null) }
    }
}

/** At most [LONGEST] characters each, cut at a line's end, else after a space, else between two letters. */
private fun cut(runs: List<Run>): List<List<Run>> {
    val text = runs.joinToString("") { it.text }
    if (text.length <= LONGEST) return listOf(runs)
    val letters = BreakIterator.getCharacterInstance().apply { setText(text) }
    val pieces = mutableListOf<List<Run>>()
    var from = 0
    while (from < text.length) {
        val end = from + LONGEST
        if (end >= text.length) {
            pieces += slice(runs, from, text.length)
            break
        }
        val lineEnd = text.substring(from, end + 1).lastIndexOf('\n')
        val space = text.substring(from, end).lastIndexOf(' ')
        val until = when {
            lineEnd > 0 -> from + lineEnd
            space > 0 -> from + space + 1
            letters.isBoundary(end) -> end
            else -> letters.preceding(end).takeIf { it > from } ?: end
        }
        pieces += slice(runs, from, until)
        from = if (lineEnd > 0) until + 1 else until // the next row starts a new line by itself
    }
    return pieces
}

private fun slice(runs: List<Run>, from: Int, until: Int): List<Run> {
    var at = 0
    return runs.mapNotNull { run ->
        val start = at
        at += run.text.length
        val part = run.text.substring((from - start).coerceIn(0, run.text.length), (until - start).coerceIn(0, run.text.length))
        if (part.isEmpty()) null else run.copy(text = part)
    }
}

private val JsonObject.children get() = (this["content"] as? JsonArray).orEmpty()

private fun JsonObject.word(name: String) = (this[name] as? JsonPrimitive)?.contentOrNull

private fun JsonObject.attribute(name: String) = (this["attrs"] as? JsonObject)?.get(name) as? JsonPrimitive
