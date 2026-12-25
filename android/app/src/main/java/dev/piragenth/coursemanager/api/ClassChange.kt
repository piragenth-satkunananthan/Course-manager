package dev.piragenth.coursemanager.api

import java.time.LocalDate
import java.time.LocalTime
import kotlinx.serialization.Serializable

/**
 * The body of `POST /session-changes`, and with [expectedVersion] of `PATCH /session-changes/:id`. As typed: the server checks
 * it. What isn't set is left out, because the server refuses a field too many. [date] is the class's day before any change.
 */
@Serializable
data class ClassChange(
    val kind: String,
    val classSessionId: String? = null,
    val date: String? = null,
    val newDate: String? = null,
    val newStart: String? = null,
    val newEnd: String? = null,
    /** Empty for the usual place. Left out of a PATCH it would mean "unchanged", so it is always sent. */
    val newLocation: String? = null,
    // Only a new extra class
    val courseId: String? = null,
    val sessionKind: String? = null,
    val start: String? = null,
    val end: String? = null,
    val location: String? = null,
    val expectedVersion: Int? = null,
) {
    /** Is this what the server has [now]? Then it is saved, whoever saved it. */
    fun isIn(now: SessionChange) = kind == now.kind && (
        kind == CANCEL || newDate == now.newDate?.toString() && newStart == now.newStartTime?.toString() && newEnd == now.newEndTime?.toString() &&
            newLocation.orEmpty().trim() == now.newLocation.orEmpty()
        )

    /** Is [o] the extra class that the server made of this? */
    fun made(o: Occurrence) = o.status == EXTRA && o.courseId == courseId && o.kind == sessionKind && o.date.toString() == date &&
        o.startTime.toString() == start && o.endTime.toString() == end && o.location.orEmpty() == location.orEmpty().trim()

    override fun toString() = "ClassChange"

    companion object {
        const val CANCEL = "cancel"
        const val RESCHEDULE = "reschedule"
        const val EXTRA = "extra"
    }
}

/** What the server has for one class on one day. */
@Serializable
data class SessionChange(
    val id: String,
    val version: Int,
    val kind: String,
    @Serializable(DateText::class) val newDate: LocalDate?,
    @Serializable(TimeText::class) val newStartTime: LocalTime?,
    @Serializable(TimeText::class) val newEndTime: LocalTime?,
    val newLocation: String?,
) {
    override fun toString() = "SessionChange"
}

/** The body of `PUT /online-classes`. No defaults: null and false are sent too. [link] is as typed; null takes it away. */
@Serializable
data class OnlineLink(
    val courseId: String,
    val classSessionId: String?,
    @Serializable(DateText::class) val date: LocalDate,
    @Serializable(TimeText::class) val startTime: LocalTime,
    @Serializable(TimeText::class) val endTime: LocalTime,
    val every: Boolean,
    val link: String?,
) {
    override fun toString() = "OnlineLink"
}
