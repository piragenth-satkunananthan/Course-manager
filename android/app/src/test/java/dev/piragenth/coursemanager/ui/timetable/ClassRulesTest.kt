package dev.piragenth.coursemanager.ui.timetable

import dev.piragenth.coursemanager.api.Occurrence
import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.OffsetDateTime
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The same cases as the website's tests/unit/attendance-rules.test.ts. */
class ClassRulesTest {
    @Serializable
    private class Cases(val classes: List<Case>, val taps: List<Tap>)

    @Serializable
    private class Case(val name: String, val now: String, val `class`: Item, val canMark: Boolean, val happening: Boolean, val key: Map<String, String>)

    @Serializable
    private class Item(
        val classSessionId: String?,
        val sessionChangeId: String?,
        val date: String,
        val startTime: String,
        val endTime: String,
        val originalDate: String?,
        val status: String,
    ) {
        fun occurrence() = Occurrence(
            classSessionId, courseId = "", sessionChangeId, sessionChangeVersion = null, "lecture", LocalDate.parse(date), LocalTime.parse(startTime), LocalTime.parse(endTime), location = null,
            originalDate?.let(LocalDate::parse), originalStartTime = null, status, "EX1010", "blue", sessionGroupName = null, attendance = null,
            onlineLink = null, onlineLinkEvery = false, onlineLinkFrom = null, recordingLink = null, recordingError = null,
        )
    }

    @Serializable
    private class Tap(val mark: String?, val tapped: String, val next: String?)

    private val cases = Json.decodeFromString<Cases>(File("../../tests/attendance-cases.json").readText())

    @Test
    fun `which classes can be marked, and whose mark it is, are the website's`() {
        assertTrue(cases.classes.size >= 12)
        for (case in cases.classes) {
            val now: Instant = OffsetDateTime.parse(case.now).toInstant()
            val o = case.`class`.occurrence()
            assertEquals(case.name, case.canMark, o.canMark(now))
            assertEquals(case.name, case.happening, o.isHappening(now))
            assertEquals(case.name, case.key.entries.joinToString("&") { (name, value) -> "$name=$value" }, o.key.query)
        }
    }

    @Test
    fun `what a tap does is the website's`() {
        assertEquals(3, cases.taps.size)
        for (tap in cases.taps) assertEquals("${tap.mark}, ${tap.tapped}", tap.next, nextMark(tap.mark, tap.tapped))
    }
}
