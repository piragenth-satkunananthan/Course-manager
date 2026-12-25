package dev.piragenth.coursemanager.ui.notes

import android.content.res.Resources
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleStartEffect
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.Attachment
import dev.piragenth.coursemanager.files.FileKind
import dev.piragenth.coursemanager.files.FileOpener
import dev.piragenth.coursemanager.files.OpenWhenReady
import dev.piragenth.coursemanager.files.OpeningLine
import dev.piragenth.coursemanager.files.StoredFile
import dev.piragenth.coursemanager.ui.Card
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.Loading
import dev.piragenth.coursemanager.ui.Notice
import dev.piragenth.coursemanager.ui.NoticeAction
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.WebsiteLink
import dev.piragenth.coursemanager.ui.inColombo
import dev.piragenth.coursemanager.ui.openWebsite
import dev.piragenth.coursemanager.ui.theme.Colour
import java.util.Locale

/** The scrolling part of a Note, for tests. */
const val NOTE = "note"

/** One Note, to read. It is written on the website. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NoteScreen(model: NoteViewModel, words: DateWords, onBack: () -> Unit) {
    LifecycleStartEffect(model) {
        model.inFront()
        onStopOrDispose {}
    }
    OpenWhenReady(model.opener)
    val shown = model.shown
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(shown?.note?.courseCode ?: stringResource(R.string.note), Modifier.semantics { heading() }) },
                navigationIcon = {
                    IconButton(onClick = onBack) { Icon(painterResource(R.drawable.ic_arrow_left), stringResource(R.string.back)) }
                },
                actions = {
                    IconButton(onClick = model::load, enabled = !model.loading) {
                        Icon(painterResource(R.drawable.ic_refresh_cw), stringResource(R.string.refresh))
                    }
                },
            )
        },
    ) { bars ->
        val inside = Modifier.padding(bars)
        when {
            shown != null -> Column(inside.fillMaxSize()) {
                if (model.problem != null) NotRefreshed(model, words.moment(shown.at))
                PullToRefreshBox(model.loading, model::load, Modifier.fillMaxWidth().weight(1f)) { Body(shown, model.opener, words) }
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
private fun Body(shown: NoteViewModel.Shown, opener: FileOpener, words: DateWords) {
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
            items(note.attachments, { "file ${it.id}" }) { AttachmentRow(it, opener, words) }
        }
    }
}

@Composable
private fun AttachmentRow(attachment: Attachment, opener: FileOpener, words: DateWords) {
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
            Row(
                Modifier.fillMaxWidth().clickable(role = Role.Button) { opener.open(file) }.heightIn(min = 56.dp).padding(12.dp, 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(painterResource(kind?.icon ?: R.drawable.ic_file_text), null, Modifier.size(20.dp), tint = Colour.MutedForeground.value)
                Column(Modifier.weight(1f)) {
                    Text(attachment.fileName, style = MaterialTheme.typography.titleSmall)
                    Small(about.joinToString(" · "))
                }
            }
        }
        OpeningLine(opener, file)
    }
}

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
