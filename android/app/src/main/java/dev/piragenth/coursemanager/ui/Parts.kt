package dev.piragenth.coursemanager.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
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

@Composable
internal fun Small(text: String, modifier: Modifier = Modifier) =
    Text(text, modifier, color = Colour.MutedForeground.value, style = MaterialTheme.typography.bodyMedium)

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
