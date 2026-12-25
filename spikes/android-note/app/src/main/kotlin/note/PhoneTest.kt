package note

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject

/** The editor on a real phone, with a made-up Note. Nothing is saved: closing it starts again. */
class PhoneTest : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent { Page() }
    }
}

@Composable
private fun Page() {
    var editor by remember { mutableStateOf(NoteEditor(madeUp())) }
    var held by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().background(Color.White).safeDrawingPadding().padding(horizontal = 12.dp)) {
        Row {
            TextButton(editor::undo) { Text("Undo") }
            TextButton({ held = !held }) { Text(if (held) "Back to writing" else "What the Note holds") }
            TextButton({ editor = NoteEditor(madeUp()) }) { Text("Start again") }
        }
        // The one thing that may never happen: the screen shows something else than what would be saved.
        if (editor.blocks.any { it.field.text.toString().drop(1) != it.node.plain || editor.doc.at(it.path) != it.node }) {
            Text("WRONG: the screen and the Note differ", Modifier.fillMaxWidth().background(Color.Red).padding(8.dp), color = Color.White)
        }
        Box(Modifier.weight(1f)) {
            if (held) LazyColumn { items(rows(editor.doc)) { Text("${it.joinToString(".")}  ${editor.doc.at(it).type}: ${editor.doc.at(it).plain}") } }
            else NoteEditorScreen(editor)
        }
    }
}

private fun text(words: String, mark: String? = null) = """{"type":"text","text":"$words"${mark?.let { ""","marks":[{"type":"$it"}]""" }.orEmpty()}}"""

private fun paragraph(vararg parts: String) = """{"type":"paragraph","content":[${parts.joinToString(",")}]}"""

private fun item(vararg blocks: String) = """{"type":"listItem","content":[${blocks.joinToString(",")}]}"""

private fun list(vararg items: String) = """{"type":"bulletList","content":[${items.joinToString(",")}]}"""

private fun madeUp(): JsonObject {
    val lists = list(
        item(paragraph(text("First point"))),
        item(paragraph(text("Second point")), list(item(paragraph(text("A list in the list"))), item(paragraph(text("Its second line"))))),
        item(paragraph(text("Third point"))),
    )
    val blocks = listOf("""{"type":"heading","attrs":{"level":2},"content":[${text("A made-up Note")}]}""", paragraph(text("Some "), text("bold", "bold"), text(" and "), text("italic", "italic"), text(" words.")), lists) +
        List(12) { paragraph(text("Line ${it + 1}, so that the Note is longer than the screen.")) } + lists
    return Json.parseToJsonElement("""{"type":"doc","content":[${blocks.joinToString(",")}]}""") as JsonObject
}
