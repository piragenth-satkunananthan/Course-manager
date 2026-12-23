package dev.piragenth.coursemanager

import android.app.Application
import android.content.Context
import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.session.KeystoreKey
import dev.piragenth.coursemanager.session.SavedCopyStore
import dev.piragenth.coursemanager.session.SessionStore
import dev.piragenth.coursemanager.session.Sessions
import java.io.File
import java.time.Clock
import kotlin.concurrent.thread
import okhttp3.HttpUrl.Companion.toHttpUrl

/** What the screens are built from. Tests make their own, with a pretend server. */
class AppParts(val sessions: Sessions, val api: ApiClient, val clock: Clock = Clock.systemUTC())

class CourseManager : Application() {
    val parts by lazy {
        val sessions = sessions(this)
        AppParts(sessions, ApiClient(BuildConfig.SERVER.toHttpUrl(), sessions))
    }

    override fun onCreate() {
        super.onCreate()
        val sessions = parts.sessions
        thread(name = "session") { sessions.load() } // Keystore can be slow; the first screen waits for it without blocking
    }

    companion object {
        /** The no-backup folder is one Android never copies off the phone. */
        internal fun sessions(context: Context) = Sessions(
            SessionStore(File(context.noBackupFilesDir, "session"), KeystoreKey),
            SavedCopyStore(File(context.noBackupFilesDir, "copy")),
        )
    }
}
