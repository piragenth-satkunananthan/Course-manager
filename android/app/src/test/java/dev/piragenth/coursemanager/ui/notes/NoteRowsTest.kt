package dev.piragenth.coursemanager.ui.notes

import dev.piragenth.coursemanager.api.ApiJson
import dev.piragenth.coursemanager.api.Note
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.ui.notes.RowKind.Code
import dev.piragenth.coursemanager.ui.notes.RowKind.Heading2
import dev.piragenth.coursemanager.ui.notes.RowKind.Heading3
import dev.piragenth.coursemanager.ui.notes.RowKind.Rule
import dev.piragenth.coursemanager.ui.notes.RowKind.Text
import dev.piragenth.coursemanager.ui.notes.RowKind.Unknown
import java.text.BreakIterator
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** A Note's body as rows: nothing left out, whatever stands in what. */
class NoteRowsTest {
    private fun rows(vararg blocks: String) = noteRows(ApiJson.parseToJsonElement("""{"type":"doc","content":[${blocks.joinToString()}]}"""))

    private fun words(text: String, marks: String = "") = """{"type":"text","text":${JsonPrimitive(text)}${if (marks.isEmpty()) "" else ""","marks":[$marks]"""}}"""

    private fun block(type: String, vararg content: String) = """{"type":"$type","content":[${content.joinToString()}]}"""

    private fun line(text: String) = block("paragraph", words(text))

    private val List<NoteRow>.texts get() = map { row -> row.runs.joinToString("") { it.text } }

    /** "2.Complete": what stands beside a row, and its words. */
    private fun NoteRow.said() = sides.joinToString("") {
        when (it) {
            Side.Quote -> ">"
            is Side.Item -> it.marker ?: "_"
        }
    } + runs.joinToString("") { it.text }

    @Test
    fun `every block and style of the example becomes the row it should`() {
        val rows = noteRows(ApiJson.decodeFromString<Note>(example("note")).body)
        val chapter = "https://example.com/trees?part=1&all=yes"
        assertEquals(
            listOf(
                Heading2 to "What a tree is",
                Text to "A tree has nodes and edges. It has many roots one root, called root.",
                Text to "",
                Text to "Read the chapter or write to the lecturer.\nமரம் is Tamil for tree 🌳",
                Heading3 to "Kinds",
                Text to "•Binary",
                Text to "_1.Full",
                Text to "_2.Complete",
                Text to "__•Filled from the left",
                Text to "•B-tree",
                Text to "_>Used by most databases.",
                Text to "•",
                Text to ">Remember:",
                Text to ">1.Height",
                Text to ">2.Depth",
                Code to "def depth(node):\n\n\treturn 0 if node is None else 1 + max(depth(node.left), depth(node.right))",
                Rule to "",
                Text to "Exam: old rule",
            ),
            rows.map { it.kind to it.said() },
        )
        assertEquals(
            listOf(
                Run("A tree has "), Run("nodes", setOf("bold")), Run(" and "), Run("edges", setOf("italic")), Run(". It has "), Run("many roots", setOf("strike")),
                Run(" "), Run("one root", setOf("underline")), Run(", called "), Run("root", setOf("code")), Run("."),
            ),
            rows[1].runs,
        )
        assertEquals(listOf(Run("the ", href = chapter), Run("chapter", setOf("bold"), chapter), Run("the lecturer", href = "mailto:lecturer@example.com")), rows[3].runs.filter { it.href != null })
        assertEquals(Run("old rule", setOf("strike"), "https://example.com/old"), rows.last().runs.last())
        // Each block of the Note but the first starts with a gap.
        assertEquals(listOf(1, 2, 3, 4, 5, 12, 15, 16, 17), rows.indices.filter { rows[it].gap })
        assertTrue(rows.all { it.starts && it.ends })
    }

    @Test
    fun `every word of a Note is shown, in the Note's order`() {
        val body = ApiJson.decodeFromString<Note>(example("note")).body
        fun all(node: JsonElement): String = when (node) {
            is JsonObject -> (node["text"]?.jsonPrimitive?.content ?: "") + (node["content"] as? JsonArray).orEmpty().joinToString("") { all(it) }
            else -> ""
        }
        assertEquals(all(body), noteRows(body).texts.joinToString("").replace("lecturer.\n", "lecturer."))
    }

    @Test
    fun `an empty item keeps its number, and the numbers know how wide they get`() {
        val list = rows(block("orderedList", *(1..12).map { if (it == 3) """{"type":"listItem"}""" else block("listItem", line("item $it")) }.toTypedArray()))
        assertEquals(12, list.size)
        assertEquals("3.", list[2].said())
        assertEquals("12.item 12", list.last().said())
        assertTrue(list.all { (it.sides.single() as Side.Item).digits == 2 })
    }

    @Test
    fun `a marker stands only by an item's first row, and a list straight in an item shows both`() {
        assertEquals(listOf("•one", "_two", "•three"), rows(block("bulletList", block("listItem", line("one"), line("two")), block("listItem", line("three")))).map { it.said() })
        assertEquals(listOf("•1.deep", "_2.next"), rows(block("bulletList", block("listItem", block("orderedList", block("listItem", line("deep")), block("listItem", line("next")))))).map { it.said() })
        assertEquals(listOf("•>quoted", "_>1.list in it"), rows(block("bulletList", block("listItem", block("blockquote", line("quoted"), block("orderedList", block("listItem", line("list in it"))))))).map { it.said() })
    }

