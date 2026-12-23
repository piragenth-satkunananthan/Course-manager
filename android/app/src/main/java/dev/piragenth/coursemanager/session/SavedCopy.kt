package dev.piragenth.coursemanager.session

import android.util.AtomicFile
import dev.piragenth.coursemanager.api.DateText
import dev.piragenth.coursemanager.api.InstantText
import dev.piragenth.coursemanager.api.TimeText
import java.io.File
import java.io.IOException
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json

/**
 * What is kept on the phone to read offline: the approved fields and no others (A9 in docs/designs/android-app.md).
 * Descriptions, topics, links, sender names and message text can never be added here without the product owner's yes.
 * After any change, raise [VERSION]: a copy from another version is dropped, and the next load makes a new one.
 */
@Serializable
class SavedCopy(
    val version: Int,
    @Serializable(InstantText::class) val at: Instant,
    val timeFormat: String,
    val weekStart: String,
    val dueSoonDays: Int,
    val sections: List<String>,
    val courses: List<SavedCourse>,
    val days: List<SavedDay>,
    val overdue: List<SavedDeadline>,
    val upcoming: List<SavedDeadline>,
    val tbaExams: List<SavedDeadline>,
    val assignments: List<SavedDeadline>,
    val exams: List<SavedDeadline>,
) {
    companion object {
        const val VERSION = 2
    }
}

@Serializable
class SavedCourse(val id: String, val code: String, val colour: String)

@Serializable
class SavedDeadline(
    val type: String,
    val id: String,
    val courseId: String,
    val courseCode: String,
    val courseColour: String,
    val title: String,
    @Serializable(DateText::class) val dueDate: LocalDate?,
    @Serializable(TimeText::class) val dueTime: LocalTime?,
    @Serializable(DateText::class) val date: LocalDate?,
    @Serializable(TimeText::class) val startTime: LocalTime?,
    @Serializable(InstantText::class) val dueAt: Instant?,
    val location: String?,
    val status: String?,
)

/** Names a Deadline of the lists. */
@Serializable
data class DeadlineRef(val type: String, val id: String)

@Serializable
class SavedDay(
    @Serializable(DateText::class) val date: LocalDate,
    val offDayKind: String?,
    val classes: List<SavedClass>,
    val due: List<DeadlineRef>,
)

@Serializable
class SavedClass(
    val classSessionId: String?,
    val sessionChangeId: String?,
    val kind: String,
    @Serializable(DateText::class) val date: LocalDate,
    @Serializable(TimeText::class) val startTime: LocalTime,
    @Serializable(TimeText::class) val endTime: LocalTime,
    val location: String?,
    @Serializable(DateText::class) val originalDate: LocalDate?,
    @Serializable(TimeText::class) val originalStartTime: LocalTime?,
    val status: String,
    val courseCode: String,
    val colour: String,
)

/** The copy in one file, in the folder Android never copies off the phone. */
class SavedCopyStore(file: File) {
    private val file = AtomicFile(file)

    /** Null when there is none, or it can't be read: then it is deleted. */
    fun read(): SavedCopy? {
        if (!file.baseFile.exists()) return null
        val copy = try {
            Json.decodeFromString<SavedCopy>(file.readFully().decodeToString()).takeIf { it.version == SavedCopy.VERSION }
        } catch (_: IOException) {
            null
        } catch (_: SerializationException) {
            null
        }
        if (copy == null) delete()
        return copy
    }

    /** A full disk only means there is nothing to read offline. */
    fun write(copy: SavedCopy) {
        try {
            val out = file.startWrite()
            try {
                out.write(Json.encodeToString(copy).encodeToByteArray())
                file.finishWrite(out)
            } catch (e: IOException) {
                file.failWrite(out)
                throw e
            }
        } catch (_: IOException) {
            delete()
        }
    }

    fun delete() = file.delete()
}
