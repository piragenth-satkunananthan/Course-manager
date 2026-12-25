package dev.piragenth.coursemanager.api

import dev.piragenth.coursemanager.example
import java.time.LocalTime
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Test

/** What is sent for Reminder settings: only what was chosen. */
class ReminderSettingsBodyTest {
    private val times = ReminderTimes(true, LocalTime.parse("06:30"), 8, 48, LocalTime.parse("22:30"), LocalTime.parse("06:00"))
    private val all = ReminderField.entries.toSet()

    private fun assertBody(json: String, times: ReminderTimes, vararg fields: ReminderField) =
        assertEquals(Json.parseToJsonElement(json), times.body(fields.toSet()))

    @Test
    fun `all of them make the body the server's tests use`() =
        assertEquals(Json.parseToJsonElement(example("settings-reminders-request")), times.body(all))

    @Test
    fun `only what was chosen is sent, and nothing about the days the digest covers`() =
        assertBody("""{"notify":{"reminderHours":8}}""", times, ReminderField.Final)

    @Test
    fun `off is sent as null, and a digest that is off without a time`() {
        val off = times.copy(digestOn = false, secondReminderHours = null, quietStart = null, quietEnd = null)
        assertBody("""{"notify":{"digestOn":false,"secondReminderHours":null}}""", off, ReminderField.Digest, ReminderField.Second)
        assertBody("""{"notify":{"quietStart":null,"quietEnd":null}}""", off, ReminderField.Quiet)
    }

    @Test
    fun `quiet hours always go as a pair`() =
        assertBody("""{"notify":{"quietStart":"22:30","quietEnd":"06:00"}}""", times, ReminderField.Quiet)

    @Test
    fun `the chosen ones are taken over, and the others left`() {
        val server = ReminderTimes(false, LocalTime.parse("07:00"), 4, null, null, null)
        assertEquals(server, server.with(times, emptySet()))
        assertEquals(times, server.with(times, all))
        assertEquals(server.copy(quietStart = times.quietStart, quietEnd = times.quietEnd), server.with(times, setOf(ReminderField.Quiet)))
        assertEquals(server.copy(digestOn = true, digestTime = times.digestTime), server.with(times, setOf(ReminderField.Digest)))
    }
}
