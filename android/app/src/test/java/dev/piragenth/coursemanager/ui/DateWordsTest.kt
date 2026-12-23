package dev.piragenth.coursemanager.ui

import androidx.test.platform.app.InstrumentationRegistry
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.util.Locale
import java.util.TimeZone
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The website's words (src/lib/format.ts), on a phone set to another country. */
@RunWith(RobolectricTestRunner::class)
class DateWordsTest {
    private val resources = InstrumentationRegistry.getInstrumentation().targetContext.resources
    private val today = LocalDate.parse("2026-11-19")
    private fun words(twelveHour: Boolean = false) = DateWords(resources, twelveHour)
    private fun due(date: String, time: String?) = words().due("Due", LocalDate.parse(date), time?.let(LocalTime::parse), "time not announced", today)

    @Test
    fun `days are Colombo's, whatever the phone's own zone and language`() {
        val zone = TimeZone.getDefault()
        val language = Locale.getDefault()
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("America/New_York"))
            Locale.setDefault(Locale.GERMANY)
            assertEquals("Thu 19 Nov, 23:59", words().moment(Instant.parse("2026-11-19T18:29:00Z")))
            assertEquals("Fri 20 Nov, 00:00", words().moment(Instant.parse("2026-11-19T18:30:00Z")))
        } finally {
            TimeZone.setDefault(zone)
            Locale.setDefault(language)
        }
    }

    @Test
    fun `when a Deadline is`() {
        assertEquals("Due Thu 19 Nov, 16:30 · today", due("2026-11-19", "16:30"))
        assertEquals("Due Fri 20 Nov · time not announced · tomorrow", due("2026-11-20", null))
        assertEquals("Due Sat 21 Nov, 00:00 · in 2 days", due("2026-11-21", "00:00"))
        assertEquals("Due Wed 18 Nov, 09:05 · yesterday", due("2026-11-18", "09:05"))
        assertEquals("Due Sun 1 Nov, 12:00 · 18 days ago", due("2026-11-01", "12:00"))
    }

    @Test
    fun `a day's heading`() {
        assertEquals(listOf("Today", "Tomorrow", "Sat 21 Nov"), (0L..2L).map { words().dayHeading(today.plusDays(it), today) })
    }

    @Test
    fun `12-hour times`() {
        val said = listOf("00:05", "09:00", "12:00", "16:30").map { words(twelveHour = true).time(LocalTime.parse(it)) }
        assertEquals(listOf("12:05 am", "9:00 am", "12:00 pm", "4:30 pm"), said)
    }
}
