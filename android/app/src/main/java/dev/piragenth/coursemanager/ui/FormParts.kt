package dev.piragenth.coursemanager.ui

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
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
import dev.piragenth.coursemanager.ui.theme.Colour
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneOffset

/** What the form says above its fields. [Refused] and [Reloaded] have the server's own sentence. */
sealed interface FormNotice {
    data class Refused(val text: String?) : FormNotice

    data class Reloaded(val text: String) : FormNotice

    /** The app's own sentence, about [day] if it names one. */
    data class Own(@field:StringRes val text: Int, val day: LocalDate? = null) : FormNotice

    data object NoConnection : FormNotice
}

/** What is typed in an open form. In memory only (A9), so not with `rememberTextFieldState`, which Android writes to disk. */
interface Form {
    val saving: Boolean
    val notice: FormNotice?

    /** The server's message for each field, by its name in the API. */
    val errors: Map<String, String>

    /** Would closing it lose something? */
    val changed: Boolean
}

/** A form over the whole screen: a swipe can't close it, and Close asks when something was typed. [save]: the word on its button. */
@Composable
fun FormFrame(form: Form, title: String, save: String, words: DateWords, onSave: () -> Unit, onClose: () -> Unit, fields: @Composable ColumnScope.() -> Unit) {
    var leaving by remember { mutableStateOf(false) }
    val close = { if (form.saving) Unit else if (form.changed) leaving = true else onClose() }
    Dialog(close, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            Column(Modifier.safeDrawingPadding()) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(close) { Icon(painterResource(R.drawable.ic_x), stringResource(R.string.close)) }
                    Text(title, Modifier.weight(1f).padding(vertical = 8.dp).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                }
                Fields(form, save, words, onSave, fields)
            }
        }
        if (leaving) {
            AlertDialog(
                onDismissRequest = { leaving = false },
                title = { Text(stringResource(R.string.discard)) },
                dismissButton = { TextButton({ leaving = false }) { Text(stringResource(R.string.keep_editing)) } },
                confirmButton = { TextButton(onClose) { Text(stringResource(R.string.discard_confirm)) } },
            )
        }
    }
}

@Composable
private fun Fields(form: Form, save: String, words: DateWords, onSave: () -> Unit, fields: @Composable ColumnScope.() -> Unit) {
    val keyboard = LocalSoftwareKeyboardController.current
    val scroll = rememberScrollState()
    LaunchedEffect(form.notice) { if (form.notice != null) scroll.animateScrollTo(0) }
    Column(Modifier.verticalScroll(scroll).padding(start = 16.dp, end = 16.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        when (val notice = form.notice) {
            is FormNotice.Refused -> Failed(notice.text ?: stringResource(R.string.something_wrong))
            FormNotice.NoConnection -> Failed(stringResource(R.string.form_no_connection))
            is FormNotice.Reloaded -> Notice(notice.text, Colour.Warning, Colour.WarningSubtle)
            is FormNotice.Own -> Notice(stringResource(notice.text, notice.day?.let(words::day).orEmpty()), Colour.Warning, Colour.WarningSubtle)
            null -> Unit
        }
        fields()
        Button(
            onClick = {
                keyboard?.hide() // or it covers the message
                onSave()
            },
            Modifier.fillMaxWidth().heightIn(min = 48.dp),
            enabled = !form.saving,
            shape = MaterialTheme.shapes.medium,
        ) { Text(if (form.saving) stringResource(R.string.saving) else save) }
    }
}

@Composable
private fun Failed(text: String) = Notice(text, Colour.Destructive, Colour.DestructiveSubtle)

/** One line of typed text, unless [lines] says otherwise. */
@Composable
fun TextArea(
    state: TextFieldState,
    @StringRes label: Int,
    error: String?,
    help: String? = null,
    enabled: Boolean,
    lines: TextFieldLineLimits = TextFieldLineLimits.SingleLine,
    keyboard: KeyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
) {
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
        keyboardOptions = keyboard,
    )
}

