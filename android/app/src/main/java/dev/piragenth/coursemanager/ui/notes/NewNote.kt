package dev.piragenth.coursemanager.ui.notes

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.maxLength
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.ui.Notice
import dev.piragenth.coursemanager.ui.theme.Colour

/** A Note that isn't there yet: it needs a title first. [owner] is whose it is: another account signing in must not see it. */
class NewNote(val owner: String, val courseId: String, val courseCode: String) {
    val title = TextFieldState()
    var saving by mutableStateOf(false)
    var problem by mutableStateOf<Problem?>(null)

    sealed interface Problem {
        /** The server's own sentence, if it gave one. */
        class Refused(val why: String?) : Problem

        data object NoTitle : Problem

        /** It was sent and no answer came: it may be there all the same. */
        data object NoAnswer : Problem
    }
}

@Composable
fun NewNoteDialog(new: NewNote, onAdd: () -> Unit, onClose: () -> Unit) {
    val problem = new.problem
    AlertDialog(
        onDismissRequest = { if (!new.saving) onClose() },
        title = { Text(stringResource(R.string.add_note_to, new.courseCode)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                when (problem) {
                    is NewNote.Problem.Refused -> Notice(problem.why ?: stringResource(R.string.something_wrong), Colour.Destructive, Colour.DestructiveSubtle)
                    NewNote.Problem.NoAnswer -> Notice(stringResource(R.string.note_unsure), Colour.Warning, Colour.WarningSubtle)
                    NewNote.Problem.NoTitle, null -> Unit
                }
                OutlinedTextField(
                    new.title,
                    enabled = !new.saving,
                    label = { Text(stringResource(R.string.note_title)) },
                    isError = problem == NewNote.Problem.NoTitle,
                    supportingText = if (problem == NewNote.Problem.NoTitle) ({ Text(stringResource(R.string.enter_title)) }) else null,
                    inputTransformation = InputTransformation.maxLength(200),
                    lineLimits = TextFieldLineLimits.SingleLine,
                )
            }
        },
        dismissButton = { TextButton(onClose, enabled = !new.saving) { Text(stringResource(R.string.cancel)) } },
        confirmButton = { TextButton(onAdd, enabled = !new.saving) { Text(stringResource(if (new.saving) R.string.saving else R.string.add_note)) } },
    )
}
