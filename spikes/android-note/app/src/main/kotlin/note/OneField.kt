// The first candidate: the whole Note in one formatted text field, saved by reading the field's text and styles back. It
// uses everything the field can hold: character styles (SpanStyle) and paragraph styles (ParagraphStyle), nothing else.
package note

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.ui.text.ParagraphStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.style.TextIndent
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

private const val LINE = "———"
private const val BREAK = '\u2028'
private val HEADINGS = mapOf("2" to SpanStyle(fontSize = 22.sp, fontWeight = FontWeight.Black), "3" to SpanStyle(fontSize = 18.sp, fontWeight = FontWeight.Black))
private val CODE = SpanStyle(fontFamily = FontFamily.Monospace, fontSize = 14.sp)

fun load(doc: JsonObject): TextFieldState = TextFieldState().apply {
    val styles = mutableListOf<Triple<Any, Int, Int>>() // put on at the end: a style grows when text is added right after it
    edit {
        fun style(s: Any, from: Int, to: Int) { styles += Triple(s, from, to) }
        rows(doc).forEachIndexed { i, path ->
            if (i > 0) append("\n")
            val start = length
            val block = doc.at(path)
            val parents = (1 until path.size).map { doc.at(path.take(it)) }
            if (path.last() == 0 && parents.lastOrNull()?.type == "listItem") append(if (parents[parents.lastIndex - 1].type == "orderedList") "1. " else "• ")
            if (block.type == "horizontalRule") append(LINE)
            for (n in block.children) {
                val from = length
                append(n.plain.replace('\n', BREAK))
                for (m in (n["marks"] as? JsonArray).orEmpty()) style(LOOKS.getValue((m as JsonObject).type), from, length)
            }
            if (block.type == "heading") style(HEADINGS.getValue(((block["attrs"] as JsonObject)["level"] as JsonPrimitive).content), start, length)
            if (block.type == "codeBlock") style(CODE, start, length)
            val depth = parents.count { it.type == "listItem" }
            if (depth > 0) style(ParagraphStyle(textIndent = TextIndent((16 * depth).sp, (16 * depth).sp)), start, length)
        }
        for ((style, from, to) in styles) if (style is SpanStyle) addStyle(style, from, to) else addStyle(style as ParagraphStyle, from, to)
    }
}

private fun element(type: String, content: List<JsonObject> = emptyList(), attrs: JsonObject? = null) = JsonObject(buildMap {
    put("type", JsonPrimitive(type))
    attrs?.let { put("attrs", it) }
    if (content.isNotEmpty()) put("content", JsonArray(content))
})

/** The Note as far as the field still knows it. Lists are built up again from the indent and the bullet or number. */
fun save(state: TextFieldState): JsonObject {
    val text = state.text.toString()
    class Open(val type: String, val items: MutableList<MutableList<Any>> = mutableListOf())
    val top = mutableListOf<Any>()
    val open = mutableListOf<Open>()
    var start = 0
    for (line in text.split("\n")) {
        val end = start + line.length
        val range = TextRange(start, end)
        val spans = if (line.isEmpty()) emptyList() else state.textStyles.getSpanStyles(range)
        val depth = if (line.isEmpty()) 0 else state.textStyles.getParagraphStyles(range).firstOrNull()?.item?.textIndent?.let { (it.firstLine.value / 16).toInt() } ?: 0
        val marker = listOf("• ", "1. ").firstOrNull { depth > 0 && line.startsWith(it) }.orEmpty()
        val heading = HEADINGS.entries.firstOrNull { (_, s) -> spans.any { it.item == s } }?.key
        val code = spans.any { it.item == CODE }
        val from = start + marker.length
        val cuts = (spans.flatMap { listOf(it.start, it.end) } + from + end + (from until end).filter { text[it] == BREAK && !code }.flatMap { listOf(it, it + 1) }).filter { it in from..end }.distinct().sorted()
        val inline = cuts.zipWithNext().map { (a, b) ->
            val marks = LOOKS.filterValues { look -> spans.any { it.item == look && it.start <= a && it.end >= b } }.keys.map { element(it) }.sortedBy { listOf("link", "bold", "code", "italic", "strike", "underline").indexOf(it.type) }
            val lineBreak = text[a] == BREAK && !code
            JsonObject(buildMap {
                put("type", JsonPrimitive(if (lineBreak) "hardBreak" else "text"))
                if (!lineBreak) put("text", JsonPrimitive(text.substring(a, b).replace(BREAK, '\n')))
                if (marks.isNotEmpty() && !code) put("marks", JsonArray(marks))
            })
        }
        val block = when {
            line == LINE -> element("horizontalRule")
            heading != null -> element("heading", inline, buildJsonObject { put("level", heading.toInt()) })
            code -> element("codeBlock", inline)
            else -> element("paragraph", inline)
        }
        while (open.size > depth) open.removeLast()
        if (marker.isNotEmpty()) {
            val type = if (marker == "• ") "bulletList" else "orderedList"
            if (open.size == depth && open.last().type != type) open.removeLast()
            while (open.size < depth) Open(type).also { (open.lastOrNull()?.items?.last() ?: top) += it; open += it }
            open.last().items += mutableListOf<Any>(block)
        } else (open.lastOrNull()?.items?.last() ?: top) += block
        start = end + 1
    }
    fun build(x: Any): JsonObject = if (x is Open) element(x.type, x.items.map { element("listItem", it.map(::build)) }) else x as JsonObject
    return element("doc", top.map(::build))
}
