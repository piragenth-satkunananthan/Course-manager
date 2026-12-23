package dev.piragenth.coursemanager.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.ui.theme.Colour

/** A button under a [Notice]'s text. */
class NoticeAction(val text: String, val enabled: Boolean = true, val onClick: () -> Unit)

/** One sentence in a coloured box, with an icon, and read out by TalkBack when it appears. */
@Composable
fun Notice(
    text: String,
    colour: Colour,
    background: Colour,
    modifier: Modifier = Modifier,
    @DrawableRes icon: Int = R.drawable.ic_circle_alert,
    urgent: Boolean = true,
    action: NoticeAction? = null,
) {
    Column(modifier.fillMaxWidth().background(background.value, MaterialTheme.shapes.small).padding(horizontal = 12.dp)) {
        Row(
            Modifier
                .fillMaxWidth()
                .semantics(mergeDescendants = true) { liveRegion = if (urgent) LiveRegionMode.Assertive else LiveRegionMode.Polite }
                .padding(top = 12.dp, bottom = if (action == null) 12.dp else 0.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(painterResource(icon), null, Modifier.size(20.dp), tint = colour.value)
            Text(text, color = colour.value, style = MaterialTheme.typography.bodyMedium)
        }
        if (action != null) {
            TextButton(
                action.onClick,
                Modifier.heightIn(min = 48.dp).align(Alignment.End),
                action.enabled,
                colors = ButtonDefaults.textButtonColors(contentColor = colour.value),
            ) { Text(action.text) }
        }
    }
}
