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
        assertEquals(13, read.size)
        for ((name, message, text) in SharedMessages.all) {
            val got = read[name]
            val kind = (text as? JsonObject)?.get("kind")?.jsonPrimitive?.content
            fun field(field: String) = ((text as JsonObject).getValue(field) as JsonPrimitive).takeIf { it !is JsonNull }?.content
            val expected = when {
                kind in setOf("final", "second") -> PhoneMessage(
                    checkNotNull(field("kind")), checkNotNull(field("type")), checkNotNull(field("id")), checkNotNull(field("title")),
                    checkNotNull(field("courseCode")), Instant.parse(field("dueAt")), LocalDate.parse(field("date")),
                    field("time")?.let(LocalTime::parse), field("place"), checkNotNull(field("timeFormat")), Instant.parse(field("sentAt")),
                )
                kind == "alert" && name != "an alert whose page isn't on our website" -> PhoneAlert(
                    checkNotNull(field("kind")), checkNotNull(field("cause")), checkNotNull(field("title")), checkNotNull(field("text")),
                    checkNotNull(field("page")), Instant.parse(field("raisedAt")),
                )
                else -> {
                    assertNull(name, got)
                    continue
                }
            }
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

    @Test
    fun `refuses an alert with a field missing, a page that isn't on our website, or a cause with a space`() {
        val whole = ApiJson.parseToJsonElement(alert()) as JsonObject
        assertEquals("Google Drive disconnected", readMessage(encrypted(whole.toString()), SharedMessages.key)?.title)
        for (field in whole.keys) {
            assertNull(field, readMessage(encrypted(JsonObject(whole - field).toString()), SharedMessages.key))
            assertNull("$field is null", readMessage(encrypted(alert(field to null)), SharedMessages.key))
        }
        for (page in listOf("", "settings", ".elsewhere.example/", "@elsewhere.example/", "https://elsewhere.example/")) {
            assertNull(page, readMessage(encrypted(alert("page" to page)), SharedMessages.key))
        }
        for (cause in listOf("", "drive disconnected", "drive\ndisconnected", "drive_disconnected\n", "Drive", "a".repeat(61))) {
            assertNull(cause, readMessage(encrypted(alert("cause" to cause)), SharedMessages.key))
        }
        assertEquals("Google Drive disconnected", readMessage(encrypted(alert("cause" to "a".repeat(60), "new" to "field")), SharedMessages.key)?.title)
    }
}
