package dev.piragenth.coursemanager.updates

import android.net.Uri
import android.util.AtomicFile
import androidx.core.net.toUri
import androidx.core.util.readText
import androidx.core.util.writeText
import dev.piragenth.coursemanager.BuildConfig
import dev.piragenth.coursemanager.api.ApiJson
import dev.piragenth.coursemanager.api.DateText
import dev.piragenth.coursemanager.ui.inColombo
import java.io.File
import java.io.IOException
import java.time.Clock
import java.time.Duration
import java.time.LocalDate
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response

/** Whether GitHub has a newer version of the app. Asked at most once a day; the question says nothing about the Student. */
class Updates(
    private val latest: HttpUrl,
    file: File,
    private val clock: Clock,
    /** Its own, never the one that knows the session. */
    http: OkHttpClient = OkHttpClient(),
    private val installed: Int = BuildConfig.VERSION_CODE,
) {
    private val file = AtomicFile(file)
    private val http = http.newBuilder().callTimeout(Duration.ofSeconds(15)).build()

    /** Never two questions at once. */
    private val oneByOne = Dispatchers.IO.limitedParallelism(1)
    private val scope = CoroutineScope(SupervisorJob() + oneByOne)
    private val found = MutableStateFlow<Int?>(null)

    /** The version there is to install; null when there is nothing to say. */
    val newer: StateFlow<Int?> = found.asStateFlow()

    /** The app is in front (again). */
    fun opened() {
        scope.launch { refresh() }
    }

    suspend fun refresh() = withContext(oneByOne) {
        val before = read()
        show(before.version)
        val today = clock.instant().inColombo().toLocalDate()
        if (before.asked == today) return@withContext // not "or later": a clock that was wrong would stop it for long
        val version = try {
            http.newCall(Request.Builder().url(latest).header("Accept", "application/vnd.github+json").build()).execute().use(::version)
        } catch (_: IOException) {
            return@withContext // no answer: the next opening asks again
        }
        val now = Kept(today, version ?: before.version)
        try {
            file.writeText(ApiJson.encodeToString(now))
        } catch (_: IOException) {
            // A full disk only means that it asks again.
        }
        show(now.version)
    }

    private fun show(version: Int) {
        found.value = version.takeIf { it > installed }
    }

    /** Null when the answer isn't a release of the app. */
    private fun version(answer: Response): Int? {
        if (answer.code != 200) return null
        val release = try {
            ApiJson.decodeFromString<Release>(answer.peekBody(1L shl 20).string())
        } catch (_: SerializationException) {
            return null
        }
        return if (release.draft || release.prerelease) null else TAG.matchEntire(release.tag)?.groupValues?.get(1)?.toInt()
    }

    private fun read() = try {
        ApiJson.decodeFromString<Kept>(file.readText())
    } catch (_: IOException) {
        Kept()
    } catch (_: SerializationException) {
        Kept()
    }

    @Serializable
    private class Kept(@Serializable(DateText::class) val asked: LocalDate? = null, val version: Int = 0)

    @Serializable
    private class Release(@SerialName("tag_name") val tag: String, val draft: Boolean = false, val prerelease: Boolean = false)

    companion object {
        private val TAG = Regex("android-([1-9][0-9]{0,8})")

        /** Made from the number and never read from the answer, so a wrong answer can't send the Student anywhere else. */
        fun download(version: Int): Uri =
            "https://github.com/piragenth-satkunananthan/Course-manager/releases/download/android-$version/course-manager-$version.apk".toUri()
    }
}
