package dev.piragenth.coursemanager.api

import java.time.Instant
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

/**
 * `GET /notes/:id` (src/shared/schemas/note.ts). Shown, and never saved or logged (A9). [body] stays JSON, so that a block
 * this version doesn't know isn't an answer it can't read.
 */
@Serializable
class Note(
    val id: String,
    val courseId: String,
    val courseCode: String,
    val title: String,
    val body: JsonElement,
    val attachments: List<Attachment>,
)

@Serializable
class Attachment(
    val id: String,
    val fileName: String,
    val contentType: String,
    val sizeBytes: Long,
    /** Who posted it in the Course Group. */
    val from: String?,
    @Serializable(InstantText::class) val createdAt: Instant,
)