    @Test
    fun `text straight in an item, a quote or the Note is shown, and so is an item outside a list`() {
        assertEquals(listOf("•bare", "_under"), rows(block("bulletList", block("listItem", words("bare"), block("bulletList"), line("under")))).map { it.said() })
        assertEquals(listOf(">bare"), rows(block("blockquote", words("bare"))).map { it.said() })
        assertEquals(listOf("bare", "item", "after"), rows(words("bare"), block("listItem", line("item")), words("after")).texts)
        assertEquals(listOf("•no item"), rows(block("bulletList", line("no item"))).map { it.said() })
    }

    @Test
    fun `an unknown block shows its words, and one without words says that something is missing`() {
        assertEquals(listOf(Text to "cell one", Text to "cell two"), rows(block("table", block("row", line("cell one"), line("cell two")))).map { it.kind to it.said() })
        assertEquals(listOf(Text to "before ", Unknown to "", Text to "after"), rows(block("paragraph", words("before "), """{"type":"image","attrs":{"src":"x"}}""", words("after"))).map { it.kind to it.said() })
        assertEquals(listOf(Unknown), rows("""{"type":"drawing"}""").map { it.kind })
        assertEquals(listOf(Text to "a", Text to "b"), rows(line("a"), "3", "null", line("b")).map { it.kind to it.said() })
        assertEquals(setOf("sparkle"), rows(block("paragraph", words("x", """{"type":"sparkle"}"""))).single().runs.single().marks)
    }

    @Test
    fun `a link that isn't http, https or mailto is only text`() {
        fun href(address: String) = rows(block("paragraph", words("x", """{"type":"link","attrs":{"href":"$address"}}"""))).single().runs.single().href
        for (bad in listOf("javascript:alert(1)", "intent://x#Intent;end", "file:///data", "content://x", "tel:1", "example.com", "", " https://example.com")) assertEquals(bad, null, href(bad))
        for (good in listOf("https://example.com", "HTTP://example.com", "mailto:a@example.com")) assertEquals(good, href(good))
    }

    @Test
    fun `an empty Note`() {
        assertTrue(rows().isEmptyNote())
        assertTrue(rows(block("paragraph"), block("paragraph")).isEmptyNote())
        assertTrue(noteRows(JsonObject(emptyMap())).none { it.runs.isNotEmpty() })
        for (some in listOf(line("x"), """{"type":"horizontalRule"}""", block("bulletList", block("listItem", block("paragraph"))), """{"type":"image"}""")) assertFalse(some, rows(some).isEmptyNote())
    }

    @Test
    fun `a long text is cut into rows without losing a character`() {
        val text = (1..3000).joinToString(" ") { "word$it" }
        val rows = rows(block("bulletList", block("listItem", block("paragraph", words(text.take(9000)), words(text.drop(9000), """{"type":"bold"}""")))))
        assertTrue(rows.size > 5 && rows.texts.all { it.length <= 2000 })
        assertEquals(text, rows.texts.joinToString(""))
        assertEquals("nothing is cut inside a word", rows.dropLast(1).size, rows.dropLast(1).count { it.runs.last().text.endsWith(" ") })
        assertEquals(text.drop(9000), rows.flatMap { it.runs }.filter { "bold" in it.marks }.joinToString("") { it.text })
        assertEquals(listOf(0), rows.indices.filter { (rows[it].sides.single() as Side.Item).marker != null })
        assertEquals(listOf(0) to listOf(rows.lastIndex), rows.indices.filter { rows[it].starts } to rows.indices.filter { rows[it].ends })
    }

    @Test
    fun `code is cut at the end of a line`() {
        val code = (1..500).joinToString("\n") { "\tline $it" }
        val rows = rows(block("codeBlock", words(code)))
        assertTrue(rows.size > 1 && rows.all { it.kind == Code })
        assertEquals(code, rows.texts.joinToString("\n"))
    }

    @Test
    fun `never inside an emoji or a Tamil letter`() {
        for (letter in listOf("👩‍🚀", "கொ", "ක්‍ර")) {
            val rows = rows(block("paragraph", words("x" + letter.repeat(3000))))
            assertEquals("x" + letter.repeat(3000), rows.texts.joinToString(""))
            val whole = BreakIterator.getCharacterInstance().apply { setText("x" + letter.repeat(3000)) }
            var at = 0
            for (text in rows.texts.dropLast(1)) {
                at += text.length
                assertTrue("$letter at $at", whole.isBoundary(at))
            }
        }
    }

    @Test
    fun `the biggest Note the server takes becomes rows no longer than 2,000 characters`() {
        val much = "x".repeat(520_000)
        for (block in listOf(line(much), block("codeBlock", words(much)))) {
            val rows = rows(block)
            assertTrue(rows.texts.all { it.length <= 2000 })
            assertEquals(much, rows.texts.joinToString(""))
        }
        assertEquals(20_000, rows(*Array(20_000) { line("a") }).size)
    }
}
