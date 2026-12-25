package dev.piragenth.coursemanager.ui.notes

import android.content.ActivityNotFoundException
import android.content.res.Resources
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleStartEffect
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.Attachment
import dev.piragenth.coursemanager.api.Note
import dev.piragenth.coursemanager.files.ATTACHMENT_TYPES
import dev.piragenth.coursemanager.files.FileKind
import dev.piragenth.coursemanager.files.OpenWhenReady
import dev.piragenth.coursemanager.files.OpeningLine
import dev.piragenth.coursemanager.files.StoredFile
import dev.piragenth.coursemanager.files.Upload
import dev.piragenth.coursemanager.files.UploadProblem
import dev.piragenth.coursemanager.files.Uploader
import dev.piragenth.coursemanager.files.picked
import dev.piragenth.coursemanager.ui.Card
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.Loading
import dev.piragenth.coursemanager.ui.Notice
import dev.piragenth.coursemanager.ui.NoticeAction
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.WebsiteLink
import dev.piragenth.coursemanager.ui.inColombo
import dev.piragenth.coursemanager.ui.notes.edit.NoteWriting
import dev.piragenth.coursemanager.ui.notes.edit.NoteWritingScreen
import dev.piragenth.coursemanager.ui.notes.edit.canWrite
import dev.piragenth.coursemanager.ui.openWebsite
import dev.piragenth.coursemanager.ui.theme.Colour
import java.util.Locale

/** The scrolling part of a Note, for tests. */
const val NOTE = "note"

