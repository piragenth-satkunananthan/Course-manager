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

/** What a reminder's message holds (src/server/domain/phone-message.ts). [time] is null when an Assignment's wasn't announced. */
@Serializable
data class PhoneMessage(
    val kind: String,
    val type: String,
    val id: String,
    val title: String,
    val courseCode: String,
    @Serializable(InstantText::class) val dueAt: Instant,
    @Serializable(DateText::class) val date: LocalDate,
    @Serializable(TimeText::class) val time: LocalTime?,
    val place: String?,
    val timeFormat: String,
    /** The same when the server tries again, so an older message that arrives late is known. */
    @Serializable(InstantText::class) val sentAt: Instant,
) {
    val isAssignment get() = type == Deadline.ASSIGNMENT

    /** Never the title or the Course: this is what a log would print. */
    override fun toString() = "PhoneMessage"
}

private const val VERSION: Byte = 1
private const val NONCE_BYTES = 12
private const val TAG_BITS = 128

/**
 * The text of [m], encrypted by our server for this phone with [key] (src/server/crypto.ts): a version byte, the nonce, then
 * the text with its tag. Null for anything else, whatever is wrong with it: then the Student is still told to open the app.
 */
fun readMessage(m: String?, key: String?): PhoneMessage? {
    if (m == null || key == null) return null
    return try {
        val bytes = Base64.getDecoder().decode(m)
        if (bytes[0] != VERSION) return null
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(Base64.getDecoder().decode(key), "AES"), GCMParameterSpec(TAG_BITS, bytes, 1, NONCE_BYTES))
        val text = cipher.doFinal(bytes, 1 + NONCE_BYTES, bytes.size - 1 - NONCE_BYTES)
        ApiJson.decodeFromString<PhoneMessage>(text.decodeToString()).takeIf { it.isKnown() }
    } catch (_: Exception) {
        null
    }
}

private fun PhoneMessage.isKnown() = kind in setOf("final", "second") && (isAssignment || type == Deadline.EXAM && time != null)
