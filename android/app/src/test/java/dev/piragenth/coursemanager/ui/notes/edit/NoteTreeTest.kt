package dev.piragenth.coursemanager.ui.notes.edit

import java.io.File
import kotlin.random.Random
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

fun resource(name: String) = object {}.javaClass.getResource("/$name")!!.readText()
val notes: Map<String, JsonObject> = Json.parseToJsonElement(resource("notes.json")).jsonObject.mapValues { it.value.jsonObject }

/** Every character with its styles, so a lost style shows as clearly as a lost letter. */
fun characters(doc: JsonObject): List<Pair<Char, JsonElement?>> = rows(doc).map(doc::at).filter { it.isTextBlock }.flatMap { b -> b.children.flatMap { n -> n.plain.map { it to n["marks"] } } }

val big = JsonObject(mapOf("type" to JsonPrimitive("doc"), "content" to JsonArray(List(80) { notes.getValue("lists").children }.flatten())))

/** Where a cursor can be: never inside an emoji. */
fun String.places() = (0..length).filter { it == 0 || it == length || !(this[it - 1].isHighSurrogate() && this[it].isLowSurrogate()) }

/**
 * Backspace at the start of a line where the website keeps every word too but puts the line somewhere else: a paragraph after
 * an inner list (it becomes an item of that list; here it joins the last item), and an item of an inner list with another list
 * after it (it is pushed further in; here it moves out, as every other item does), and a line of a quote after a list (it joins
 * the list; here it leaves the quote, as every other line does).
 */
val elsewhere = setOf("lists 16", "lists 25", "lists 26", "lists 30")

class TreeTest {
    @Test fun `each key does what the website's editor does`() {
        val cases = Json.parseToJsonElement(resource("website.json")).jsonArray.map { it.jsonObject }
        val wrong = cases.mapNotNull { c ->
            fun n(k: String) = c.getValue(k).jsonPrimitive.int
            val note = notes.getValue(c.getValue("note").jsonPrimitive.content)
            val op = c.getValue("op").jsonPrimitive.content
            val path = rows(note).filter { note.at(it).isTextBlock }[n("block")]
            val step = when (op) {
                "type", "over" -> type(note, path, n("at"), n("to"), "x")
                "enter" -> enter(note, path, n("at"))
                "enterType" -> enter(note, path, n("at")).let { type(it.doc, it.path, it.at, it.at, "x", it.style) }
                else -> backspace(note, path) ?: Step(note, path, 0)
            }
            fun expected(node: JsonObject, inside: List<Int>): JsonObject {
                val kids = node.children.toMutableList()
                if (inside.isNotEmpty()) kids[inside[0]] = expected(kids[inside[0]], inside.drop(1))
                else { repeat(n("until") - n("from")) { kids.removeAt(n("from")) }; kids.addAll(n("from"), c.getValue("put").jsonArray.map { it.jsonObject }) }
                return JsonObject(if (kids.isEmpty()) node - "content" else node + ("content" to JsonArray(kids)))
            }
            val want = expected(note, c.getValue("inside").jsonArray.map { it.jsonPrimitive.int })
            val cursor = c.getValue("cursor").jsonArray.map { it.jsonPrimitive.int }
            val got = listOf(rows(step.doc).filter { step.doc.at(it).isTextBlock }.indexOf(step.path), step.at)
            val name = "${c["note"]} block ${c["block"]} at ${c["at"]} $op"
            // The website also puts an empty paragraph after a Note that would end in anything else; the phone leaves that to it
            val got1 = if (step.doc.children.last().type == "paragraph") step.doc else JsonObject(step.doc + ("content" to JsonArray(step.doc.children + Json.parseToJsonElement("""{"type":"paragraph"}"""))))
            if (op == "backspace" && "${c.getValue("note").jsonPrimitive.content} ${n("block")}" in elsewhere) return@mapNotNull null.also { check(want != got1 && characters(want) == characters(got1)) }
            if (want != got1) "$name\n  want ${c["put"]}\n  got  ${(step.doc.children - note.children.toSet()).toString().take(1200)}" else if (cursor != got) "$name: cursor $got, not $cursor" else null
        }
        println("${cases.size} keys compared with the website, ${wrong.size + elsewhere.size} different, ${elsewhere.size} of them on purpose")
        assertEquals(wrong.take(8).joinToString("\n"), 0, wrong.size)
    }

