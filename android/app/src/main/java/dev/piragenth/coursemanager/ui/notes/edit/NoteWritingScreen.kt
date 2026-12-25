package dev.piragenth.coursemanager.ui.notes.edit

import androidx.activity.compose.BackHandler
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.maxLength
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconToggleButton
import androidx.compose.material3.IconToggleButtonColors
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleStartEffect
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.Note
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.theme.Colour
import dev.piragenth.coursemanager.ui.inColombo

/** The page on which a Note is written, for tests. */
const val WRITING = "writing"

/** Writing one Note. It saves by itself. [onClose]: everything is saved, or the Student gave up what isn't. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NoteWritingScreen(writing: NoteWriting, words: DateWords, onClose: () -> Unit) {
    val saver = writing.saver
    val editor = writing.editor
    editor.above = 1
    LifecycleStartEffect(writing) {
        saver.now() // after signing in again
        onStopOrDispose { saver.now() }
    }
    LaunchedEffect(writing) { snapshotFlow { writing.title.text.toString() }.collect { writing.titleTyped() } }

    var leaving by remember { mutableStateOf(false) }
    val leave = {
        if (saver.unsaved) {
            leaving = true
            saver.now()
        } else onClose()
    }
    BackHandler(onBack = leave)
    LaunchedEffect(leaving, saver.status) { if (leaving && !saver.unsaved) onClose() }
    if (leaving && saver.status.stuck) NotSavedYet(onLeave = onClose, onStay = { leaving = false })

    var linking by remember { mutableStateOf<NoteEditor.Place?>(null) }
    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text(writing.courseCode, Modifier.semantics { heading() })
                        Small(statusText(saver.status, words), Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                    }
                },
                navigationIcon = { IconButton(onClick = leave) { Icon(painterResource(R.drawable.ic_arrow_left), stringResource(R.string.back)) } },
            )
        },
    ) { bars ->
        Column(Modifier.padding(bars).fillMaxSize().imePadding()) {
            (saver.status as? SaveStatus.Conflict)?.let { ChangedElsewhere(writing, it.other, onClose) }
            NoteFields(editor, Modifier.weight(1f).fillMaxWidth().testTag(WRITING), PaddingValues(16.dp, 8.dp, 16.dp, 24.dp)) {
                item("title") { Title(writing) }
            }
            Tools(editor, onLink = { linking = editor.place })
        }
    }
    linking?.let { at -> LinkDialog(editor.linkAt(at)?.third.orEmpty(), onClose = { linking = null }) { editor.link(at, it) } }
}

/** It isn't just on its way: the Student has to decide. */
private val SaveStatus.stuck get() = this !is SaveStatus.Saving && this != SaveStatus.Idle && this !is SaveStatus.Saved

@Composable
private fun statusText(status: SaveStatus, words: DateWords) = when (status) {
    SaveStatus.Idle -> ""
    SaveStatus.Saving -> stringResource(R.string.saving)
    is SaveStatus.Saved -> stringResource(R.string.saved_at, words.time(status.at.inColombo().toLocalTime()))
    SaveStatus.Retrying -> stringResource(R.string.save_retrying)
    is SaveStatus.Conflict -> stringResource(R.string.not_saved)
    is SaveStatus.Refused -> stringResource(R.string.save_refused, status.why ?: stringResource(R.string.something_wrong))
    SaveStatus.Gone -> stringResource(R.string.note_gone)
}

@Composable
private fun Title(writing: NoteWriting) {
    val empty = writing.title.text.isBlank()
    OutlinedTextField(
        writing.title,
        Modifier.fillMaxWidth().padding(bottom = 8.dp),
        label = { Text(stringResource(R.string.note_title)) },
        supportingText = if (empty) ({ Text(stringResource(R.string.note_title_empty)) }) else null,
        isError = empty,
        inputTransformation = InputTransformation.maxLength(200),
        lineLimits = TextFieldLineLimits.SingleLine,
        textStyle = MaterialTheme.typography.titleLarge,
    )
}

