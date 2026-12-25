package dev.piragenth.coursemanager.ui.timetable

import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.api.ApiJson
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.CalendarMonth
import dev.piragenth.coursemanager.api.ClassChange
import dev.piragenth.coursemanager.api.Occurrence
import dev.piragenth.coursemanager.api.OnlineLink
import dev.piragenth.coursemanager.api.SessionChange
import java.time.LocalDate
import java.time.YearMonth
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.decodeFromJsonElement

/** The app saw for itself that the class isn't what the Student was looking at, and sent nothing. */
val ChangedMeanwhile = ApiResult.Refused(409, null)

/** The change as it is now, when the server refused one on top of an old copy (409). */
fun ApiResult.Refused.currentChange(): SessionChange? = try {
    error?.current?.takeIf { status == 409 }?.let { ApiJson.decodeFromJsonElement<SessionChange>(it) }
} catch (_: SerializationException) {
    null
}

/** Sends the changes to one class. What the new timetable is, only the server works out. */
class ClassChanges(private val api: ApiClient) {
    suspend fun cancel(o: Occurrence): ApiResult<Unit> {
        val body = ClassChange(ClassChange.CANCEL, o.key.classSessionId, o.key.date.toString())
        val reply = api.post<ClassChange, SessionChange>("/session-changes", body)
        return if (reply is ApiResult.Refused && reply.currentChange()?.let(body::isIn) == true) ApiResult.Ok(Unit) else reply.done()
    }

    /** Takes the change away: a cancelled or moved class is as usual again, and an extra one is gone. */
    suspend fun restore(o: Occurrence): ApiResult<Unit> {
        val reply = api.delete("/session-changes/${o.sessionChangeId}?expectedVersion=${o.sessionChangeVersion}")
        return if (reply is ApiResult.Refused && reply.status == 404) ApiResult.Ok(Unit) else reply // it was gone already
    }

    /** The server keeps the link of one class by its day and time, and doesn't look whether a class is held then. So that is looked at first. */
    suspend fun setLink(o: Occurrence, link: String?, every: Boolean): ApiResult<Unit> {
        if (!every) when (val now = classes(o.date)) {
            is ApiResult.Ok -> {
                val same = now.value.any { it.key == o.key && !it.cancelled && it.date == o.date && it.startTime == o.startTime && it.endTime == o.endTime }
                if (!same) return ChangedMeanwhile
            }
            else -> return now.done()
        }
        return api.put<OnlineLink, Unit>("/online-classes", OnlineLink(o.courseId, o.classSessionId, o.date, o.startTime, o.endTime, every, link))
    }

    suspend fun save(draft: TimesDraft): ApiResult<Unit> = if (draft.o == null) add(draft) else change(draft)

    private suspend fun change(draft: TimesDraft): ApiResult<Unit> {
        val body = draft.body
        val before = draft.unanswered
        draft.unanswered = body
        val reply = send(draft, body)
        // A refusal says nothing about an earlier try that got no answer: that one may still turn up as "the change there is".
        if (reply is ApiResult.Refused && reply.status < 500) draft.unanswered = before
        val now = (reply as? ApiResult.Refused)?.currentChange() ?: return reply.done()
        draft.unanswered = null
        if (body.isIn(now)) return ApiResult.Ok(Unit) // an earlier try was saved, and only its answer lost
        if (before?.isIn(now) != true) return reply
        draft.over(now.id, now.version) // that is our own earlier try, not somebody else's change
        draft.unanswered = body
        return send(draft, body).done()
    }

    private suspend fun send(draft: TimesDraft, body: ClassChange): ApiResult<SessionChange> {
        val id = draft.changeId
        if (id != null) return api.patch<ClassChange, SessionChange>("/session-changes/$id", body.copy(expectedVersion = draft.changeVersion))
        val key = checkNotNull(draft.o).key
        return api.post<ClassChange, SessionChange>("/session-changes", body.copy(classSessionId = key.classSessionId, date = key.date.toString()))
    }

    /** The server would add an extra class twice, so one that got no answer is looked for first. */
    private suspend fun add(draft: TimesDraft): ApiResult<Unit> {
        val body = draft.body
        val before = draft.unanswered
        if (before != null) when (val then = classes(LocalDate.parse(before.date))) {
            is ApiResult.Ok -> then.value.find { it.sessionChangeId !in draft.known && before.made(it) }?.let {
                if (body == before) return ApiResult.Ok(Unit)
                draft.o = it // from now on the form edits that one
                draft.over(it.sessionChangeId, it.sessionChangeVersion)
                draft.unanswered = null
                return ChangedMeanwhile
            }
            else -> return then.done()
        }
        val date = draft.date
        if (date != null) when (val now = classes(date)) {
            is ApiResult.Ok -> draft.known = now.value.filter { it.status == ClassChange.EXTRA }.mapNotNull { it.sessionChangeId }.toSet()
            else -> return now.done()
        }
        draft.unanswered = body.takeIf { date != null } // without a day the server adds nothing
        val reply = api.post<ClassChange, SessionChange>("/session-changes", body)
        if (reply is ApiResult.Refused && reply.status < 500) draft.unanswered = null // else it may have been added
        return reply.done()
    }

    /** The classes of the weeks around [date], as they are now. */
    private suspend fun classes(date: LocalDate): ApiResult<List<Occurrence>> =
        when (val month = api.get<CalendarMonth>("/calendar?month=${YearMonth.from(date)}")) {
            is ApiResult.Ok -> ApiResult.Ok(month.value.days.flatMap { it.occurrences })
            is ApiResult.Refused -> month
            ApiResult.NoConnection -> ApiResult.NoConnection
            ApiResult.SignedOut -> ApiResult.SignedOut
        }

    private fun ApiResult<*>.done(): ApiResult<Unit> = when (this) {
        is ApiResult.Ok -> ApiResult.Ok(Unit)
        is ApiResult.Refused -> this
        ApiResult.NoConnection -> ApiResult.NoConnection
        ApiResult.SignedOut -> ApiResult.SignedOut
    }
}
