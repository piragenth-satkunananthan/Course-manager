package dev.piragenth.coursemanager.reminders

import dev.piragenth.coursemanager.api.ApiJson
import java.io.File
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** tests/phone-messages.json: what the server's own code encrypts, and messages that must be refused. */
@Serializable
class SharedMessages(val key: String, val messages: List<Shared>) {
    @Serializable
    data class Shared(val name: String, val message: String, val text: JsonElement)

    companion object {
        private val file = ApiJson.decodeFromString<SharedMessages>(File("../../tests/phone-messages.json").readText())
        val key = file.key
        val all = file.messages

        fun named(name: String) = all.single { it.name == name }.message
    }
}

const val ASSIGNMENT_ID = "00000000-0000-4000-8000-000000000301"

/** An Assignment's Final Reminder, with [changes]. */
fun message(vararg changes: Pair<String, String?>) = JsonObject(
    (
        mapOf(
            "kind" to "final", "type" to "assignment", "id" to ASSIGNMENT_ID, "title" to "Lab 4 report", "courseCode" to "CS2010",
            "dueAt" to "2026-11-20T11:00:00.000Z", "date" to "2026-11-20", "time" to "16:30", "place" to null, "timeFormat" to "24h",
            "sentAt" to "2026-11-20T07:00:00.000Z",
        ) + changes
        ).mapValues { (_, value) -> value?.let(::JsonPrimitive) ?: JsonNull },
).toString()

/** An alert, with [changes]. */
fun alert(vararg changes: Pair<String, String?>) = JsonObject(
    (
        mapOf(
            "kind" to "alert", "cause" to "drive_disconnected", "title" to "Google Drive disconnected",
            "text" to "Open Settings and connect Google Drive again.", "page" to "/settings#online-classes",
            "raisedAt" to "2026-11-19T12:30:00.000Z",
        ) + changes
        ).mapValues { (_, value) -> value?.let(::JsonPrimitive) ?: JsonNull },
).toString()

/** As the server does it: a version byte, 12 bytes of nonce, then the text with its tag. */
fun encrypted(text: String, key: String = SharedMessages.key): String {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(Base64.getDecoder().decode(key), "AES"))
    return Base64.getEncoder().encodeToString(byteArrayOf(1) + cipher.iv + cipher.doFinal(text.encodeToByteArray()))
}
