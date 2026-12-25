// A Note's body as the server sends it, changed only where the Student types. Nothing here turns a block into a class of
// our own and back: whatever isn't touched is the same JSON object as before, so it can't lose anything.
package note

import kotlin.math.max
import kotlin.math.min
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

typealias Path = List<Int>

/** The Note after a key, and where the cursor is. [style]: the next letter's, empty for plain; null: the style beside it. */
data class Step(val doc: JsonObject, val path: Path, val at: Int, val style: JsonElement? = null)

val JsonObject.type get() = (this["type"] as JsonPrimitive).content
val JsonObject.children get() = (this["content"] as? JsonArray).orEmpty().map { it as JsonObject }
val JsonObject.isText get() = type == "text"
val JsonObject.isTextBlock get() = type == "paragraph" || type == "heading" || type == "codeBlock"
/** What the field shows. A line break inside a paragraph is a node of its own, one character long as in the website's editor. */
val JsonObject.plain: String get() = when {
    isText -> (this["text"] as JsonPrimitive).content
    type == "hardBreak" -> "\n"
    isTextBlock -> children.joinToString("") { it.plain }
    else -> "\uFFFC"
}

/**
 * Does the Note have the shape the website's editor keeps to? The server also stores others, such as a list item outside a list
 * or a paragraph in a paragraph. The keys below would go wrong in those, so they open read-only.
 */
fun canEdit(doc: JsonObject): Boolean {
    fun blocks(n: JsonObject, first: String? = null): Boolean = n.children.let { c ->
        c.isNotEmpty() && (first == null || c[0].type == first) && c.all { b ->
            when (b.type) {
                "paragraph", "heading" -> b.children.all { (it.isText && it.plain.isNotEmpty() || it.type == "hardBreak") && it.children.isEmpty() }
                "codeBlock" -> b.children.all { it.isText && it.plain.isNotEmpty() && it.children.isEmpty() && (it["marks"] as? JsonArray).isNullOrEmpty() }
                "bulletList", "orderedList" -> b.children.isNotEmpty() && b.children.all { it.type == "listItem" && blocks(it, "paragraph") }
                "blockquote" -> blocks(b)
                "horizontalRule" -> b.children.isEmpty()
                else -> false
            }
        }
    }
    return doc.type == "doc" && blocks(doc)
}

fun JsonObject.at(path: Path): JsonObject = path.fold(this) { n, i -> n.children[i] }

private fun JsonObject.withChildren(c: List<JsonObject>) = JsonObject(if (c.isEmpty()) this - "content" else this + ("content" to JsonArray(c)))
private fun JsonObject.withText(t: String) = JsonObject(this + ("text" to JsonPrimitive(t)))
private fun node(type: String) = JsonObject(mapOf("type" to JsonPrimitive(type)))
private fun textNode(t: String, marks: JsonElement?) = JsonObject(node("text") + ("text" to JsonPrimitive(t)) + (marks?.let { mapOf("marks" to it) }.orEmpty()))

private fun JsonObject.splice(parent: Path, from: Int, until: Int, put: List<JsonObject>): JsonObject {
    val c = children
    return withChildren(if (parent.isEmpty()) c.take(from) + put + c.drop(until) else c.toMutableList().also { it[parent[0]] = it[parent[0]].splice(parent.drop(1), from, until, put) })
}

/** Every block that stands on a line of its own: text, a dividing line, or something this version doesn't know. */
fun rows(doc: JsonObject): List<Path> = buildList {
    fun walk(n: JsonObject, path: Path) {
        val c = n.children
        if (path.isNotEmpty() && (n.isTextBlock || c.isEmpty() || c.any { it.isText })) add(path) else c.forEachIndexed { i, x -> walk(x, path + i) }
    }
    walk(doc, emptyList())
}

private fun cut(inline: List<JsonObject>, from: Int, to: Int): List<JsonObject> {
    var end = 0
    return inline.mapNotNull { n ->
        val start = end
        end += n.plain.length
        val (a, b) = max(from, start) - start to min(to, end) - start
        if (a >= b) null else if (a == 0 && b == end - start) n else n.withText(n.plain.substring(a, b))
    }
}

