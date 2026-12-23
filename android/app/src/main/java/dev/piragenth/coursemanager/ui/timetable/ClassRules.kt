package dev.piragenth.coursemanager.ui.timetable

import dev.piragenth.coursemanager.api.AttendanceKey
import dev.piragenth.coursemanager.api.Occurrence
import dev.piragenth.coursemanager.ui.COLOMBO
import java.time.Instant

// The website's rules (src/lib/occurrence-key.ts, src/server/domain/occurrences.ts), worked out on the phone because the
// screen stays open while classes start and end. Both are tested with tests/attendance-cases.json: change them together.

/** Whose mark it is, and the one name of this class on this day. */
val Occurrence.key
    get() = if (classSessionId != null) AttendanceKey(classSessionId, originalDate ?: date) else AttendanceKey(sessionChangeId = sessionChangeId)

private val Occurrence.starts: Instant get() = date.atTime(startTime).atZone(COLOMBO).toInstant()
private val Occurrence.ends: Instant get() = date.atTime(endTime).atZone(COLOMBO).toInstant()

/** Once it has started, at its new time if it was moved. */
fun Occurrence.canMark(now: Instant) = !cancelled && starts <= now

fun Occurrence.isHappening(now: Instant) = canMark(now) && now < ends

/** Tapping the chosen one clears it. */
fun nextMark(mark: String?, tapped: String) = tapped.takeIf { it != mark }
