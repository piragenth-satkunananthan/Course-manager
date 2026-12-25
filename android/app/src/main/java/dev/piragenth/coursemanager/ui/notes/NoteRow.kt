package dev.piragenth.coursemanager.ui.notes

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextGeometricTransform
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.openNoteLink
import dev.piragenth.coursemanager.ui.theme.Colour

/** One row of a Note, as the website shows it (`.note-text` in globals.css). [width]: of the whole Note. */
@Composable
fun NoteRowView(row: NoteRow, width: Dp) {
    val marker = row.sides.filterIsInstance<Side.Item>().any { it.marker != null }
    // The number of an item and its text are read as one; a link in it must stay one of its own.
    val merged = if (marker && row.runs.none { it.href != null }) Modifier.semantics(mergeDescendants = true) {} else Modifier
    Row(merged.fillMaxWidth().padding(top = if (row.gap) 12.dp else 0.dp).height(IntrinsicSize.Min)) {
        val widths = sideWidths(row.sides, width)
        row.sides.forEachIndexed { i, side ->
            when (side) {
                Side.Quote -> Box(Modifier.width(widths[i]).fillMaxHeight()) {
                    Spacer(Modifier.width(4.dp).fillMaxHeight().background(Colour.Border.value))
                }
                is Side.Item -> Box(Modifier.width(widths[i])) { if (side.marker != null) Marker(side.marker) }
            }
        }
        Box(Modifier.weight(1f)) { Content(row) }
    }
}

/** A Note can be nine lists deep. Its text keeps most of the width: the innermost list has all it needs, and the others share the rest. */
@Composable
internal fun sideWidths(sides: List<Side>, width: Dp): List<Dp> {
    val wanted = with(LocalDensity.current) {
        sides.map { if (it is Side.Item) maxOf(24, 10 * it.digits + 14).sp.toDp() else 16.dp }
    }
    val outer = wanted.dropLast(1).fold(0.dp, Dp::plus)
    val left = (width * 0.4f - (wanted.lastOrNull() ?: 0.dp)).coerceAtLeast(0.dp)
    val part = if (outer > left) left / outer else 1f
    return wanted.mapIndexed { i, it -> if (i == wanted.lastIndex) it else it * part }
}

@Composable
internal fun Marker(marker: String) = Text(
    marker,
    if (marker == "•") Modifier.clearAndSetSemantics {} else Modifier,
    softWrap = false,
    style = MaterialTheme.typography.bodyLarge.copy(lineHeightStyle = WHOLE_LINES),
)

/** Each row as high as a line in the middle of a text: else the items of a list stand closer together than one item's lines. */
internal val WHOLE_LINES = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None)

@Composable
private fun Content(row: NoteRow) {
    val quoted = Side.Quote in row.sides
    val colour = if (quoted) Colour.MutedForeground.value else Colour.Foreground.value
    val type = MaterialTheme.typography
    when (row.kind) {
        RowKind.Text -> Words(row, type.bodyLarge.copy(lineHeightStyle = WHOLE_LINES), colour)
        RowKind.Heading2 -> Words(row, type.titleLarge, colour, Modifier.semantics { heading() })
        RowKind.Heading3 -> Words(row, type.titleMedium, colour, Modifier.semantics { heading() })
        RowKind.Code -> Code(row, colour)
        RowKind.Rule -> HorizontalDivider(color = Colour.Border.value)
        RowKind.Unknown -> Small(stringResource(R.string.note_part_unknown))
    }
}

@Composable
private fun Words(row: NoteRow, style: TextStyle, colour: Color, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val primary = Colour.Primary.value
    val muted = Colour.Muted.value
    val text = remember(row, primary, muted) { words(row.runs, primary, muted, context::openNoteLink) }
    Text(text, modifier, color = colour, style = style)
}

/** Long lines scroll sideways, as on the website. */
@Composable
private fun Code(row: NoteRow, colour: Color) {
    val top = if (row.starts) 6.dp else 0.dp
    val bottom = if (row.ends) 6.dp else 0.dp
    Box(Modifier.fillMaxWidth().background(Colour.Muted.value, RoundedCornerShape(top, top, bottom, bottom)).horizontalScroll(rememberScrollState())) {
        Text(
            row.runs.joinToString("") { it.text }.replace("\t", "    "), // Android draws a tab as narrow as a space
            Modifier.padding(start = 12.dp, end = 12.dp, top = if (row.starts) 12.dp else 0.dp, bottom = if (row.ends) 12.dp else 0.dp),
            color = colour,
            fontFamily = FontFamily.Monospace,
            softWrap = false,
            style = MaterialTheme.typography.bodyMedium,
        )
    }
}

private fun words(runs: List<Run>, primary: Color, muted: Color, onLink: (String) -> Unit): AnnotatedString = buildAnnotatedString {
    var from = 0
    while (from < runs.size) {
        // Its look is in [style]: a link that has none gets Material's, over ours.
        // Neighbours that lead to one place are one link, also when a part of it is bold.
        val href = runs[from].href
        val rest = runs.subList(from, runs.size)
        val part = if (href == null) rest.take(1) else rest.takeWhile { it.href == href }
        val add = { for (run in part) withStyle(style(run, primary, muted)) { append(run.text) } }
        if (href == null) add() else withLink(LinkAnnotation.Url(href, TextLinkStyles()) { onLink(href) }) { add() }
        from += part.size
    }
}

internal fun style(run: Run, primary: Color, muted: Color): SpanStyle {
    val lines = listOfNotNull(
        TextDecoration.Underline.takeIf { "underline" in run.marks || run.href != null },
        TextDecoration.LineThrough.takeIf { "strike" in run.marks },
    )
    val code = "code" in run.marks
    return SpanStyle(
        color = if (run.href != null) primary else Color.Unspecified,
        fontWeight = if ("bold" in run.marks) FontWeight.Bold else null,
        // Slanted here: the font of the Student's phone has no italics and stays upright
        textGeometricTransform = if ("italic" in run.marks) TextGeometricTransform(skewX = -0.2f) else null,
        fontFamily = if (code) FontFamily.Monospace else null,
        fontSize = if (code) 0.875.em else TextUnit.Unspecified,
        background = if (code) muted else Color.Unspecified,
        textDecoration = if (lines.isEmpty()) null else TextDecoration.combine(lines),
    )
}