private fun joined(a: List<JsonObject>, b: List<JsonObject>): List<JsonObject> {
    val (x, y) = (a.lastOrNull() ?: return b) to (b.firstOrNull() ?: return a)
    return if (x.isText && y.isText && x - "text" == y - "text") a.dropLast(1) + x.withText(x.plain + y.plain) + b.drop(1) else a + b
}

/** Replaces text inside one block. New text takes the style of what it replaces, or of the character before it, as on the website. */
fun type(doc: JsonObject, path: Path, from: Int, to: Int, text: String, style: JsonElement? = null): Step {
    val block = doc.at(path)
    val inline = block.children
    val (left, right) = cut(inline, 0, from) to cut(inline, to, Int.MAX_VALUE)
    val styleOf = (if (from < to) cut(inline, from, to).first() else left.lastOrNull() ?: right.firstOrNull())
    val put = if (text.isEmpty()) emptyList() else listOf(textNode(text, (style ?: styleOf?.get("marks")).takeIf { it != JsonArray(emptyList()) && block.type != "codeBlock" }))
    return Step(doc.splice(path.dropLast(1), path.last(), path.last() + 1, listOf(block.withChildren(joined(joined(left, put), right)))), path, from + text.length)
}

private fun JsonObject.unlessEmpty() = listOf(this).filter { it.children.isNotEmpty() }

/** The next letter keeps the style of the one before the cursor, as on the website, but not its link. */
fun enter(doc: JsonObject, path: Path, at: Int): Step {
    val last = cut(doc.at(path).children, 0, at).lastOrNull() ?: return split(doc, path, at)
    val kept = JsonArray((last["marks"] as? JsonArray).orEmpty().filter { (it as JsonObject).type != "link" })
    return split(doc, path, at).copy(style = kept)
}

private fun split(doc: JsonObject, path: Path, at: Int): Step {
    val block = doc.at(path)
    val size = block.plain.length
    val (up, i) = path.dropLast(1) to path.last()
    val parent = doc.at(up)
    val siblings = parent.children
    if (block.type == "codeBlock") {
        if (at != size || !block.plain.endsWith("\n\n")) return type(doc, path, at, at, "\n")
        // A third Enter at the end leaves the code block
        val code = type(doc, path, size - 2, size, "").doc.at(path)
        return Step(doc.splice(up, i, i + 1, listOf(code, node("paragraph"))), up + (i + 1), 0)
    }
    if (size == 0 && parent.type == "blockquote") {
        if (i == 0 || i == siblings.lastIndex) return liftOut(doc, path)
        val halves = listOf(parent.withChildren(siblings.take(i)), parent.withChildren(siblings.drop(i)))
        return Step(doc.splice(up.dropLast(1), up.last(), up.last() + 1, halves), up.dropLast(1) + (up.last() + 1) + 0, 0)
    }
    if (size == 0 && parent.type == "listItem" && i == siblings.lastIndex) return leaveItem(doc, path)
    val left = if (at == 0 && size > 0 && block.type == "heading") node("paragraph") else block.withChildren(cut(block.children, 0, at))
    val right = if (at == size) node("paragraph") else block.withChildren(cut(block.children, at, size))
    if (parent.type == "listItem" && block.type == "paragraph") { // a new item, which takes what came after
        val items = listOf(parent.withChildren(siblings.take(i) + left), parent.withChildren(listOf(right) + siblings.drop(i + 1)))
        return Step(doc.splice(up.dropLast(1), up.last(), up.last() + 1, items), up.dropLast(1) + (up.last() + 1) + 0, 0)
    }
    return Step(doc.splice(up, i, i + 1, listOf(left, right)), up + (i + 1), 0)
}

