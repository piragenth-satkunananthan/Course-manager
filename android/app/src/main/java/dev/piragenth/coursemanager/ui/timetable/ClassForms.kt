package dev.piragenth.coursemanager.ui.timetable

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.Occurrence
import dev.piragenth.coursemanager.ui.CourseField
import dev.piragenth.coursemanager.ui.DateField
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.FormFrame
import dev.piragenth.coursemanager.ui.Loaded
import dev.piragenth.coursemanager.ui.Pick
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.TextArea
import dev.piragenth.coursemanager.ui.Tick
import dev.piragenth.coursemanager.ui.TimeField

/** Another day, time or place for one class, an extra class, or a Zoom link. */
@Composable
fun ClassForm(draft: ClassDraft, loaded: Loaded, model: StudentViewModel) {
    val words = DateWords(LocalResources.current, loaded.twelveHour)
    val o = draft.o
    // As it is now: after "this just changed" the Student sees here what it changed to.
    val now = o?.let { loaded.occurrence(it.key.toString()) ?: it }
    val title = when {
        draft is LinkDraft -> stringResource(if (o?.onlineLink == null) R.string.add_link_title else R.string.change_link_title)
        now == null -> stringResource(R.string.add_extra_class)
        else -> stringResource(R.string.reschedule_title, className(now))
    }
    val save = stringResource(if (draft is LinkDraft) R.string.save_link else if (o == null) R.string.add_extra_class else R.string.save)
    FormFrame(draft, title, save, words, onSave = { model.save(draft) }, onClose = model::closeClassForm) {
        if (now != null) About(now, model, words, named = draft is LinkDraft)
        when (draft) {
            is TimesDraft -> Times(draft, loaded, model, words)
            is LinkDraft -> Link(draft)
        }
    }
}

/** Which class it is, and what has happened to it. */
@Composable
private fun About(o: Occurrence, model: StudentViewModel, words: DateWords, named: Boolean) {
    Column {
        val time = stringResource(R.string.from_to, words.time(o.startTime), words.time(o.endTime))
        Small(listOfNotNull(if (named) className(o) else null, "${words.day(o.date)}, $time", o.location).joinToString(" · "))
        ClassBadges(o, model, words)
    }
}

@Composable
private fun Times(draft: TimesDraft, loaded: Loaded, model: StudentViewModel, words: DateWords) {
    val enabled = !draft.saving
    /** The server's names differ for a new extra class. */
    fun error(changed: String, extra: String) = draft.errors[changed] ?: draft.errors[extra]
    if (draft.o == null) {
        CourseField(draft.courseId, loaded, draft.errors["courseId"], enabled) { draft.courseId = it }
        val kinds = listOf("lecture", "tutorial", "lab").map { it to kindName(it) }
        Pick(R.string.kind_required, kinds.find { it.first == draft.kind }?.second, kinds, draft.errors["sessionKind"], enabled) { draft.kind = it }
    }
    DateField(R.string.date_required, draft.date, error("newDate", "date"), enabled, model.now, words) { draft.date = it }
    TimeField(R.string.start_required, draft.start, error("newStart", "start"), enabled, loaded.twelveHour, words) { draft.start = it }
    TimeField(R.string.end_required, draft.end, error("newEnd", "end"), enabled, loaded.twelveHour, words) { draft.end = it }
    TextArea(draft.location, R.string.location, error("newLocation", "location"), enabled = enabled)
}

@Composable
private fun Link(draft: LinkDraft) {
    TextArea(
        draft.link, R.string.zoom_link_required, draft.errors["link"], stringResource(R.string.zoom_link_help), !draft.saving,
        keyboard = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Uri),
    )
    val o = draft.o ?: return
    if (o.classSessionId != null) Tick(stringResource(R.string.every_class, className(o)), draft.every, !draft.saving) { draft.every = it }
}
