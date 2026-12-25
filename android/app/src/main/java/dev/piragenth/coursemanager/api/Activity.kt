package dev.piragenth.coursemanager.api

import java.time.Instant
import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonContentPolymorphicSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * `GET /activity` (src/shared/schemas/activity.ts), newest first. It has message text, names and file names: shown, and never
 * saved or logged (A9), so nothing here prints them.
 */
@Serializable
class ActivityPage(val items: List<ActivityItem>, val nextCursor: String?)

@Serializable(ActivityItemReader::class)
sealed interface ActivityItem {
    /** Its name in the list. An id and never a text, because Android writes a list's keys to the disk. */
    val key: String
}

/** A change the Student made in the chat. [result]: of reading a message again, which is still to come while [waiting]. */
@Serializable
class ChatChange(
    val id: String,
    val summary: String,
    @Serializable(InstantText::class) val undoneAt: Instant?,
    val canUndo: Boolean,
    val undoBlockedReason: String?,
    @Serializable(InstantText::class) val createdAt: Instant,
    val result: String?,
    val waiting: Boolean,
) : ActivityItem {
    override val key get() = id
}

/** [courseId]: the group's Course. [reason]: the AI's, when it gave one. [fileId] and [fileName]: the photo or scan it was read from. */
@Serializable
class PossiblyMissed(
    val inboxMessageId: String,
    val senderName: String?,
    @Serializable(InstantText::class) val sentAt: Instant,
    val text: String?,
    val groupSubject: String,
    val reason: String?,
    val courseId: String?,
    val fileId: String? = null,
    val fileName: String? = null,
) : ActivityItem {
    override val key get() = inboxMessageId
    val message get() = SourceMessage(senderName, sentAt, text, groupSubject)
}

@Serializable
class UnknownCourse(val id: String, val name: String, val status: String, val operations: Int, val firstMessage: SourceMessage?) : ActivityItem {
    override val key get() = id
}

/** What came of an Unknown Course: how many of its waiting changes were made, and how many are to be checked. */
@Serializable
class Resolved(val applied: Int, val possiblyMissed: Int)

@Serializable
class Resolve(val action: String, val courseId: String? = null)

/** What was undone of a batch, and what couldn't be. */
@Serializable
class BatchUndone(val undone: List<UndoneChange>, val skipped: List<UndoneChange>)

@Serializable
class UndoneChange(val autoChangeId: String)

/** A file from the Class Group that the AI read, with what it changed. [fileId] is null once the file is erased. */
@Serializable
class ClassFile(val id: String, val fileId: String?, val fileName: String, val otherRows: Int, val truncated: Boolean, val changes: List<AutoChange>) : ActivityItem {
    override val key get() = id

    fun with(change: AutoChange) = ClassFile(id, fileId, fileName, otherRows, truncated, changes.map { if (it.id == change.id) change else it })
}

/** [text]: the server's sentence, so a [kind] this version doesn't know can be read too. */
@Serializable
class ActivityEvent(val id: String, val kind: String, val text: String? = null) : ActivityItem {
    override val key get() = id
}

/** Of a [type] from a newer server. */
@Serializable
class OtherEntry(val type: String, val id: String = "", val createdAt: String = "", val text: String? = null) : ActivityItem {
    override val key get() = "$type $id $createdAt"
}

/** The safe casts matter: `jsonObject` throws what [ApiClient] doesn't catch. */
internal object ActivityItemReader : JsonContentPolymorphicSerializer<ActivityItem>(ActivityItem::class) {
    override fun selectDeserializer(element: JsonElement): DeserializationStrategy<ActivityItem> =
        when (((element as? JsonObject)?.get("type") as? JsonPrimitive)?.content) {
            "auto_change" -> AutoChange.serializer()
            "chat_change" -> ChatChange.serializer()
            "possibly_missed" -> PossiblyMissed.serializer()
            "unknown_course" -> UnknownCourse.serializer()
            "class_file" -> ClassFile.serializer()
            "event" -> ActivityEvent.serializer()
            else -> OtherEntry.serializer()
        }
}
