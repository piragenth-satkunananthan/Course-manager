package dev.piragenth.coursemanager.ui.notes.edit

import java.io.File
import kotlin.random.Random
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The buttons: each changes only the chosen text, or its block. */
class NoteToolsTest {
    private fun note(vararg blocks: String) = Json.parseToJsonElement("""{"type":"doc","content":[${blocks.joinToString(",")}]}""").jsonObject

    private fun text(words: String, vararg marks: String) =
        """{"type":"text","text":"$words"${if (marks.isEmpty()) "" else ""","marks":[${marks.joinToString(",") { """{"type":"$it"}""" }}]"""}}"""

    private fun p(vararg parts: String) = """{"type":"paragraph"${if (parts.isEmpty()) "" else ""","content":[${parts.joinToString(",")}]"""}}"""

    private fun list(vararg items: String, type: String = "bulletList") = """{"type":"$type","content":[${items.joinToString(",") { """{"type":"listItem","content":[$it]}""" }}]}"""

    @Test
    fun `bold goes on what is selected, and off again`() {
        val before = note(p(text("one two three")), p(text("after")))
        val bold = style(before, listOf(0), 4, 7, mark("bold"))
        assertEquals(note(p(text("one "), text("two", "bold"), text(" three")), p(text("after"))), bold.doc)
        assertEquals(4 to 7, bold.at to bold.to)
        assertTrue(isMarked(bold.doc, listOf(0), 4, 7, "bold"))
        assertFalse(isMarked(bold.doc, listOf(0), 3, 7, "bold"))
        assertEquals(before, unstyle(bold.doc, listOf(0), 0, 13, "bold").doc)
    }

    @Test
    fun `styles stand in the website's order, and inline code takes none`() {
        val both = style(note(p(text("ab", "italic"), text("cd", "code"))), listOf(0), 0, 4, mark("bold")).doc
        assertEquals(note(p(text("ab", "bold", "italic"), text("cd", "code"))), both)
        val linked = style(both, listOf(0), 0, 2, link("https://a.example")).doc
        assertEquals(listOf("link", "bold", "italic"), linked.at(listOf(0)).children[0].marks.map { it.type })
    }

    @Test
    fun `a link is found from anywhere in it, also when a part is bold`() {
        val doc = style(style(note(p(text("see this page now"))), listOf(0), 4, 13, link("https://a.example")).doc, listOf(0), 9, 13, mark("bold")).doc
        for (at in listOf(4, 6, 9, 13)) assertEquals(Triple(4, 13, "https://a.example"), linkAt(doc, listOf(0), at))
        assertNull(linkAt(doc, listOf(0), 2))
        assertNull(linkAt(doc, listOf(0), 15))
    }

    @Test
    fun `a heading and code, and back`() {
        val before = note(p(text("a "), text("b", "bold")))
        val heading = heading(before, listOf(0))
        assertEquals("""{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"a "},{"type":"text","text":"b","marks":[{"type":"bold"}]}]}""", heading.children[0].toString())
        assertEquals(before, heading(heading, listOf(0)))
        assertEquals("""{"type":"codeBlock","attrs":{"language":null},"content":[{"type":"text","text":"a b"}]}""", code(before, listOf(0)).children[0].toString())
        val lines = note("""{"type":"codeBlock","content":[${text("x\\n\\ny")}]}""")
        assertEquals(note(p(text("x"), """{"type":"hardBreak"}""", """{"type":"hardBreak"}""", text("y"))), code(lines, listOf(0)))
        assertFalse(canBecome(note(list(p(text("a")))), listOf(0, 0, 0)))
    }

    @Test
    fun `a list takes in its neighbours, and an item leaves it`() {
        val (one, at) = bullets(note(list(p(text("a"))), p(text("b")), list(p(text("c")))), listOf(1))
        assertEquals(note(list(p(text("a")), p(text("b")), p(text("c")))), one)
        assertEquals(listOf(0, 1, 0), at)
        val (out, path) = bullets(one, at)
        assertEquals(note(list(p(text("a"))), p(text("b")), list(p(text("c")))), out)
        assertEquals(listOf(1), path)
        assertEquals(note(list(p(text("a")), p(text("b")))), bullets(note(list(p(text("a")), p(text("b")), type = "orderedList")), listOf(0, 1, 0)).first)
    }

    /** Random buttons on every made-up Note: the text stays, the Note stays one the website would make, and nothing else changes. */
    @Test
    fun `any button anywhere leaves the text and a Note the website can edit`() {
        val made = mutableListOf<JsonObject>()
        val notes = Json.parseToJsonElement(File("src/test/resources/notes.json").readText()).jsonObject.filterKeys { it !in ODD }.values.map { it.jsonObject }.filter(::canEdit)
        val chance = Random(214)
        repeat(3000) {
            var doc = notes[chance.nextInt(notes.size)]
            repeat(4) {
                val before = doc
                val path = rows(doc).filter { doc.at(it).isTextBlock }.random(chance)
                val size = doc.at(path).plain.length
                val from = chance.nextInt(size + 1)
                val to = chance.nextInt(from, size + 1)
                val inCode = doc.at(path).type == "codeBlock"
                doc = when (chance.nextInt(7)) {
                    0 -> if (inCode || from == to) doc else style(doc, path, from, to, mark("bold")).doc
                    1 -> if (inCode || from == to) doc else style(doc, path, from, to, link("https://a.example")).doc
                    2 -> if (inCode || from == to) doc else unstyle(doc, path, from, to, listOf("bold", "link", "italic").random(chance)).doc
                    3 -> if (canBecome(doc, path)) heading(doc, path) else doc
                    4 -> if (canBecome(doc, path)) code(doc, path) else doc
                    else -> bullets(doc, path).let { (new, now) ->
                        assertEquals(doc.at(path).plain, new.at(now).plain)
                        new
                    }
                }
                assertTrue("$before\n$doc", canEdit(doc))
                assertEquals(rows(before).map { before.at(it).plain }, rows(doc).map { doc.at(it).plain })
                val others = rows(before).zip(rows(doc)).filter { (a, _) -> a != path }
                assertTrue("$before\n$doc", others.all { (a, b) -> before.at(a) == doc.at(b) })
            }
            made += doc
        }
        System.getenv("MADE")?.let { File(it).writeText(JsonArray(made.distinct().mapIndexed { i, d -> JsonObject(mapOf("name" to JsonPrimitive("$i"), "doc" to d)) }).toString()) }
    }

    private companion object {
        /** The website itself would write these a little differently. */
        val ODD = setOf("untidy")
    }
}