/** Backspace at the very start of a block. Null: there is nothing before it. */
fun backspace(doc: JsonObject, path: Path): Step? {
    val block = doc.at(path)
    val (up, i) = path.dropLast(1) to path.last()
    val parent = doc.at(up)
    if (block.type == "codeBlock" && block.plain.isEmpty()) return Step(doc.splice(up, i, i + 1, listOf(node("paragraph"))), path, 0)
    if (parent.type == "blockquote") return liftOut(doc, path) // any line of a quote, as on the website
    if (i == 0) return if (parent.type == "listItem") liftItem(doc, up) else null
    var before = up + (i - 1)
    if (doc.at(before).let { it.isTextBlock && it.plain.isEmpty() }) return Step(doc.splice(up, i - 1, i, emptyList()), before, 0)
    while (!doc.at(before).isTextBlock && doc.at(before).children.isNotEmpty()) before = before + doc.at(before).children.lastIndex
    val target = doc.at(before)
    if (!target.isTextBlock) return if (before.size == path.size) Step(doc.splice(up, i - 1, i, emptyList()), before, 0) else null // a dividing line
    val moved = when {
        target.type == "codeBlock" -> listOf(block.plain).filter { it.isNotEmpty() }.map { textNode(it, null) } // code has no styles
        block.type == "codeBlock" -> block.plain.split("\n").flatMapIndexed { n, line -> listOf(node("hardBreak")).filter { n > 0 } + listOf(line).filter { it.isNotEmpty() }.map { textNode(it, null) } }
        else -> block.children
    }
    val without = doc.splice(up, i, i + 1, emptyList())
    return Step(without.splice(before.dropLast(1), before.last(), before.last() + 1, listOf(target.withChildren(joined(target.children, moved)))), before, target.plain.length)
}

/** Takes one block out of its quote or list item, to the nearest place that can hold it; what was around it stays on both sides. */
private fun liftOut(doc: JsonObject, path: Path): Step {
    val (up, i) = path.dropLast(1) to path.last()
    val box = doc.at(up)
    var before = box.withChildren(box.children.take(i)).unlessEmpty()
    var after = box.withChildren(box.children.drop(i + 1)).unlessEmpty()
    var place = up
    if (box.type == "listItem") {
        place = up.dropLast(1)
        val list = doc.at(place)
        before = list.withChildren(list.children.take(up.last()) + before).unlessEmpty()
        after = list.withChildren(after + list.children.drop(up.last() + 1)).unlessEmpty()
    }
    return Step(doc.splice(place.dropLast(1), place.last(), place.last() + 1, before + doc.at(path) + after), place.dropLast(1) + (place.last() + before.size), 0)
}

/** Backspace at the start of a list item: out of the inner list into the outer one, or out of the list altogether. */
private fun liftItem(doc: JsonObject, item: Path): Step {
    val (listPath, m) = item.dropLast(1) to item.last()
    val list = doc.at(listPath)
    val before = list.withChildren(list.children.take(m)).unlessEmpty()
    val after = list.withChildren(list.children.drop(m + 1)).unlessEmpty()
    val own = doc.at(item).children
    val (outerPath, k) = listPath.dropLast(1) to listPath.last()
    val outer = doc.at(outerPath)
    if (outer.type != "listItem") return Step(doc.splice(outerPath, k, k + 1, before + own + after), outerPath + (k + before.size), 0)
    val rest = outer.children.drop(k + 1)
    val (inOwn, inNew) = if (rest.firstOrNull()?.type == "paragraph") emptyList<JsonObject>() to listOf(outer.withChildren(rest)) else rest to emptyList() // an item starts with a paragraph
    val items = listOf(outer.withChildren(outer.children.take(k) + before), outer.withChildren(own + after + inOwn)) + inNew
    return Step(doc.splice(outerPath.dropLast(1), outerPath.last(), outerPath.last() + 1, items), outerPath.dropLast(1) + (outerPath.last() + 1) + 0, 0)
}

/** Enter in an empty last line of a list item. */
private fun leaveItem(doc: JsonObject, path: Path): Step {
    val item = path.dropLast(1)
    val (listPath, m) = item.dropLast(1) to item.last()
    val list = doc.at(listPath)
    val (outerPath, k) = listPath.dropLast(1) to listPath.last()
    val outer = doc.at(outerPath)
    if (outer.type != "listItem" || m != list.children.lastIndex) return liftOut(doc, path)
    // The last item of an inner list: the cursor moves to a new item of the outer list
    val kept = doc.at(item).let { it.withChildren(it.children.dropLast(1)) }.unlessEmpty()
    val before = list.withChildren(list.children.take(m) + kept).unlessEmpty()
    val items = listOf(outer.withChildren(outer.children.take(k) + before), outer.withChildren(listOf(doc.at(path)) + outer.children.drop(k + 1)))
    return Step(doc.splice(outerPath.dropLast(1), outerPath.last(), outerPath.last() + 1, items), outerPath.dropLast(1) + (outerPath.last() + 1) + 0, 0)
}
