package dev.piragenth.coursemanager.ui.deadlines

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.piragenth.coursemanager.AppParts
import dev.piragenth.coursemanager.api.AssignmentBody
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.api.DeadlineBody
import dev.piragenth.coursemanager.api.DeadlineItem
import dev.piragenth.coursemanager.api.ExamBody
import dev.piragenth.coursemanager.api.Note
import dev.piragenth.coursemanager.ui.Form
import dev.piragenth.coursemanager.ui.FormNotice
import dev.piragenth.coursemanager.ui.notes.NewNote
import dev.piragenth.coursemanager.ui.notes.edit.NoteWriting
import dev.piragenth.coursemanager.ui.timetable.ClassDraft
import java.time.LocalDate
import java.time.LocalTime

/**
 * The open form. It outlives the sign-in, so what was typed is still there when the server ends the session and
 * the Student signs in again. In memory only: a description, a topic or a Zoom link may not be written to the phone (A9).
 */
class Drafts : ViewModel() {
    var open by mutableStateOf<DeadlineDraft?>(null)
    var ofClass by mutableStateOf<ClassDraft?>(null)
    var note by mutableStateOf<NoteWriting?>(null)
    var newNote by mutableStateOf<NewNote?>(null)

    fun write(note: Note, owner: String, parts: AppParts) {
        this.note = NoteWriting(note, owner, parts.api, viewModelScope, parts.clock)
    }

    fun closeNote() {
        note?.saver?.stop()
        note = null
    }

    /** An unsaved Note also outlives the app being closed by the phone, see [NoteWriting.kept]. */
    fun keeper(parts: AppParts) = Saver<Drafts, String>(
        save = { it.note?.kept() },
        restore = { kept -> apply { if (note == null) note = NoteWriting.from(kept, parts.api, viewModelScope, parts.clock) } },
    )
}

/**
 * A new Deadline of a [type], or a change to [existing]. [owner] is whose it is: another account signing in must not see it.
 * [known]: those of its type there were when it was opened. [from]: the Possibly Missed message it is added from.
 */
class DeadlineDraft(
    val type: String,
    val owner: String,
    existing: DeadlineItem?,
    val known: Set<String>,
    courseId: String = "",
    description: String = "",
    var from: String? = null,
) : Form {
    val isAssignment = type == Deadline.ASSIGNMENT
    var existing by mutableStateOf(existing)
    var courseId by mutableStateOf(courseId)
    val title = TextFieldState()

    /** An Assignment's due date and time, or an Exam's date and start time. */
    var date by mutableStateOf<LocalDate?>(null)
    var time by mutableStateOf<LocalTime?>(null)

    // Only an Assignment's
    val submitWhere = TextFieldState()
    var isGroupWork by mutableStateOf(false)
    val description = TextFieldState(description)

    // Only an Exam's
    val kindLabel = TextFieldState()
    val location = TextFieldState()
    val topics = TextFieldState()

    override var saving by mutableStateOf(false)
    override var notice by mutableStateOf<FormNotice?>(null)
    override var errors by mutableStateOf<Map<String, String>>(emptyMap())

    /** A new one that was sent and got no answer: it may be on the server all the same. */
    var unanswered: DeadlineBody? = null

    private var start: DeadlineBody

    init {
        existing?.let(::fill)
        start = body
    }

    val body: DeadlineBody
        get() = if (isAssignment) AssignmentBody(
            courseId = courseId,
            title = title.text.toString(),
            dueDate = date?.toString().orEmpty(),
            dueTime = time?.toString().orEmpty(),
            submitWhere = submitWhere.text.toString(),
            isGroupWork = isGroupWork,
            description = description.text.toString(),
        ) else ExamBody(
            courseId = courseId,
            title = title.text.toString(),
            kindLabel = kindLabel.text.toString(),
            date = date?.toString().orEmpty(),
            startTime = time?.toString().orEmpty(),
            location = location.text.toString(),
            topics = topics.text.toString(),
        )

    override val changed get() = body != start

    /** It changed meanwhile: the form starts again from the latest values. */
    fun reload(item: DeadlineItem) {
        existing = item
        fill(item)
        start = body
    }

    private fun fill(item: DeadlineItem) {
        courseId = item.courseId
        title.setTextAndPlaceCursorAtEnd(item.title)
        date = item.localDate
        time = if (isAssignment) item.dueTime else item.startTime
        submitWhere.setTextAndPlaceCursorAtEnd(item.submitWhere.orEmpty())
        isGroupWork = item.isGroupWork
        description.setTextAndPlaceCursorAtEnd(item.description.orEmpty())
        kindLabel.setTextAndPlaceCursorAtEnd(item.kindLabel.orEmpty())
        location.setTextAndPlaceCursorAtEnd(item.location.orEmpty())
        topics.setTextAndPlaceCursorAtEnd(item.topics.orEmpty())
    }
}
