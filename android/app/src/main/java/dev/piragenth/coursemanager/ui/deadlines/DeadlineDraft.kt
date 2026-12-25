package dev.piragenth.coursemanager.ui.deadlines

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import dev.piragenth.coursemanager.api.AssignmentBody
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.api.DeadlineBody
import dev.piragenth.coursemanager.api.DeadlineItem
import dev.piragenth.coursemanager.api.ExamBody
import java.time.LocalDate
import java.time.LocalTime

/**
 * The open Assignment or Exam form. It outlives the sign-in, so what was typed is still there when the server ends the session and
 * the Student signs in again. In memory only: a description or topic may not be written to the phone (A9).
 */
class Drafts : ViewModel() {
    var open by mutableStateOf<DeadlineDraft?>(null)
}

/** What the form says above its fields. [text] is the server's own sentence. */
sealed interface FormNotice {
    data class Refused(val text: String?) : FormNotice

    data class Reloaded(val text: String) : FormNotice

    data object NoConnection : FormNotice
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
) {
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

    var saving by mutableStateOf(false)
    var notice by mutableStateOf<FormNotice?>(null)

    /** The server's message for each field, by its name in the API. */
    var errors by mutableStateOf<Map<String, String>>(emptyMap())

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

    val changed get() = body != start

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