/** One Note, to read, and its Attachments. While it is being written, [writing] takes the page. [onWrite] is null when it can't be. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NoteScreen(
    model: NoteViewModel,
    words: DateWords,
    writing: NoteWriting?,
    onWrite: ((Note) -> Unit)?,
    onWritten: () -> Unit,
    onDeleted: (String) -> Unit,
    onBack: () -> Unit,
) {
    LifecycleStartEffect(model) {
        model.inFront()
        onStopOrDispose {}
    }
    if (writing != null) {
        NoteWritingScreen(writing, words, onClose = {
            if (writing.saver.unsaved) model.load() else model.wrote(writing.goodTitle, writing.editor.doc, writing.saver.version)
            onWritten()
        })
        return
    }
    OpenWhenReady(model.opener)
    val shown = model.shown
    var leaving by remember { mutableStateOf(false) }
    val leave = { if (model.uploader.busy) leaving = true else onBack() }
    BackHandler(model.uploader.busy, leave)
    if (leaving) StopAdding(onStop = onBack, onStay = { leaving = false })
    if (model.noteDeleted) LaunchedEffect(Unit) { onDeleted(shown?.note?.title.orEmpty()) }
    val snackbar = remember { SnackbarHostState() }
    model.deleted?.let { told ->
        val text = told.name?.let { stringResource(R.string.deleted, it) } ?: told.why ?: stringResource(R.string.not_deleted)
        LaunchedEffect(told) {
            snackbar.showSnackbar(text)
            model.toldDeleted(told)
        }
    }
    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = {
            TopAppBar(
                title = { Text(shown?.note?.courseCode ?: stringResource(R.string.note), Modifier.semantics { heading() }) },
                navigationIcon = {
                    IconButton(onClick = leave) { Icon(painterResource(R.drawable.ic_arrow_left), stringResource(R.string.back)) }
                },
                actions = {
                    val note = shown?.note
                    if (note != null && onWrite != null && remember(note) { canWrite(note) }) {
                        IconButton({ onWrite(note) }) { Icon(painterResource(R.drawable.ic_pencil), stringResource(R.string.edit)) }
                    }
                    IconButton(onClick = model::load, enabled = !model.loading) {
                        Icon(painterResource(R.drawable.ic_refresh_cw), stringResource(R.string.refresh))
                    }
                    if (note != null) NoteMenu(note, enabled = !model.deletingNote && !model.uploader.busy, model::deleteNote)
                },
            )
        },
    ) { bars ->
        val inside = Modifier.padding(bars)
        when {
            shown != null -> Column(inside.fillMaxSize()) {
                if (model.problem != null) NotRefreshed(model, words.moment(shown.at))
                PullToRefreshBox(model.loading, model::load, Modifier.fillMaxWidth().weight(1f)) { Body(shown, model, words) }
            }
            model.problem != null && !model.loading -> CouldNotLoad(model, inside)
            else -> Loading(inside)
        }
    }
}

@Composable
private fun NotRefreshed(model: NoteViewModel, at: String) = Notice(
    stringResource(R.string.not_refreshed, at),
    Colour.Warning,
    Colour.WarningSubtle,
    Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp),
    urgent = false,
    action = NoticeAction(stringResource(R.string.try_again), enabled = !model.loading, onClick = model::load),
)

@Composable
private fun CouldNotLoad(model: NoteViewModel, modifier: Modifier) {
    val why = when {
        model.gone -> R.string.note_gone
        model.problem == ApiResult.NoConnection -> R.string.notes_need_connection
        else -> R.string.something_wrong
    }
    val again = NoticeAction(stringResource(R.string.try_again), onClick = model::load)
    Notice(stringResource(why), Colour.Destructive, Colour.DestructiveSubtle, modifier.padding(16.dp), action = if (model.gone) null else again)
}

@Composable
private fun Body(shown: NoteViewModel.Shown, model: NoteViewModel, words: DateWords) {
    val note = shown.note
    val context = LocalContext.current
    BoxWithConstraints {
        val width = maxWidth - 32.dp
        LazyColumn(Modifier.fillMaxSize().testTag(NOTE), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp)) {
            item("title") {
                Text(note.title, Modifier.padding(bottom = 12.dp).semantics { heading() }, style = MaterialTheme.typography.headlineSmall)
            }
            if (shown.rows.isEmptyNote()) item("empty") { Small(stringResource(R.string.note_empty)) }
            else items(shown.rows, contentType = { it.kind }) { NoteRowView(it, width) }
            item("edit") {
                WebsiteLink(stringResource(R.string.edit_on_website)) { context.openWebsite("/courses/${note.courseId}/notes/${note.id}") }
            }
            item("attachments") {
                Text(
                    stringResource(R.string.attachments),
                    Modifier.padding(top = 16.dp, bottom = 8.dp).semantics { heading() },
                    style = MaterialTheme.typography.titleLarge,
                )
            }
            if (note.attachments.isEmpty()) item("no attachments") { Small(stringResource(R.string.no_attachments)) }
            items(note.attachments, { "file ${it.id}" }) { AttachmentRow(it, model, words) }
            items(model.uploader.all) { UploadRow(it, model.uploader) }
            item("add") { AddAttachment(model.uploader) }
        }
    }
}

@Composable
private fun AttachmentRow(attachment: Attachment, model: NoteViewModel, words: DateWords) {
    val opener = model.opener
    val file = StoredFile(FileKind.Attachment, attachment.id, attachment.fileName)
    val kind = kindOf(attachment.contentType)
    val about = listOfNotNull(
        kind?.let { stringResource(it.label) },
        LocalResources.current.size(attachment.sizeBytes),
        words.dayOfMonth(attachment.createdAt.inColombo().toLocalDate()),
        attachment.from?.let { stringResource(R.string.from_sender, it) },
    )
    Column(Modifier.padding(bottom = 8.dp)) {
        Card {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Row(
                    Modifier.weight(1f).clickable(role = Role.Button) { opener.open(file) }.heightIn(min = 56.dp).padding(12.dp, 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Icon(painterResource(kind?.icon ?: R.drawable.ic_file_text), null, Modifier.size(20.dp), tint = Colour.MutedForeground.value)
                    Column(Modifier.weight(1f)) {
                        Text(attachment.fileName, style = MaterialTheme.typography.titleSmall)
                        Small(about.joinToString(" · "))
                    }
                }
                AttachmentMenu(attachment) { model.delete(attachment) }
            }
        }
        OpeningLine(opener, file)
    }
}

@Composable
private fun AttachmentMenu(attachment: Attachment, onDelete: () -> Unit) = DeleteMenu(
    stringResource(R.string.actions_for, attachment.fileName),
    stringResource(R.string.delete),
    stringResource(R.string.delete_title, attachment.fileName),
    stringResource(R.string.attachment_delete_text),
    enabled = true,
    onDelete,
)

@Composable
private fun NoteMenu(note: Note, enabled: Boolean, onDelete: () -> Unit) {
    val files = note.attachments.size
    DeleteMenu(
        stringResource(R.string.actions_for_note),
        stringResource(R.string.delete_note),
        stringResource(R.string.delete_title, note.title),
        if (files == 0) stringResource(R.string.note_delete_text) else pluralStringResource(R.plurals.note_delete_text_files, files, files),
        enabled,
        onDelete,
    )
}

/** ⋮ with one thing in it, which asks first. */
@Composable
private fun DeleteMenu(label: String, action: String, title: String, text: String, enabled: Boolean, onDelete: () -> Unit) {
    var open by remember { mutableStateOf(false) }
    var asking by remember { mutableStateOf(false) }
    Box {
        IconButton({ open = true }, enabled = enabled) { Icon(painterResource(R.drawable.ic_ellipsis_vertical), label) }
        DropdownMenu(open, { open = false }) {
            DropdownMenuItem(
                { Text(action, color = Colour.Destructive.value) },
                onClick = {
                    open = false
                    asking = true
                },
            )
        }
    }
    if (!asking) return
    AlertDialog(
        onDismissRequest = { asking = false },
        title = { Text(title) },
        text = { Text(text) },
        dismissButton = { TextButton({ asking = false }) { Text(stringResource(R.string.cancel)) } },
        confirmButton = {
            TextButton({
                asking = false
                onDelete()
            }) { Text(stringResource(R.string.delete), color = Colour.Destructive.value) }
        },
    )
}

