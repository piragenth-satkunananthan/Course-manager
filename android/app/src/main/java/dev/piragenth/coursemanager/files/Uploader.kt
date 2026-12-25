package dev.piragenth.coursemanager.files

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.Attachment
import dev.piragenth.coursemanager.api.AttachmentRequest
import dev.piragenth.coursemanager.api.UploadTicket
import java.io.IOException
import java.io.InputStream
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** What the website takes (src/shared/attachment-kinds.ts): the server decides by the name. */
val ATTACHMENT_TYPES = mapOf(
    "pdf" to "application/pdf",
    "docx" to "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xlsx" to "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "pptx" to "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "doc" to "application/msword",
    "xls" to "application/vnd.ms-excel",
    "ppt" to "application/vnd.ms-powerpoint",
    "png" to "image/png",
    "jpg" to "image/jpeg",
    "jpeg" to "image/jpeg",
)

const val MOST_BYTES = 20L * 1024 * 1024

/** A file the Student chose. [size] as the app it comes from says, which can be missing or wrong. */
class PickedFile(val name: String, val size: Long?, val open: () -> InputStream?)

/** Reads the name and size of what the phone's file picker gave. */
fun ContentResolver.picked(address: Uri): PickedFile {
    var name = address.lastPathSegment.orEmpty()
    var size: Long? = null
    try {
        query(address, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { row ->
            if (!row.moveToFirst()) return@use
            row.getColumnIndex(OpenableColumns.DISPLAY_NAME).let { if (it >= 0) name = row.getString(it) ?: name }
            row.getColumnIndex(OpenableColumns.SIZE).let { if (it >= 0 && !row.isNull(it)) size = row.getLong(it) }
        }
    } catch (_: RuntimeException) { // that app decides what it throws
        // It can't be opened either, and that is what the Student is told.
    }
    return PickedFile(name, size) { openInputStream(address) }
}

sealed interface UploadProblem {
    data object NotAllowed : UploadProblem

    data object TooBig : UploadProblem

    /** The phone couldn't read it. */
    data object Unreadable : UploadProblem

    data object NotAdded : UploadProblem

    /** The server's own sentence. */
    class Refused(val text: String) : UploadProblem

    /** Could the same file work the next time? */
    val canRetry get() = this == NotAdded || this == Unreadable
}

/** One file on its way to a Note. */
class Upload(val file: PickedFile) {
    var percent by mutableStateOf<Int?>(null)
    var problem by mutableStateOf<UploadProblem?>(null)

    /** Its id, once all of it is in storage: then only the server's check is missing, and it may not be sent again. */
    internal var sent: String? = null
}

/** Adds files to one Note, one after another, as the website does: ask, send it straight to storage, let the server check it. */
class Uploader(
    private val api: ApiClient,
    private val files: StoredFiles,
    private val noteId: String,
    private val scope: CoroutineScope,
    private val onGone: () -> Unit,
    private val onAdded: (Attachment) -> Unit,
) {
    var all by mutableStateOf(emptyList<Upload>())
        private set
    val busy get() = all.any { it.problem == null }
    private val waiting = ArrayDeque<Upload>()
    private var job: Job? = null

    fun add(picked: List<PickedFile>) {
        val new = picked.map(::Upload)
        all += new
        waiting += new
        next()
    }

    fun retry(upload: Upload) {
        if (upload.problem == null) return
        upload.problem = null
        waiting += upload
        next()
    }

    fun dismiss(upload: Upload) {
        if (upload.problem != null) all -= upload
    }

    /** One that fails stays, with the reason, and the next one goes on. */
    private fun next() {
        if (job?.isActive == true) return
        job = scope.launch {
            while (true) {
                val upload = waiting.removeFirstOrNull() ?: break
                upload.percent = null
                upload.problem = send(upload)
                if (upload.problem == null) all -= upload
            }
        }
    }

    private suspend fun send(upload: Upload): UploadProblem? {
        val file = upload.file
        if (file.name.substringAfterLast('.', "").lowercase(Locale.ROOT) !in ATTACHMENT_TYPES) return UploadProblem.NotAllowed
        val id = upload.sent ?: run {
            if ((file.size ?: 0) > MOST_BYTES) return UploadProblem.TooBig
            val size = withContext(Dispatchers.IO) { count(file) } ?: return UploadProblem.Unreadable
            if (size !in 1..MOST_BYTES) return UploadProblem.TooBig
            val ticket = when (val reply = api.post<AttachmentRequest, UploadTicket>("/notes/$noteId/attachments", AttachmentRequest(file.name, size))) {
                is ApiResult.Ok -> reply.value
                is ApiResult.Refused -> return refused(reply)
                else -> return UploadProblem.NotAdded
            }
            files.send(ticket.uploadUrl, file, size) { upload.percent = it }?.let { return it }
            ticket.attachmentId.also { upload.sent = it }
        }
        return when (val reply = api.post<Unit, Attachment>("/attachments/$id/complete", Unit)) {
            is ApiResult.Ok -> {
                onAdded(reply.value)
                null
            }
            is ApiResult.Refused -> {
                if (reply.status < 500) upload.sent = null
                refused(reply)
            }
            else -> UploadProblem.NotAdded // it may be added: the next try asks for the check again
        }
    }

    private fun refused(reply: ApiResult.Refused): UploadProblem {
        if (reply.status == 404) onGone()
        return reply.error?.fieldErrors?.get("file")?.let { UploadProblem.Refused(it) } ?: UploadProblem.NotAdded
    }

    /** Counted, because storage takes exactly as many bytes as were announced. Null when it can't be read. */
    private fun count(file: PickedFile): Long? = try {
        file.open()?.use { from ->
            val some = ByteArray(64 * 1024)
            var size = 0L
            while (size <= MOST_BYTES) {
                val read = from.read(some)
                if (read == -1) break
                size += read
            }
            size
        }
    } catch (_: IOException) {
        null
    } catch (_: RuntimeException) { // its app decides what it throws: no access any more, for one
        null
    }
}