/** A field that is chosen, not typed. Its label, value and message are read out as one. */
@Composable
fun Chosen(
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

/** One of a few: [choices] with the word for each. */
@Composable
fun <T> Pick(@StringRes label: Int, value: String?, choices: List<Pair<T, String>>, error: String?, enabled: Boolean, onPick: (T) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        Chosen(label, value ?: stringResource(R.string.choose), R.drawable.ic_chevron_down, error, enabled, role = Role.DropdownList) { open = true }
        DropdownMenu(open, { open = false }) {
            for ((choice, word) in choices) {
                DropdownMenuItem(
                    { Text(word) },
                    onClick = {
                        open = false
                        onPick(choice)
                    },
                )
            }
        }
    }
}

@Composable
fun CourseField(courseId: String, loaded: Loaded, error: String?, enabled: Boolean, onPick: (String) -> Unit) =
    Pick(R.string.course_required, loaded.courses.find { it.id == courseId }?.code, loaded.courses.map { it.id to it.code }, error, enabled, onPick)

/** A date that [canBeEmpty] has a button to take it away. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DateField(
    @StringRes label: Int,
    date: LocalDate?,
    error: String?,
    enabled: Boolean,
    now: Instant,
    words: DateWords,
    help: String? = null,
    canBeEmpty: Boolean = false,
    onPick: (LocalDate?) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Column {
        val none = stringResource(if (canBeEmpty) R.string.none_chosen else R.string.choose)
        Chosen(label, date?.let(words::dayAndYear) ?: none, R.drawable.ic_calendar_clock, error, enabled, help) { open = true }
        if (date != null && canBeEmpty) Remove(R.string.remove_date, enabled) { onPick(null) }
    }
    if (!open) return
    // The picker counts in UTC days. "Today" is Colombo's, whatever the phone's time zone.
    val shown = (date ?: now.inColombo().toLocalDate()).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
    val picker = rememberDatePickerState(initialSelectedDateMillis = shown)
    DatePickerDialog(
        onDismissRequest = { open = false },
        dismissButton = { TextButton({ open = false }) { Text(stringResource(R.string.cancel)) } },
        confirmButton = {
            TextButton({
                onPick(picker.selectedDateMillis?.let { Instant.ofEpochMilli(it).atOffset(ZoneOffset.UTC).toLocalDate() })
                open = false
            }) { Text(stringResource(R.string.ok)) }
        },
    ) { DatePicker(picker, Modifier.verticalScroll(rememberScrollState())) }
}

/** A time that [canBeEmpty] has a button to take it away. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TimeField(
    @StringRes label: Int,
    time: LocalTime?,
    error: String?,
    enabled: Boolean,
    twelveHour: Boolean,
    words: DateWords,
    help: String? = null,
    canBeEmpty: Boolean = false,
    onPick: (LocalTime?) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Column {
        val none = stringResource(if (canBeEmpty) R.string.none_chosen else R.string.choose)
        Chosen(label, time?.let(words::time) ?: none, R.drawable.ic_clock, error, enabled, help) { open = true }
        if (time != null && canBeEmpty) Remove(R.string.remove_time, enabled) { onPick(null) }
    }
    if (!open) return
    val start = time ?: LocalTime.NOON
    val picker = rememberTimePickerState(start.hour, start.minute, is24Hour = !twelveHour)
    AlertDialog(
        onDismissRequest = { open = false },
        title = { Text(stringResource(label)) },
        text = { TimeInput(picker) },
        dismissButton = { TextButton({ open = false }) { Text(stringResource(R.string.cancel)) } },
        confirmButton = {
            TextButton({
                onPick(LocalTime.of(picker.hour, picker.minute))
                open = false
            }) { Text(stringResource(R.string.ok)) }
        },
    )
}

@Composable
private fun Remove(@StringRes label: Int, enabled: Boolean, onRemove: () -> Unit) =
    TextButton(onRemove, Modifier.heightIn(min = 48.dp), enabled) { Text(stringResource(label)) }

/** A choice of yes or no; the whole line can be tapped. */
@Composable
fun Tick(label: String, on: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().toggleable(on, enabled = enabled, role = Role.Checkbox, onValueChange = onChange).heightIn(min = 48.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(on, onCheckedChange = null, enabled = enabled)
        Text(label, Modifier.padding(start = 12.dp))
    }
}
