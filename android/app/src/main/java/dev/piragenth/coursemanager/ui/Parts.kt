package dev.piragenth.coursemanager.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.ui.theme.Colour

@Composable
internal fun Card(modifier: Modifier = Modifier, border: Colour = Colour.Border, content: @Composable () -> Unit) {
    Surface(
        modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.medium,
        color = Colour.Card.value,
        contentColor = Colour.CardForeground.value,
        border = BorderStroke(1.dp, border.value),
        content = content,
    )
}

/** Always an icon and a word, never the colour alone. */
@Composable
internal fun Badge(@DrawableRes icon: Int, text: String, colour: Colour, background: Colour) {
    Row(
        Modifier.background(background.value, MaterialTheme.shapes.small).padding(horizontal = 8.dp, vertical = 2.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(painterResource(icon), null, Modifier.size(12.dp), tint = colour.value)
        Text(text, color = colour.value, style = MaterialTheme.typography.labelMedium)
    }
}

/** A heading that shows and hides what is under it. */
@Composable
internal fun Fold(text: String, open: Boolean, onToggle: () -> Unit) {
    val state = stringResource(if (open) R.string.expanded else R.string.collapsed)
    Row(
        Modifier
            .fillMaxWidth()
            .padding(top = 16.dp)
            .clickable(role = Role.Button, onClick = onToggle)
            .heightIn(min = 48.dp)
            .semantics { stateDescription = state },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(painterResource(if (open) R.drawable.ic_chevron_down else R.drawable.ic_chevron_right), null, Modifier.size(20.dp))
        Text(text, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
    }
}

@Composable
internal fun Small(text: String, modifier: Modifier = Modifier) =
    Text(text, modifier, color = Colour.MutedForeground.value, style = MaterialTheme.typography.bodyMedium)

/** What an entry is about: read out as one, with [more] under it. Struck through when it was undone. */
@Composable
internal fun Headline(@DrawableRes icon: Int, colour: Colour, text: String, undone: Boolean = false, more: @Composable () -> Unit = {}) {
    Column(Modifier.semantics(mergeDescendants = true) {}) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(painterResource(icon), null, Modifier.size(20.dp), tint = colour.value)
            Text(
                text,
                color = if (undone) Colour.MutedForeground.value else Colour.CardForeground.value,
                textDecoration = if (undone) TextDecoration.LineThrough else null,
                style = MaterialTheme.typography.titleSmall,
            )
        }
        more()
    }
}

/** One of a few, as chips: they wrap when the text is large. */
@Composable
internal fun <T> Choice(options: List<Pair<T, Int>>, chosen: T, onChoose: (T) -> Unit) {
    FlowRow(Modifier.selectableGroup(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for ((value, label) in options) {
            FilterChip(
                value == chosen,
                { onChoose(value) },
                { Text(stringResource(label)) },
                Modifier.semantics { role = Role.RadioButton },
                leadingIcon = if (value == chosen) ({ ChosenIcon() }) else null,
            )
        }
    }
}

/** What is chosen isn't shown by colour alone. */
@Composable
internal fun ChosenIcon() = Icon(painterResource(R.drawable.ic_check), null, Modifier.size(18.dp))

/** Under its field: an icon and words, never the colour alone. */
@Composable
internal fun FieldError(text: String, modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Icon(painterResource(R.drawable.ic_circle_alert), null, Modifier.size(16.dp), tint = Colour.Destructive.value)
        Text(text, color = Colour.Destructive.value, style = MaterialTheme.typography.bodyMedium)
    }
}

/** The Course's colour; a colour this version doesn't know is slate. The Course code always stands beside it. */
internal fun courseColour(name: String) = when (name) {
    "blue" -> Colour.CourseBlue
    "violet" -> Colour.CourseViolet
    "pink" -> Colour.CoursePink
    "orange" -> Colour.CourseOrange
    "cyan" -> Colour.CourseCyan
    "olive" -> Colour.CourseOlive
    else -> Colour.CourseSlate
}

/** A word the app doesn't know, as the server sent it: "guest_talk" is "Guest talk". */
internal fun unknownWord(word: String) = word.replace('_', ' ').replaceFirstChar { it.uppercase() }
