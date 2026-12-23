package dev.piragenth.coursemanager.ui.deadlines

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextFieldLabelPosition
import androidx.compose.material3.TimeInput
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.FieldError
import dev.piragenth.coursemanager.ui.Loaded
import dev.piragenth.coursemanager.ui.Notice
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.inColombo
import dev.piragenth.coursemanager.ui.theme.Colour
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneOffset

/** Add or edit an Assignment, over the whole screen: a swipe can't close it, and Close asks when something was typed. */
@Composable
fun AssignmentForm(draft: AssignmentDraft, loaded: Loaded, model: StudentViewModel) {
    var leaving by remember { mutableStateOf(false) }
    val close = { if (draft.saving) Unit else if (draft.changed) leaving = true else model.closeForm() }
    Dialog(close, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            Column(Modifier.safeDrawingPadding()) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(close) { Icon(painterResource(R.drawable.ic_x), stringResource(R.string.close)) }
                    Text(
                        stringResource(if (draft.existing == null) R.string.add_assignment else R.string.edit_assignment),
                        Modifier.weight(1f).padding(vertical = 8.dp).semantics { heading() },
                        style = MaterialTheme.typography.titleLarge,
                    )
                }
                Fields(draft, loaded, model)
            }
        }
        if (leaving) {
            AlertDialog(
                onDismissRequest = { leaving = false },
                title = { Text(stringResource(R.string.discard)) },
                dismissButton = { TextButton({ leaving = false }) { Text(stringResource(R.string.keep_editing)) } },
                confirmButton = { TextButton(model::closeForm) { Text(stringResource(R.string.discard_confirm)) } },
            )
        }
    }
}

