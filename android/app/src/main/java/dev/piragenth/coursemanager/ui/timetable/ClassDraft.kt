package dev.piragenth.coursemanager.ui.timetable

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.piragenth.coursemanager.api.ClassChange
import dev.piragenth.coursemanager.api.Occurrence
import dev.piragenth.coursemanager.api.SessionChange
import dev.piragenth.coursemanager.ui.Form
import dev.piragenth.coursemanager.ui.FormNotice
import java.time.LocalDate
import java.time.LocalTime

/** The open form for one class. [owner] is whose it is: another account signing in must not see it. */
sealed class ClassDraft(val owner: String, o: Occurrence?) : Form {
    /** The class; null while adding an extra one. */
    var o by mutableStateOf(o)
    override var saving by mutableStateOf(false)
    override var notice by mutableStateOf<FormNotice?>(null)
    override var errors by mutableStateOf<Map<String, String>>(emptyMap())
}

/** A new day, times and place for a class, or an extra class. [day]: where it starts. */
class TimesDraft(owner: String, o: Occurrence?, day: LocalDate) : ClassDraft(owner, o) {
    // Only for a new extra class; empty until chosen
    var courseId by mutableStateOf("")
    var kind by mutableStateOf("")

    var date by mutableStateOf<LocalDate?>(day)
    var start by mutableStateOf(o?.startTime)
    var end by mutableStateOf(o?.endTime)
    val location = TextFieldState(o?.location.orEmpty())

    /** The change that is there already, which the server lets no other one stand beside. */
    var changeId = o?.sessionChangeId
        private set
    var changeVersion = o?.sessionChangeVersion
        private set

    /** Sent without an answer: it may be on the server all the same. */
    var unanswered: ClassChange? = null

    /** The extra classes there were on that day just before [unanswered] was sent. */
    var known: Set<String> = emptySet()

    /** What is typed, without which class it is about. */
    val body: ClassChange
        get() {
            val (day, from, to) = listOf(date, start, end).map { it?.toString().orEmpty() }
            val place = location.text.toString()
            val o = o ?: return ClassChange(ClassChange.EXTRA, courseId = courseId, sessionKind = kind, date = day, start = from, end = to, location = place)
            val kind = if (o.classSessionId == null) ClassChange.EXTRA else ClassChange.RESCHEDULE
            return ClassChange(kind, newDate = day, newStart = from, newEnd = to, newLocation = place)
        }

    private var first = body
    override val changed get() = body != first

    /** This is the change to save over. */
    fun over(id: String?, version: Int?) {
        changeId = id
        changeVersion = version
    }

    /** It changed meanwhile: the form starts again from the server's values. A cancel has none, so what was typed stays. */
    fun reload(now: SessionChange) {
        over(now.id, now.version)
        if (now.kind == ClassChange.CANCEL) return
        date = now.newDate
        start = now.newStartTime
        end = now.newEndTime
        location.setTextAndPlaceCursorAtEnd(now.newLocation.orEmpty())
        first = body
    }
}

/** The Zoom link of one class, or of its class of every week. */
class LinkDraft(owner: String, o: Occurrence) : ClassDraft(owner, o) {
    private val first = o.onlineLink.orEmpty() to o.onlineLinkEvery
    val link = TextFieldState(first.first)
    var every by mutableStateOf(first.second)
    override val changed get() = link.text.toString() to every != first
}
