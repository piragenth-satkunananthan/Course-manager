package dev.piragenth.coursemanager.files

import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.session.Session
import dev.piragenth.coursemanager.session.Sessions
import java.io.File
import java.io.IOException
import java.time.Duration
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.ResponseBody
import okio.BufferedSink

enum class FileKind { Attachment, ClassFile }

data class StoredFile(val kind: FileKind, val id: String, val name: String) {
    /** On the disk: the id, with the extension so that Android knows the type. */
    val diskName: String
        get() {
            val extension = name.substringAfterLast('.', "").lowercase(Locale.ROOT)
            return if (extension.matches(Regex("[a-z0-9]{1,8}"))) "$id.$extension" else id
        }

    /** Its name isn't for a log. */
    override fun toString() = "StoredFile"
}

/** What came of opening a file. */
sealed interface Fetched {
    class Ready(val file: File) : Fetched

    data object Gone : Fetched

    data object NoConnection : Fetched

    data object NoSpace : Fetched

    /** No app on this phone opens files like it. */
    data object NoViewer : Fetched

    data object Failed : Fetched
}

/** The files behind Attachments and Class Files. They are fetched by a connection of their own, which never sees the session (ADR-0009). */
class StoredFiles(
    private val api: ApiClient,
    private val sessions: Sessions,
    private val kept: OpenedFiles,
    http: OkHttpClient = OkHttpClient(),
    private val free: (File) -> Long = File::getUsableSpace,
) {
    // No limit for the whole file: 20 MB take minutes on a slow line.
    private val http = http.newBuilder().followRedirects(false).followSslRedirects(false).readTimeout(Duration.ofSeconds(30)).build()

    /**
     * The file, ready to open. Our server is asked each time, also when the file is still here: one that was deleted on the
     * website may not open from a copy. Null when the session ended: Sign in is showing.
     */
    suspend fun fetch(file: StoredFile, percent: (Int) -> Unit): Fetched? {
        val used = sessions.session ?: return null
        repeat(2) { // the link can run out when the phone slept in between: then a new one, once
            val link = when (val reply = link(file)) {
                is ApiResult.Ok -> reply.value
                is ApiResult.Refused -> {
                    if (reply.status != 404) return Fetched.Failed
                    withContext(Dispatchers.IO) { kept.delete(file.diskName) }
                    return Fetched.Gone
                }
                ApiResult.NoConnection -> return Fetched.NoConnection
                ApiResult.SignedOut -> return null
            }
            withContext(Dispatchers.IO) { kept.find(file.diskName) }?.let { return Fetched.Ready(it) }
            try {
                return withContext(Dispatchers.IO) { download(link, used, file.diskName, percent) }
            } catch (_: LinkRanOut) {
                // again
            }
        }
        return Fetched.Failed
    }

    private suspend fun link(file: StoredFile) = when (file.kind) {
        FileKind.Attachment -> api.link("/attachments/${file.id}/file")
        FileKind.ClassFile -> api.link("/class-files/${file.id}/file")
    }

    /** It gets its name only when all of it is here, so half a file never opens. */
    private suspend fun download(link: HttpUrl, used: Session, name: String, percent: (Int) -> Unit): Fetched? {
        val new = try {
            sessions.newFile(used) ?: return null
        } catch (_: IOException) {
            return Fetched.NoSpace
        }
        try {
            val problem = receive(link, new, percent)
            val file = if (problem == null) sessions.keepFile(used, new, name) else null
            return when {
                file != null -> Fetched.Ready(file)
                sessions.session?.id !== used.id -> null // signing out erased the folder under it
                else -> problem ?: Fetched.Failed
            }
        } finally {
            new.delete() // there is nothing left of it once it was kept
        }
    }

    /** Null when all of it is in [new]. Leaving the screen stops it. */
    private suspend fun receive(link: HttpUrl, new: File, percent: (Int) -> Unit): Fetched? = coroutineScope {
        val call = http.newCall(Request.Builder().url(link).build())
        val stop = launch {
            try {
                awaitCancellation()
            } finally {
                call.cancel()
            }
        }
        val problem = try {
            call.execute().use { response ->
                when (response.code) {
                    200 -> save(response.body, new, percent)
                    403 -> throw LinkRanOut()
                    404 -> Fetched.Gone
                    else -> Fetched.Failed
                }
            }
        } catch (_: PhoneFull) {
            Fetched.NoSpace
        } catch (_: IOException) {
            Fetched.NoConnection // also when it broke off halfway: OkHttp knows the length
        }
        ensureActive()
        stop.cancel()
        problem
    }

    private fun save(body: ResponseBody, new: File, percent: (Int) -> Unit): Fetched? {
        val length = body.contentLength()
        if (length > free(new)) {
            kept.deleteOthers(new) // ours can be fetched again
            if (length > free(new)) return Fetched.NoSpace
        }
        val source = body.byteStream()
        val out = writing { new.outputStream() }
        try {
            val some = ByteArray(64 * 1024)
            var done = 0L
            var told = -1
            while (true) {
                val read = source.read(some)
                if (read == -1) break
                writing { out.write(some, 0, read) }
                done += read
                val now = if (length > 0) (done * 100 / length).toInt() else continue
                if (now != told) percent(now)
                told = now
            }
        } finally {
            writing { out.close() }
        }
        return null
    }

    /** Puts all of [file] at [link], a place in storage made for it. Null when it is there. Leaving the screen stops it. */
    suspend fun send(link: String, file: PickedFile, size: Long, percent: (Int) -> Unit): UploadProblem? = withContext(Dispatchers.IO) {
        val url = link.toHttpUrlOrNull()?.takeIf { it.isHttps } ?: return@withContext UploadProblem.NotAdded
        val body = FileBody(file, size, percent)
        val call = http.newCall(Request.Builder().url(url).header("x-ms-blob-type", "BlockBlob").put(body).build())
        coroutineScope {
            val stop = launch {
                try {
                    awaitCancellation()
                } finally {
                    call.cancel()
                }
            }
            val sent = try {
                call.execute().use { it.isSuccessful }
            } catch (_: IOException) {
                false
            }
            ensureActive()
            stop.cancel()
            if (sent) null else if (body.unreadable) UploadProblem.Unreadable else UploadProblem.NotAdded
        }
    }

    private class FileBody(private val file: PickedFile, private val size: Long, private val percent: (Int) -> Unit) : RequestBody() {
        /** It was the file that failed, not the connection. */
        var unreadable = false
            private set

        override fun contentType() = "application/octet-stream".toMediaType()

        override fun contentLength() = size

        override fun writeTo(sink: BufferedSink) {
            reading { file.open() }.use { from ->
                val some = ByteArray(64 * 1024)
                var done = 0L
                var told = -1
                while (done < size) {
                    val read = reading { from.read(some, 0, minOf(some.size.toLong(), size - done).toInt()).takeIf { it > 0 } }
                    sink.write(some, 0, read)
                    done += read
                    val now = (done * 100 / size).toInt()
                    if (now != told) percent(now)
                    told = now
                }
            }
        }

        private fun <T> reading(read: () -> T?): T = try {
            read() ?: throw IOException("the file ended early")
        } catch (e: IOException) {
            unreadable = true
            throw e
        } catch (e: RuntimeException) { // its app decides what it throws
            unreadable = true
            throw IOException(e)
        }
    }

    /** It was deleted on the server. */
    suspend fun forget(file: StoredFile) = withContext(Dispatchers.IO) { kept.delete(file.diskName) }

    private inline fun <T> writing(write: () -> T): T = try {
        write()
    } catch (_: IOException) {
        throw PhoneFull()
    }

    private class LinkRanOut : Exception()

    private class PhoneFull : Exception()
}
