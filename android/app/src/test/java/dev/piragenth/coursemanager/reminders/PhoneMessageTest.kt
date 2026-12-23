package dev.piragenth.coursemanager.reminders

import dev.piragenth.coursemanager.api.ApiJson
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

class PhoneMessageTest {
    @Test
    fun `reads every message in the shared file, and refuses every bad one`() {
        val read = SharedMessages.all.associate { it.name to readMessage(it.message, SharedMessages.key) }
        assertEquals(10, read.size)
        for ((name, message, text) in SharedMessages.all) {
            val got = read[name]
            if (text !is JsonObject || text["kind"]?.jsonPrimitive?.content !in setOf("final", "second")) {
                assertNull(name, got)
                continue
            }
            fun field(field: String) = (text.getValue(field) as JsonPrimitive).takeIf { it !is JsonNull }?.content
            val expected = PhoneMessage(
                checkNotNull(field("kind")), checkNotNull(field("type")), checkNotNull(field("id")), checkNotNull(field("title")),
                checkNotNull(field("courseCode")), Instant.parse(field("dueAt")), LocalDate.parse(field("date")),
                field("time")?.let(LocalTime::parse), field("place"), checkNotNull(field("timeFormat")), Instant.parse(field("sentAt")),
            )
            assertEquals(name, expected, got)
            assertFalse(got.toString(), got.toString().contains(expected.title))
            assertNull("$name, without a key", readMessage(message, null))
        }
        assertNull(readMessage(null, SharedMessages.key))
    }

    @Test
    fun `refuses a message that has a field missing, or a type it doesn't know`() {
        val whole = ApiJson.parseToJsonElement(message()) as JsonObject
        assertEquals("Lab 4 report", readMessage(encrypted(whole.toString()), SharedMessages.key)?.title)
        for (field in whole.keys) assertNull(field, readMessage(encrypted(JsonObject(whole - field).toString()), SharedMessages.key))
        assertNull(readMessage(encrypted(message("type" to "lecture")), SharedMessages.key))
        assertNull(readMessage(encrypted(message("type" to "exam", "time" to null)), SharedMessages.key))
        assertEquals("Lab 4 report", readMessage(encrypted(message("new" to "field")), SharedMessages.key)?.title)
    }
}
