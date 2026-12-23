package dev.piragenth.coursemanager.reminders

import dev.piragenth.coursemanager.api.ApiJson
import dev.piragenth.coursemanager.api.DateText
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.api.InstantText
import dev.piragenth.coursemanager.api.TimeText
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** What our server sends: a reminder or an alert. */
sealed interface ReceivedMessage {
    val title: String
}

/** What a reminder's message holds (src/server/domain/phone-message.ts). [time] is null when an Assignment's wasn't announced. */
@Serializable
data class PhoneMessage(
    val kind: String,
    val type: String,
    val id: String,
    override val title: String,
    val courseCode: String,
    @Serializable(InstantText::class) val dueAt: Instant,
    @Serializable(DateText::class) val date: LocalDate,
    @Serializable(TimeText::class) val time: LocalTime?,
    val place: String?,
    val timeFormat: String,
    /** The same when the server tries again, so an older message that arrives late is known. */
    @Serializable(InstantText::class) val sentAt: Instant,
) : ReceivedMessage {
    val isAssignment get() = type == Deadline.ASSIGNMENT

    /** Never the title or the Course: this is what a log would print. */
    override fun toString() = "PhoneMessage"
}

/** An alert (src/server/data/alerts.ts). [page]: the website's page that fixes it. */
@Serializable
data class PhoneAlert(
    val kind: String,
    val cause: String,
    override val title: String,
    val text: String,
    val page: String,
    /** The same when the server tries again. */
    @Serializable(InstantText::class) val raisedAt: Instant,
) : ReceivedMessage {
    override fun toString() = "PhoneAlert"
}

const val ALERT = "alert"
private val CAUSE = Regex("[a-z_]{1,60}")
private const val VERSION: Byte = 1
private const val NONCE_BYTES = 12
private const val TAG_BITS = 128

/**
 * The text of [m], encrypted by our server for this phone with [key] (src/server/crypto.ts): a version byte, the nonce, then
 * the text with its tag. Null for anything else, whatever is wrong with it: then the Student is still told to open the app.
 */
fun readMessage(m: String?, key: String?): ReceivedMessage? {
    if (m == null || key == null) return null
    return try {
        val bytes = Base64.getDecoder().decode(m)
        if (bytes[0] != VERSION) return null
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(Base64.getDecoder().decode(key), "AES"), GCMParameterSpec(TAG_BITS, bytes, 1, NONCE_BYTES))
        val text = cipher.doFinal(bytes, 1 + NONCE_BYTES, bytes.size - 1 - NONCE_BYTES)
        val message = ApiJson.parseToJsonElement(text.decodeToString()).jsonObject
        if (message["kind"]?.jsonPrimitive?.content == ALERT) {
            ApiJson.decodeFromJsonElement<PhoneAlert>(message).takeIf { it.isKnown() }
        } else {
            ApiJson.decodeFromJsonElement<PhoneMessage>(message).takeIf { it.isKnown() }
        }
    } catch (_: Exception) {
        null
    }
}

private fun PhoneMessage.isKnown() = kind in setOf("final", "second") && (isAssignment || type == Deadline.EXAM && time != null)

/** The page is put after our server's address, and the cause goes into a line that is split at spaces. */
private fun PhoneAlert.isKnown() = page.startsWith("/") && CAUSE.matches(cause)
