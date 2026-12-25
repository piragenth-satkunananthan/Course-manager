package dev.piragenth.coursemanager.ui.notes.edit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.OutputTransformation
import androidx.compose.foundation.text.input.TextFieldBuffer
import androidx.compose.foundation.text.input.TextFieldDecorator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.ui.notes.Marker
import dev.piragenth.coursemanager.ui.notes.Run
import dev.piragenth.coursemanager.ui.notes.Side
import dev.piragenth.coursemanager.ui.notes.WHOLE_LINES
import dev.piragenth.coursemanager.ui.notes.sideWidths
import dev.piragenth.coursemanager.ui.notes.style
import dev.piragenth.coursemanager.ui.theme.Colour
import kotlinx.serialization.json.JsonObject

/** The scrolling part of a Note that is being written, for tests. */
const val WRITING = "writing"

/** The Note's fields, with [above] in the same list before them: [NoteEditor.above] says how many rows that is. */
@Composable
fun NoteFields(editor: NoteEditor, modifier: Modifier = Modifier, padding: PaddingValues = PaddingValues(), above: LazyListScope.() -> Unit = {}) {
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
    DisposableEffect(editor) { onDispose { editor.focused = null } } // the phone was turned: no field has the cursor now
    BoxWithConstraints(modifier) {
        val width = maxWidth - 32.dp
        LazyColumn(
            // The fields' own Undo knows neither the styles nor the other blocks
            Modifier.testTag(WRITING).onPreviewKeyEvent { e -> (e.isCtrlPressed && e.key == Key.Z).also { if (it && e.type == KeyEventType.KeyDown) editor.undo() } },
            editor.list,
            padding,
        ) {
            above()
            items(editor.blocks, key = { it.id }) { BlockRow(editor, it, width) }
        }
    }
}

@Composable
private fun BlockRow(editor: NoteEditor, block: Block, width: Dp) {
    val sides = remember(block.path, block.node) { sides(editor.doc, block.path) }
    val widths = sideWidths(sides, width)
    val bar = Colour.Border.value
    // Below and not above: a paragraph longer than the screen is brought into view by its top, and would end up under it
    val gap = if (endsPart(editor.doc, block.path)) 12.dp else 0.dp
    Row(
        Modifier.fillMaxWidth().padding(bottom = gap).drawBehind {
            var x = 0f
            sides.forEachIndexed { i, side ->
                if (side == Side.Quote) drawRect(bar, Offset(x, 0f), Size(4.dp.toPx(), size.height))
                x += widths[i].toPx()
            }
        },
    ) {
        sides.forEachIndexed { i, side -> Box(Modifier.width(widths[i])) { if (side is Side.Item && side.marker != null) Marker(side.marker) } }
        Box(Modifier.weight(1f)) {
            when {
                block.node.isTextBlock -> BlockField(editor, block, quoted = Side.Quote in sides)
                block.node.type == "horizontalRule" -> HorizontalDivider(Modifier.padding(vertical = 8.dp), color = bar)
                else -> Text(stringResource(R.string.note_part_unknown), color = Colour.MutedForeground.value)
            }
        }
    }
}

/** The last line of a paragraph, list or quote that something else follows. */
private fun endsPart(doc: JsonObject, path: Path) =
    path.first() < doc.children.lastIndex && (1 until path.size).all { path[it] == doc.at(path.take(it)).children.lastIndex }

/** What stands to the left of the block at [path], as in [dev.piragenth.coursemanager.ui.notes.noteRows]. */
private fun sides(doc: JsonObject, path: Path): List<Side> = (1 until path.size).mapNotNull { depth ->
    when (doc.at(path.take(depth)).type) {
        "blockquote" -> Side.Quote
        "listItem" -> {
            val list = doc.at(path.take(depth - 1))
            val marker = if (list.type == "orderedList") "${path[depth - 1] + 1}." else "•"
            Side.Item(marker.takeIf { path.drop(depth).all { it == 0 } }, list.children.size.toString().length)
        }
        else -> null
    }
}

@Composable
private fun BlockField(editor: NoteEditor, block: Block, quoted: Boolean) {
    val type = MaterialTheme.typography
    val kind = block.node.type
    val colour = if (quoted) Colour.MutedForeground.value else Colour.Foreground.value
    val look: TextStyle = when (kind) {
        "heading" -> if (block.node.level <= 2) type.titleLarge else type.titleMedium
        "codeBlock" -> type.bodyMedium.copy(fontFamily = FontFamily.Monospace)
        else -> type.bodyLarge.copy(lineHeightStyle = WHOLE_LINES)
    }
    val primary = Colour.Primary.value
    val muted = Colour.Muted.value
    val hint = if (editor.blocks.size == 1 && block.node.plain.isEmpty()) stringResource(R.string.note_hint) else null
    val hintColour = Colour.MutedForeground.value
    BasicTextField(
        state = block.field,
        readOnly = editor.readOnly,
        onTextLayout = { block.layout = it },
        modifier = Modifier.fillMaxWidth()
            .then(if (kind == "codeBlock") Modifier.background(muted, RoundedCornerShape(6.dp)).padding(12.dp) else Modifier)
            .then(if (kind == "heading") Modifier.semantics { heading() } else Modifier)
            .testTag("block")
            .bringIntoViewRequester(block.view)
            .focusRequester(block.focus)
            .onFocusChanged { if (it.isFocused) editor.focused = block else if (editor.focused === block) editor.focused = null },
        textStyle = look.copy(color = colour),
        cursorBrush = SolidColor(primary),
        inputTransformation = remember(editor, block) { InputTransformation { editor.changed(block, this) } },
        outputTransformation = remember(block, primary, muted) { OutputTransformation { showStyles(block, primary, muted) } },
        decorator = TextFieldDecorator { field ->
            Box {
                if (hint != null) Text(hint, color = hintColour, style = look)
                field()
            }
        },
    )
}

private fun TextFieldBuffer.showStyles(block: Block, primary: Color, muted: Color) {
    var at = START.length
    for (n in block.node.children) {
        val end = at + n.plain.length
        val marks = n.marks.map { it.type }
        if (marks.isNotEmpty() && end <= length) {
            val look: SpanStyle = style(Run("", marks.toSet() - "link", "".takeIf { "link" in marks }), primary, muted)
            addStyle(look, at, end)
        }
        at = end
    }
}
