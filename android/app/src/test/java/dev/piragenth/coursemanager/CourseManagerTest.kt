package dev.piragenth.coursemanager

import android.app.NotificationManager
import android.content.Intent
import dev.piragenth.coursemanager.reminders.PhoneReminders
import dev.piragenth.coursemanager.reminders.ReminderNotifications
import dev.piragenth.coursemanager.reminders.ReminderService
import dev.piragenth.coursemanager.session.PretendKeystore
import dev.piragenth.coursemanager.session.Session
import dev.piragenth.coursemanager.session.Sessions
import java.security.Security
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.After
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** The real app, with nobody at its server's address. */
class UnreachableCourseManager : CourseManager() {
    override val server get() = "https://localhost:1".toHttpUrl()
}

/** What the app itself ties together: the other tests build their own parts. */
@RunWith(RobolectricTestRunner::class)
@Config(application = UnreachableCourseManager::class)
class CourseManagerTest {
    private val app = RuntimeEnvironment.getApplication() as CourseManager
    private val sessions get() = app.parts.sessions

    @Before
    fun signIn() {
        PretendKeystore.keys.clear()
        Security.addProvider(PretendKeystore())
        sessions.load()
        sessions.signedIn(mapOf("a" to "session"))
        sessions.changePhone { it + (PhoneReminders.ASKED to "yes") }
    }

    @After
    fun remove() = Security.removeProvider("AndroidKeyStore")

    @Test
    fun `an address from Firebase goes to the server's part of the app`() {
        assertNull(sessions.phone()?.get(PhoneReminders.KEY))
        Robolectric.buildService(ReminderService::class.java).create().get()
            .handleIntent(Intent("com.google.firebase.messaging.FCM_REGISTERED").putExtra("token", "an-address"))
        assertNotNull(sessions.phone()?.get(PhoneReminders.KEY)) // it is made for the request that gives the address
    }

    @Test
    fun `what is shown goes when the Student signs out`() = goesAfter(Sessions::signedOut)

    @Test
    fun `what is shown goes when the server ends the session`() = goesAfter(Sessions::ended)

    @Test
    fun `the test build never asks for a newer version`() = assertNull(app.parts.updates)

    private fun goesAfter(end: Sessions.(Session) -> Unit) {
        val manager = app.getSystemService(NotificationManager::class.java)
        waitUntil("a reminder that showed is gone") {
            // More than once, because while the app starts it can miss a sign-in as short as this.
            sessions.signedIn(mapOf("a" to "session"))
            ReminderNotifications(app, sessions).received(emptyMap())
            sessions.end(checkNotNull(sessions.session))
            Thread.sleep(100)
            manager.activeNotifications.isEmpty()
        }
    }
}