/** A file on its way, or why it wasn't added. */
@Composable
private fun UploadRow(upload: Upload, uploader: Uploader) {
    val name = upload.file.name
    Column(Modifier.padding(bottom = 8.dp)) {
        Card {
            Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val problem = upload.problem
                if (problem == null) {
                    val percent = upload.percent
                    val said = stringResource(R.string.adding, name)
                    // Without the number for TalkBack, which would read out every one.
                    Column(
                        Modifier.clearAndSetSemantics {
                            contentDescription = said
                            liveRegion = LiveRegionMode.Polite
                        },
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(name, style = MaterialTheme.typography.titleSmall)
                        if (percent == null) LinearProgressIndicator(Modifier.fillMaxWidth()) else LinearProgressIndicator({ percent / 100f }, Modifier.fillMaxWidth())
                        Small(if (percent == null) stringResource(R.string.loading) else stringResource(R.string.adding_percent, percent))
                    }
                    return@Column
                }
                Text(name, style = MaterialTheme.typography.titleSmall)
                val why = when (problem) {
                    UploadProblem.NotAllowed -> stringResource(R.string.attachment_not_allowed)
                    UploadProblem.TooBig -> stringResource(R.string.attachment_too_big)
                    UploadProblem.Unreadable -> stringResource(R.string.attachment_unreadable)
                    UploadProblem.NotAdded -> stringResource(R.string.attachment_not_added)
                    is UploadProblem.Refused -> problem.text
                }
                Notice(why, Colour.Destructive, Colour.DestructiveSubtle)
                Row(Modifier.align(Alignment.End)) {
                    TextButton({ uploader.dismiss(upload) }) { Text(stringResource(R.string.dismiss)) }
                    if (problem.canRetry) TextButton({ uploader.retry(upload) }) { Text(stringResource(R.string.retry)) }
                }
            }
        }
    }
}

/** The phone's own file picker: it gives the app the chosen files and nothing else, so no permission is needed. */
@Composable
private fun AddAttachment(uploader: Uploader) {
    val files = LocalContext.current.applicationContext.contentResolver
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { chosen -> uploader.add(chosen.map(files::picked)) }
    val context = LocalContext.current
    val none = stringResource(R.string.no_app_for_link)
    OutlinedButton(
        {
            try {
                picker.launch(ATTACHMENT_TYPES.values.distinct().toTypedArray())
            } catch (_: ActivityNotFoundException) {
                Toast.makeText(context, none, Toast.LENGTH_LONG).show()
            }
        },
        Modifier.padding(top = 8.dp).heightIn(min = 48.dp),
    ) {
        Icon(painterResource(R.drawable.ic_paperclip), null, Modifier.padding(end = 8.dp).size(20.dp))
        Text(stringResource(R.string.add_attachment))
    }
}

@Composable
private fun StopAdding(onStop: () -> Unit, onStay: () -> Unit) = AlertDialog(
    onDismissRequest = onStay,
    title = { Text(stringResource(R.string.stop_adding)) },
    text = { Text(stringResource(R.string.stop_adding_text)) },
    dismissButton = { TextButton(onStay) { Text(stringResource(R.string.keep_adding)) } },
    confirmButton = { TextButton(onStop) { Text(stringResource(R.string.stop)) } },
)

/** The website's words for the kinds of files (src/shared/attachment-kinds.ts). */
internal enum class AttachmentKind(@StringRes val label: Int, @DrawableRes val icon: Int) {
    Pdf(R.string.pdf, R.drawable.ic_file_text),
    Word(R.string.word, R.drawable.ic_file_text),
    Excel(R.string.excel, R.drawable.ic_file_spreadsheet),
    PowerPoint(R.string.powerpoint, R.drawable.ic_presentation),
    Photo(R.string.photo, R.drawable.ic_image),
}

/** Null for a type this version doesn't know. */
internal fun kindOf(contentType: String) = when (contentType) {
    "application/pdf" -> AttachmentKind.Pdf
    "application/msword", "$OFFICE.wordprocessingml.document" -> AttachmentKind.Word
    "application/vnd.ms-excel", "$OFFICE.spreadsheetml.sheet" -> AttachmentKind.Excel
    "application/vnd.ms-powerpoint", "$OFFICE.presentationml.presentation" -> AttachmentKind.PowerPoint
    "image/png", "image/jpeg" -> AttachmentKind.Photo
    else -> null
}

private const val OFFICE = "application/vnd.openxmlformats-officedocument"

/** "2.1 MB", or "18 KB": rounded up, as on the website. */
internal fun Resources.size(bytes: Long): String {
    val megabyte = 1024 * 1024
    return if (bytes >= megabyte) getString(R.string.megabytes, String.format(Locale.UK, "%.1f", bytes.toDouble() / megabyte))
    else getString(R.string.kilobytes, (bytes + 1023) / 1024)
}