@Composable
private fun ChangedElsewhere(writing: NoteWriting, other: Note, onClose: () -> Unit) {
    var asking by remember { mutableStateOf(false) }
    Column(
        Modifier.fillMaxWidth().padding(16.dp, 0.dp, 16.dp, 8.dp).semantics { liveRegion = LiveRegionMode.Assertive },
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(stringResource(R.string.note_changed), color = Colour.Warning.value, style = MaterialTheme.typography.titleSmall)
        Button({ writing.keepMine(other) }) { Text(stringResource(R.string.keep_mine)) }
        OutlinedButton({ asking = true }) { Text(stringResource(R.string.load_other)) }
    }
    if (asking) {
        AlertDialog(
            onDismissRequest = { asking = false },
            title = { Text(stringResource(R.string.load_other_title)) },
            text = { Text(stringResource(R.string.load_other_text)) },
            dismissButton = { TextButton({ asking = false }) { Text(stringResource(R.string.cancel)) } },
            confirmButton = {
                TextButton({
                    asking = false
                    if (!writing.loadOther(other)) onClose()
                }) { Text(stringResource(R.string.replace)) }
            },
        )
    }
}

@Composable
private fun NotSavedYet(onLeave: () -> Unit, onStay: () -> Unit) = AlertDialog(
    onDismissRequest = onStay,
    title = { Text(stringResource(R.string.note_not_saved_title)) },
    text = { Text(stringResource(R.string.note_not_saved_text)) },
    dismissButton = { TextButton(onStay) { Text(stringResource(R.string.keep_editing)) } },
    confirmButton = { TextButton(onLeave) { Text(stringResource(R.string.discard_confirm), color = Colour.Destructive.value) } },
)

/** Above the keyboard. A tap on one leaves the cursor in the text. */
@Composable
private fun Tools(editor: NoteEditor, onLink: () -> Unit) {
    val at = editor.place
    val kind = at?.block?.node?.type
    val text = at != null && kind != "codeBlock"
    val canBecome = at != null && canBecome(editor.doc, at.block.path)
    HorizontalDivider(color = Colour.Border.value)
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), Arrangement.SpaceBetween) {
        Tool(R.drawable.ic_heading_2, R.string.tool_heading, kind == "heading", canBecome, editor::toggleHeading)
        Tool(R.drawable.ic_bold, R.string.tool_bold, text && editor.isMarked(at, "bold"), text) { editor.toggle("bold") }
        Tool(R.drawable.ic_italic, R.string.tool_italic, text && editor.isMarked(at, "italic"), text) { editor.toggle("italic") }
        Tool(R.drawable.ic_list, R.string.tool_list, at != null && inBullets(editor, at), at != null, editor::toggleList)
        Tool(R.drawable.ic_link_2, R.string.tool_link, text && editor.linkAt(at) != null, text, onLink)
        Tool(R.drawable.ic_code, R.string.tool_code, kind == "codeBlock", canBecome, editor::toggleCode)
        IconButton(editor::undo, enabled = editor.canUndo) { Icon(painterResource(R.drawable.ic_undo_2), stringResource(R.string.undo)) }
    }
}

private fun inBullets(editor: NoteEditor, at: NoteEditor.Place) =
    at.block.path.let { it.size > 2 && editor.doc.at(it.dropLast(1)).type == "listItem" && editor.doc.at(it.dropLast(2)).type == "bulletList" }

@Composable
private fun Tool(@DrawableRes icon: Int, @StringRes label: Int, on: Boolean, enabled: Boolean, onPress: () -> Unit) {
    val colours: IconToggleButtonColors =
        IconButtonDefaults.iconToggleButtonColors(checkedContainerColor = Colour.PrimarySubtle.value, checkedContentColor = Colour.Primary.value)
    IconToggleButton(on, { onPress() }, enabled = enabled, colors = colours) { Icon(painterResource(icon), stringResource(label)) }
}

private val ADDRESS = Regex("(https?://|mailto:).*", RegexOption.IGNORE_CASE)

@Composable
private fun LinkDialog(now: String, onClose: () -> Unit, onSave: (String) -> Unit) {
    val address = rememberTextFieldState(now)
    var wrong by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text(stringResource(R.string.tool_link)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(stringResource(R.string.link_help))
                OutlinedTextField(
                    address,
                    label = { Text(stringResource(R.string.link_address)) },
                    isError = wrong,
                    supportingText = if (wrong) ({ Text(stringResource(R.string.link_wrong)) }) else null,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                    lineLimits = TextFieldLineLimits.SingleLine,
                )
            }
        },
        dismissButton = { TextButton(onClose) { Text(stringResource(R.string.cancel)) } },
        confirmButton = {
            TextButton({
                val typed = address.text.trim().toString()
                wrong = typed.isNotEmpty() && !ADDRESS.matches(typed)
                if (!wrong) {
                    onSave(typed)
                    onClose()
                }
            }) { Text(stringResource(R.string.save_link)) }
        },
    )
}
