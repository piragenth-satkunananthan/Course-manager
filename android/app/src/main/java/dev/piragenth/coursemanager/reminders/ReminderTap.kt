package dev.piragenth.coursemanager.reminders

import android.content.Intent
import androidx.compose.runtime.mutableStateListOf
import androidx.lifecycle.ViewModel
import dev.piragenth.coursemanager.api.Deadline

const val REMINDER_SCHEME = "reminder"
const val SUBMIT = "submit"

/** A reminder that was tapped, or its Mark submitted button ([submit]). */
data class ReminderTap(val type: String, val id: String, val submit: Boolean)

private val UUID = Regex("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")

/**
 * The reminder that opened the app: `reminder://assignment/<id>`, with `?submit` for the button. Any app can send one, so
 * anything else is null, and the id is only ever looked up among the Student's own. From Recents, Android sends an old one again.
 */
fun Intent.reminderTap(): ReminderTap? {
    val uri = data?.takeIf { it.scheme == REMINDER_SCHEME && flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0 } ?: return null
    val type = uri.host?.takeIf { it == Deadline.ASSIGNMENT || it == Deadline.EXAM } ?: return null
    val id = uri.path?.removePrefix("/")?.takeIf(UUID::matches) ?: return null
    return ReminderTap(type, id, submit = type == Deadline.ASSIGNMENT && uri.query == SUBMIT)
}

/** The activity's, so a tap waits for the sign-in, the connection or an open form. */
class Taps : ViewModel() {
    private val waiting = mutableStateListOf<ReminderTap>()

    /** The one to follow now. */
    val open get() = waiting.firstOrNull()

    /** Only the newest item is opened, but every Mark submitted is done, one after the other. */
    fun add(tap: ReminderTap) {
        waiting.removeAll { !it.submit }
        if (tap !in waiting) waiting += tap
    }

    fun done(tap: ReminderTap) {
        waiting -= tap
    }

    fun clear() = waiting.clear()
}
