package dev.piragenth.coursemanager.ui.deadlines

import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.ui.CourseField
import dev.piragenth.coursemanager.ui.DateField
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.FormFrame
import dev.piragenth.coursemanager.ui.Loaded
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.TextArea
import dev.piragenth.coursemanager.ui.Tick
import dev.piragenth.coursemanager.ui.TimeField
import java.time.Instant
import java.time.LocalTime

/** Add or edit an Assignment or an Exam. */
@Composable
fun DeadlineForm(draft: DeadlineDraft, loaded: Loaded, model: StudentViewModel) {
    val words = DateWords(LocalResources.current, loaded.twelveHour)
    val title = when {
        draft.isAssignment -> if (draft.existing == null) R.string.add_assignment else R.string.edit_assignment
        else -> if (draft.existing == null) R.string.add_exam else R.string.edit_exam
    }
    val save = stringResource(if (draft.isAssignment) R.string.save_assignment else R.string.save_exam)
    FormFrame(draft, stringResource(title), save, words, onSave = { model.save(draft) }, onClose = model::closeForm) {
        CourseField(draft.courseId, loaded, draft.errors["courseId"], !draft.saving) { draft.courseId = it }
        TextArea(draft.title, R.string.title_required, draft.errors["title"], enabled = !draft.saving)
        if (draft.isAssignment) AssignmentFields(draft, loaded, model.now, words) else ExamFields(draft, loaded, model.now, words)
    }
}

@Composable
private fun AssignmentFields(draft: DeadlineDraft, loaded: Loaded, now: Instant, words: DateWords) {
    val default = loaded.settings.defaults.dueTime
    DateField(R.string.due_date_required, draft.date, draft.errors["dueDate"], !draft.saving, now, words) { draft.date = it }
    TimeField(
        R.string.due_time, draft.time, draft.errors["dueTime"], !draft.saving, loaded.twelveHour, words,
        help = if (default == LocalTime.of(23, 59)) stringResource(R.string.due_time_help) else stringResource(R.string.due_time_help_default, words.time(default)),
        canBeEmpty = true,
    ) { draft.time = it }
    TextArea(draft.submitWhere, R.string.where_to_submit, draft.errors["submitWhere"], stringResource(R.string.where_to_submit_help), !draft.saving)
    Tick(stringResource(R.string.group_work), draft.isGroupWork, !draft.saving) { draft.isGroupWork = it }
    TextArea(draft.description, R.string.description, draft.errors["description"], enabled = !draft.saving, lines = LONG)
}

@Composable
private fun ExamFields(draft: DeadlineDraft, loaded: Loaded, now: Instant, words: DateWords) {
    TextArea(draft.kindLabel, R.string.kind, draft.errors["kindLabel"], stringResource(R.string.exam_kind_help), !draft.saving)
    DateField(R.string.date, draft.date, draft.errors["date"], !draft.saving, now, words, stringResource(R.string.exam_date_help), canBeEmpty = true) { draft.date = it }
    TimeField(R.string.start_time, draft.time, draft.errors["startTime"], !draft.saving, loaded.twelveHour, words, canBeEmpty = true) { draft.time = it }
    TextArea(draft.location, R.string.location, draft.errors["location"], enabled = !draft.saving)
    TextArea(draft.topics, R.string.topics, draft.errors["topics"], enabled = !draft.saving, lines = LONG)
}

private val LONG = TextFieldLineLimits.MultiLine(3, 8)
