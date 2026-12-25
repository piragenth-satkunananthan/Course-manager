package dev.piragenth.coursemanager.ui

import android.content.res.Resources
import dev.piragenth.coursemanager.R
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

/** The one time zone (CONTEXT.md, Time and language), whatever the phone's is. */
val COLOMBO: ZoneId = ZoneId.of("Asia/Colombo")

private val DAY = DateTimeFormatter.ofPattern("EEE d MMM", Locale.UK)
private val DAY_AND_YEAR = DateTimeFormatter.ofPattern("EEE d MMM yyyy", Locale.UK)
private val DAY_OF_MONTH = DateTimeFormatter.ofPattern("d MMM", Locale.UK)
private val MONTH = DateTimeFormatter.ofPattern("MMMM yyyy", Locale.UK)
private val HOURS_24 = DateTimeFormatter.ofPattern("HH:mm", Locale.UK)
private val HOURS_12 = DateTimeFormatter.ofPattern("h:mm a", Locale.UK)

fun Instant.inColombo() = atZone(COLOMBO)

/** The website's date words (src/lib/format.ts), with the Student's 12 or 24-hour setting. */
class DateWords(private val resources: Resources, private val twelveHour: Boolean) {
    /** "Fri 20 Nov". */
    fun day(date: LocalDate): String = DAY.format(date)

    /** "Fri 20 Nov 2026". */
    fun dayAndYear(date: LocalDate): String = DAY_AND_YEAR.format(date)

    /** "20 Nov". */
    fun dayOfMonth(date: LocalDate): String = DAY_OF_MONTH.format(date)

    /** "November 2026". */
    fun month(month: YearMonth): String = MONTH.format(month)

    /** "14:05", or "2:05 pm". */
    fun time(time: LocalTime): String = if (twelveHour) HOURS_12.format(time).lowercase(Locale.UK) else HOURS_24.format(time)

    /** "Fri 20 Nov, 14:05" in Colombo. */
    fun moment(at: Instant): String = at.inColombo().let { "${day(it.toLocalDate())}, ${time(it.toLocalTime())}" }

    /** "Today", "Tomorrow" or "Mon 23 Nov", above a day's Deadlines. */
    fun dayHeading(date: LocalDate, today: LocalDate): String = when (ChronoUnit.DAYS.between(today, date)) {
        0L -> resources.getString(R.string.today)
        1L -> resources.getString(R.string.tomorrow)
        else -> day(date)
    }

    /** "today", "tomorrow", "in 3 days", "2 days ago". */
    fun relative(date: LocalDate, today: LocalDate): String {
        val days = ChronoUnit.DAYS.between(today, date).toInt()
        return when {
            days == 0 -> resources.getString(R.string.relative_today)
            days == 1 -> resources.getString(R.string.relative_tomorrow)
            days == -1 -> resources.getString(R.string.relative_yesterday)
            days > 0 -> resources.getQuantityString(R.plurals.in_days, days, days)
            else -> resources.getQuantityString(R.plurals.days_ago, -days, -days)
        }
    }

    /** "Due Thu 19 Nov, 16:30 · in 2 days", or with [untimed] in place of the time. */
    fun due(verb: String, date: LocalDate, time: LocalTime?, untimed: String, today: LocalDate): String =
        "$verb ${day(date)}${if (time != null) ", ${time(time)}" else " · $untimed"} · ${relative(date, today)}"
}