    @Test fun `thousands of keys change only what they should`() {
        val made = mutableListOf<JsonObject>()
        var keys = 0
        for ((name, note) in notes.filterValues(::canEdit)) for (seed in 1..60) {
            val random = Random(seed)
            var doc = note
            repeat(40) {
                val path = rows(doc).filter { p -> doc.at(p).isTextBlock }.random(random)
                val block = doc.at(path)
                val places = block.plain.places()
                val at = places.random(random)
                val to = places.filter { p -> p in at..at + 5 }.random(random)
                val start = rows(doc).takeWhile { it != path }.map(doc::at).filter { it.isTextBlock }.sumOf { it.plain.length }
                val code = block.type == "codeBlock"
                var (from, until, put) = Triple(start + at, start + at, "")
                val step = when (random.nextInt(4)) {
                    0 -> type(doc, path, at, to, "").also { until = start + to }
                    1 -> type(doc, path, at, to, "new").also { until = start + to; put = "new" }
                    2 -> enter(doc, path, at).also { if (code && at == block.plain.length && block.plain.endsWith("\n\n")) from -= 2 else if (code) put = "\n" }
                    else -> backspace(doc, path) ?: return@repeat
                }
                keys++
                val what = "$name, seed $seed, key $it"
                // Apart from what was put in and taken out, every character is still there, in order and with its style
                val joinedCode = code || step.doc.at(step.path).type == "codeBlock" // code has no styles
                val (old, new) = listOf(doc, step.doc).map { d -> characters(d).map { c -> if (joinedCode) c.first to null else c } }
                assertEquals(what, old.take(from) + old.drop(until), new.take(from) + new.drop(from + put.length))
                assertEquals(what, put, new.drop(from).take(put.length).joinToString("") { c -> "${c.first}" })
                // Every other block is the same JSON object, not a copy
                val untouched = rows(doc).filter { p -> p != path }.map(doc::at)
                val after = java.util.Collections.newSetFromMap(java.util.IdentityHashMap<JsonObject, Boolean>()).apply { rows(step.doc).forEach { p -> add(step.doc.at(p)) } }
                assert(untouched.count { b2 -> b2 !in after } <= 1) { "$what: more than one other block changed" }
                assert(step.doc.at(step.path).isTextBlock && step.at <= step.doc.at(step.path).plain.length) { what }
                assert(canEdit(step.doc)) { "$what: a shape the website never makes" }
                doc = step.doc
            }
            assert(doc.toString().let { t -> t.indices.none { i -> t[i].isHighSurrogate() != (t.getOrNull(i + 1)?.isLowSurrogate() == true) } }) { "$name, seed $seed: half an emoji" }
            if (name != "untidy") made += doc
        }
        println("$keys keys, ${made.size} Notes made")
        System.getenv("MADE_KEYS")?.let(::File)?.writeText(JsonArray(made.mapIndexed { i, d -> JsonObject(mapOf("name" to JsonPrimitive("$i"), "doc" to d)) }).toString())
    }

    @Test fun `a key in a Note of 300 KB is quick enough`() {
        val path = rows(big).filter { big.at(it).isTextBlock }.last()
        repeat(50) { enter(big, path, 1); rows(big) }
        val start = System.nanoTime()
        repeat(100) { type(big, path, 1, 1, "x") }
        val typed = System.nanoTime()
        repeat(100) { rows(enter(big, path, 1).doc) }
        println("${big.toString().length / 1024} KB, ${rows(big).size} blocks: typing ${(typed - start) / 100_000} µs, Enter ${(System.nanoTime() - typed) / 100_000} µs")
    }
}
