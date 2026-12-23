package dev.piragenth.coursemanager.reminders

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import com.google.android.gms.tasks.Task
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import dev.piragenth.coursemanager.CourseManager
import kotlin.coroutines.resume
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.suspendCancellableCoroutine

/** What Google brings, also when the app is closed. Everything here runs on Firebase's own worker thread. */
@SuppressLint("MissingFirebaseInstanceTokenRefresh") // lint knows only onNewToken, which onRegistered has replaced
class ReminderService : FirebaseMessagingService() {
    private val parts get() = (application as CourseManager).parts

    /**
     * Firebase would show a message with a `notification` block by itself, in the sender's words and without asking the app.
     * Ours never have one, so without its mark every message comes to [onMessageReceived].
     */
    override fun handleIntent(intent: Intent) {
        intent.removeExtra("gcm.n.e")
        intent.removeExtra("gcm.notification.e")
        super.handleIntent(intent)
    }

    override fun onMessageReceived(message: RemoteMessage) = ReminderNotifications(this, parts.sessions).received(message.data)

    /** Android may close the app as soon as this returns, so it waits until the server has the address. */
    override fun onRegistered(installationId: String) = runBlocking { parts.reminders.registered(installationId) }
}

/** The real phone. Whatever fails here is tried again the next time the app opens; without Google Play there are no reminders. */
class AndroidPhone(private val context: Context) : Phone {
    override val allowed get() = context.remindersAllowed

    override suspend fun register() = firebase { register() }

    override suspend fun unregister() = firebase { unregister() }

    override fun cancel(type: String, id: String) = context.notifications.cancel(reminderTag(type, id), NOTIFICATION_ID)

    override fun cancelAll() = context.notifications.cancelAll()

    private suspend fun firebase(ask: FirebaseMessaging.() -> Task<Void>) {
        val task = try {
            FirebaseMessaging.getInstance().ask()
        } catch (_: IllegalStateException) {
            return // Firebase didn't start on this phone
        }
        suspendCancellableCoroutine { waiting -> task.addOnCompleteListener(Runnable::run) { waiting.resume(Unit) } }
    }
}
