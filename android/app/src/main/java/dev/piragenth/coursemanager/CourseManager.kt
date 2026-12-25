package dev.piragenth.coursemanager

import android.app.Application
import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.files.OpenedFiles
import dev.piragenth.coursemanager.files.StoredFiles
import dev.piragenth.coursemanager.reminders.AndroidPhone
import dev.piragenth.coursemanager.reminders.PhoneReminders
import dev.piragenth.coursemanager.reminders.createRemindersChannel
import dev.piragenth.coursemanager.session.KeystoreKey
import dev.piragenth.coursemanager.session.SavedCopyStore
import dev.piragenth.coursemanager.session.SessionStore
import dev.piragenth.coursemanager.session.Sessions
import dev.piragenth.coursemanager.updates.Updates
import java.io.File
import java.time.Clock
import java.time.Duration
import kotlin.concurrent.thread
import okhttp3.HttpUrl.Companion.toHttpUrl

/** What the screens are built from. Tests make their own, with a pretend server. */
class AppParts(
    val sessions: Sessions,
    val api: ApiClient,
    val reminders: PhoneReminders,
    val files: StoredFiles,
    val clock: Clock = Clock.systemUTC(),
    /** Null in the test build: it would offer the real app, which is a second app. */
    val updates: Updates? = null,
    /** How long the chat waits before it looks again for an answer whose connection dropped. */
    val lookEvery: Duration = Duration.ofSeconds(3),
)

open class CourseManager : Application() {
    /** Tests have another one, so that none of them reaches the live server. */
    protected open val server get() = BuildConfig.SERVER.toHttpUrl()

    val parts by lazy {
        val files = openedFiles(this)
        val sessions = sessions(this, files)
        val api = ApiClient(server, sessions)
        val clock = Clock.systemUTC()
        val updates = if (BuildConfig.DEBUG) null else Updates(NEWEST_RELEASE.toHttpUrl(), File(noBackupFilesDir, "update"), clock)
        AppParts(sessions, api, PhoneReminders(sessions, api, AndroidPhone(this)), StoredFiles(api, sessions, files), clock, updates)
    }

    override fun onCreate() {
        super.onCreate()
        val sessions = parts.sessions
        thread(name = "session") { sessions.load() } // Keystore can be slow; the first screen waits for it without blocking
        createRemindersChannel()
        startFirebase()
        parts.reminders.follow()
    }

    /** Only Cloud Messaging, and nothing reaches Google before the Student has agreed: see the flags in the manifest. */
    private fun startFirebase() {
        val options = FirebaseOptions.Builder()
            .setApplicationId(BuildConfig.FIREBASE_APP_ID)
            .setApiKey(BuildConfig.FIREBASE_API_KEY)
            .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
            .setGcmSenderId(BuildConfig.FIREBASE_SENDER_ID)
            .build()
        try {
            FirebaseApp.initializeApp(this, options)
        } catch (_: RuntimeException) {
            // A phone Firebase can't run on: no reminders, and everything else works.
        }
    }

    companion object {
        private const val NEWEST_RELEASE = "https://api.github.com/repos/piragenth-satkunananthan/Course-manager/releases/latest"

        /** The cache is a folder Android never copies off the phone, and may empty. Only this part of it is shared: see `shared_files.xml`. */
        internal fun openedFiles(context: Context) = OpenedFiles(File(context.cacheDir, "files"))

        /** The no-backup folder is one Android never copies off the phone. */
        internal fun sessions(context: Context, files: OpenedFiles = openedFiles(context)) = Sessions(
            SessionStore(File(context.noBackupFilesDir, "session"), KeystoreKey("session")),
            SavedCopyStore(File(context.noBackupFilesDir, "copy")),
            SessionStore(File(context.noBackupFilesDir, "phone"), KeystoreKey("phone")),
            files,
        )
    }
}
