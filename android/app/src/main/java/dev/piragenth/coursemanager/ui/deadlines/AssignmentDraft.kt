package dev.piragenth.coursemanager.ui.deadlines

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import dev.piragenth.coursemanager.api.AssignmentBody
import dev.piragenth.coursemanager.api.DeadlineItem
import java.time.LocalDate
import java.time.LocalTime

/**
 * The open Assignment form. It outlives the sign-in, so what was typed is still there when the server ends the session and
 * the Student signs in again. In memory only: a description may not be written to the phone (A9).
 */
class Drafts : ViewModel() {
    var open by mutableStateOf<AssignmentDraft?>(null)
}

/** What the form says above its fields. [text] is the server's own sentence. */
sealed interface FormNotice {
    data class Refused(val text: String?) : FormNotice

    data class Reloaded(val text: String) : FormNotice

    data object NoConnection : FormNotice
}

/**
 * A new Assignment, or a change to [existing]. [owner] is whose it is: another account signing in must not see it. [known]:
 * the Assignments there were when it was opened.
 */
class AssignmentDraft(val owner: String, existing: DeadlineItem?, val known: Set<String>) {
    var existing by mutableStateOf(existing)
    var courseId by mutableStateOf("")
    val title = TextFieldState()
    var dueDate by mutableStateOf<LocalDate?>(null)
    var dueTime by mutableStateOf<LocalTime?>(null)
    val submitWhere = TextFieldState()
    var isGroupWork by mutableStateOf(false)
    val description = TextFieldState()

    var saving by mutableStateOf(false)
    var notice by mutableStateOf<FormNotice?>(null)

    /** The server's message for each field, by its name in the API. */
    var errors by mutableStateOf<Map<String, String>>(emptyMap())

    /** A new Assignment that was sent and got no answer: it may be on the server all the same. */
    var unanswered: AssignmentBody? = null

    private var start: AssignmentBody

    init {
        existing?.let(::fill)
        start = body
    }

    val body
        get() = AssignmentBody(
            courseId = courseId,
            title = title.text.toString(),
            dueDate = dueDate?.toString().orEmpty(),
            dueTime = dueTime?.toString().orEmpty(),
            submitWhere = submitWhere.text.toString(),
            isGroupWork = isGroupWork,
            description = description.text.toString(),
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
        dueDate = item.dueDate
        dueTime = item.dueTime
        submitWhere.setTextAndPlaceCursorAtEnd(item.submitWhere.orEmpty())
        isGroupWork = item.isGroupWork
        description.setTextAndPlaceCursorAtEnd(item.description.orEmpty())
    }
}