@Composable
private fun Fields(draft: AssignmentDraft, loaded: Loaded, model: StudentViewModel) {
    val words = DateWords(LocalResources.current, loaded.twelveHour)
    val keyboard = LocalSoftwareKeyboardController.current
    val scroll = rememberScrollState()
    LaunchedEffect(draft.notice) { if (draft.notice != null) scroll.animateScrollTo(0) }
    Column(Modifier.verticalScroll(scroll).padding(start = 16.dp, end = 16.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        when (val notice = draft.notice) {
            is FormNotice.Refused -> Failed(notice.text ?: stringResource(R.string.something_wrong))
            FormNotice.NoConnection -> Failed(stringResource(R.string.form_no_connection))
            is FormNotice.Reloaded -> Notice(notice.text, Colour.Warning, Colour.WarningSubtle)
            null -> Unit
        }
        CourseField(draft, loaded)
        TextArea(draft.title, R.string.title_required, draft.errors["title"], enabled = !draft.saving, lines = TextFieldLineLimits.SingleLine)
        DateField(draft, model.now, words)
        TimeField(draft, loaded, words)
        TextArea(
            draft.submitWhere, R.string.where_to_submit, draft.errors["submitWhere"], stringResource(R.string.where_to_submit_help),
            !draft.saving, TextFieldLineLimits.SingleLine,
        )
        Row(
            Modifier
                .fillMaxWidth()
                .toggleable(draft.isGroupWork, enabled = !draft.saving, role = Role.Checkbox) { draft.isGroupWork = it }
                .heightIn(min = 48.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Checkbox(draft.isGroupWork, onCheckedChange = null, enabled = !draft.saving)
            Text(stringResource(R.string.group_work), Modifier.padding(start = 12.dp))
        }
        TextArea(draft.description, R.string.description, draft.errors["description"], enabled = !draft.saving, lines = TextFieldLineLimits.MultiLine(3, 8))
        Button(
            onClick = {
                keyboard?.hide() // or it covers the message
                model.save(draft)
            },
            Modifier.fillMaxWidth().heightIn(min = 48.dp),
            enabled = !draft.saving,
            shape = MaterialTheme.shapes.medium,
        ) { Text(stringResource(if (draft.saving) R.string.saving else R.string.save_assignment)) }
    }
}

@Composable
private fun Failed(text: String) = Notice(text, Colour.Destructive, Colour.DestructiveSubtle)

@Composable
private fun TextArea(state: TextFieldState, @StringRes label: Int, error: String?, help: String? = null, enabled: Boolean, lines: TextFieldLineLimits) {
    OutlinedTextField(
        state = state,
        modifier = Modifier.fillMaxWidth().semantics { error?.let { error(it) } },
        enabled = enabled,
        labelPosition = TextFieldLabelPosition.Above(),
        label = { Text(stringResource(label)) },
        isError = error != null,
        supportingText = if (error != null) ({ FieldError(error) }) else help?.let { { Text(it) } },
        lineLimits = lines,
        shape = MaterialTheme.shapes.small,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
    )
}

/** A field that is chosen, not typed. Its label, value and message are read out as one. */
@Composable
private fun Chosen(
    @StringRes label: Int,
    value: String,
    @DrawableRes icon: Int,
    error: String?,
    enabled: Boolean,
    help: String? = null,
    role: Role = Role.Button,
    onClick: () -> Unit,
) {
    Column(
        Modifier.fillMaxWidth().clickable(enabled, role = role, onClick = onClick).semantics { error?.let { error(it) } },
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        val colour = if (error != null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant
        Text(stringResource(label), Modifier.padding(start = 4.dp), color = colour, style = MaterialTheme.typography.bodyMedium)
        Surface(
            shape = MaterialTheme.shapes.small,
            color = MaterialTheme.colorScheme.background,
            border = BorderStroke(1.dp, if (error != null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.outline),
        ) {
            Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(value, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                Icon(painterResource(icon), null, Modifier.size(20.dp), tint = Colour.MutedForeground.value)
            }
        }
        if (error != null) FieldError(error, Modifier.padding(horizontal = 16.dp)) else if (help != null) Small(help, Modifier.padding(horizontal = 16.dp))
    }
}

@Composable
private fun CourseField(draft: AssignmentDraft, loaded: Loaded) {
    var open by remember { mutableStateOf(false) }
    val course = loaded.courses.find { it.id == draft.courseId }
    Box {
        Chosen(
            R.string.course_required, course?.code ?: stringResource(R.string.choose), R.drawable.ic_chevron_down, draft.errors["courseId"], !draft.saving,
            role = Role.DropdownList,
        ) { open = true }
        DropdownMenu(open, { open = false }) {
            for (choice in loaded.courses) {
                DropdownMenuItem(
                    { Text(choice.code) },
                    onClick = {
                        open = false
                        draft.courseId = choice.id
                    },
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DateField(draft: AssignmentDraft, now: Instant, words: DateWords) {
    var open by remember { mutableStateOf(false) }
    val date = draft.dueDate
    Chosen(
        R.string.due_date_required, date?.let(words::dayAndYear) ?: stringResource(R.string.choose), R.drawable.ic_calendar_clock,
        draft.errors["dueDate"], !draft.saving,
    ) { open = true }
    if (!open) return
    // The picker counts in UTC days. "Today" is Colombo's, whatever the phone's time zone.
    val shown = (date ?: now.inColombo().toLocalDate()).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
    val picker = rememberDatePickerState(initialSelectedDateMillis = shown)
    DatePickerDialog(
        onDismissRequest = { open = false },
        dismissButton = { TextButton({ open = false }) { Text(stringResource(R.string.cancel)) } },
        confirmButton = {
            TextButton({
                draft.dueDate = picker.selectedDateMillis?.let { Instant.ofEpochMilli(it).atOffset(ZoneOffset.UTC).toLocalDate() }
                open = false
            }) { Text(stringResource(R.string.ok)) }
        },
    ) { DatePicker(picker, Modifier.verticalScroll(rememberScrollState())) }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TimeField(draft: AssignmentDraft, loaded: Loaded, words: DateWords) {
    var open by remember { mutableStateOf(false) }
    val time = draft.dueTime
    val default = loaded.settings.defaults.dueTime
    Column {
        Chosen(
            R.string.due_time, time?.let(words::time) ?: stringResource(R.string.no_time), R.drawable.ic_clock, draft.errors["dueTime"], !draft.saving,
            help = if (default == LocalTime.of(23, 59)) stringResource(R.string.due_time_help) else stringResource(R.string.due_time_help_default, words.time(default)),
        ) { open = true }
        if (time != null) {
            TextButton({ draft.dueTime = null }, Modifier.heightIn(min = 48.dp), enabled = !draft.saving) { Text(stringResource(R.string.remove_time)) }
        }
    }
    if (!open) return
    val start = time ?: LocalTime.NOON
    val picker = rememberTimePickerState(start.hour, start.minute, is24Hour = !loaded.twelveHour)
    AlertDialog(
        onDismissRequest = { open = false },
        title = { Text(stringResource(R.string.due_time)) },
        text = { TimeInput(picker) },
        dismissButton = { TextButton({ open = false }) { Text(stringResource(R.string.cancel)) } },
        confirmButton = {
            TextButton({
                draft.dueTime = LocalTime.of(picker.hour, picker.minute)
                open = false
            }) { Text(stringResource(R.string.ok)) }
        },
    )
}
