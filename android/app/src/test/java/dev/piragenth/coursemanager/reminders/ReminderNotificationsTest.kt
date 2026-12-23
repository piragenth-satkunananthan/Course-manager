package dev.piragenth.coursemanager.reminders

import android.app.Notification
import android.app.NotificationManager
import android.content.Intent
import android.net.Uri
import dev.piragenth.coursemanager.BuildConfig
import dev.piragenth.coursemanager.CourseManager
import dev.piragenth.coursemanager.MainActivity
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.session.Sessions
import dev.piragenth.coursemanager.session.Sessions.Companion.REMINDERS_OFF
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class ReminderNotificationsTest {
    @get:Rule
    val server = PretendServer()
    private val app = RuntimeEnvironment.getApplication() as CourseManager
    private val manager = app.getSystemService(NotificationManager::class.java)
    private val shown: List<Notification> get() = manager.activeNotifications.map { it.notification }

    private fun registered() {
        server.signedIn()
        server.parts.sessions.changePhone { it + (PhoneReminders.KEY to SharedMessages.key) }
    }

    private fun receive(m: String, sessions: Sessions = server.parts.sessions) = ReminderNotifications(app, sessions).received(mapOf("m" to m))

    private fun receive(vararg changes: Pair<String, String?>) = receive(encrypted(message(*changes)))

    private val Notification.title get() = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()
    private val Notification.text get() = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()
    private val Notification.silent get() = flags and Notification.FLAG_ONLY_ALERT_ONCE != 0

    @Test
    fun `with the server unreachable, the title still appears`() {
        registered()
        val asked = server.ours.requestCount
        server.disconnect()
        receive()
        assertEquals("Lab 4 report", shown.single().title)
        assertEquals(asked, server.ours.requestCount)
    }

    @Test
    fun `a Deadline the app has never loaded is shown with its title, when the message starts the app`() {
        registered()
        assertFalse(server.copyFile.exists())
        receive(encrypted(message("title" to "Added by a group message")), server.newParts().sessions)
        assertEquals("Added by a group message", shown.single().title)
    }

    @Test
    fun `an Assignment shows when it is due and Mark submitted, an Exam its time and place and no button`() {
        registered()
        fun show(name: String): Notification {
            manager.cancelAll()
            server.parts.sessions.changePhone { it - PhoneReminders.SHOWN }
            receive(SharedMessages.named(name))
            return shown.single()
        }
        val assignment = show("an Assignment's Final Reminder")
        assertEquals("Lab 4 report" to "CS2010 · due Fri 20 Nov, 16:30", assignment.title to assignment.text)
        assertEquals("Mark submitted", assignment.actions.single().title)
        assertTrue(assignment.actions.single().isAuthenticationRequired)
        val untimed = show("an Assignment with no time announced, 12-hour")
        assertEquals("පරිගණක \"Lab\" 5" to "CS2010 · due Fri 20 Nov, time not announced", untimed.title to untimed.text)
        val exam = show("an Exam with a place")
        assertEquals("CA test" to "CS2010 · Fri 20 Nov, 09:00 · Hall 2", exam.title to exam.text)
        assertNull(exam.actions)
        val noPlace = show("an Exam with no place, 12-hour")
        assertEquals("CS2010 · Fri 20 Nov, 2:00 pm", noPlace.text)

        val channel = manager.getNotificationChannel(REMINDERS_CHANNEL)
        assertEquals("Phone reminders" to NotificationManager.IMPORTANCE_HIGH, channel.name to channel.importance)
    }

    @Test
    fun `the lock screen's version has no title, Course or place`() {
        registered()
        receive(SharedMessages.named("an Assignment's Final Reminder"))
        receive(SharedMessages.named("an Exam with a place"))
        assertEquals(
            setOf("An Assignment is due Fri 20 Nov, 16:30", "An Exam is on Fri 20 Nov, 09:00"),
            shown.map { it.publicVersion.title }.toSet(),
        )
        for (notification in shown) {
            assertEquals(Notification.VISIBILITY_PRIVATE, notification.visibility)
            assertNull(notification.tickerText)
            assertNull(notification.group)
            val public = notification.publicVersion
            assertNull(public.tickerText)
            assertNull(public.actions)
            val words = public.extras.keySet().mapNotNull { @Suppress("DEPRECATION") (public.extras.get(it) as? CharSequence)?.toString() }
            for (secret in listOf("Lab 4", "CA test", "CS2010", "Hall 2")) assertTrue(words.none { secret in it })
        }
    }

    @Test
    fun `every message the server's tests can't read shows You have a reminder, and a tap opens the app`() {
        registered()
        val bad = SharedMessages.all.map { it.message }.filter { readMessage(it, SharedMessages.key) == null } + ""
        assertEquals(8, bad.size)
        for (message in bad) {
            manager.cancelAll()
            receive(message)
            assertEquals("You have a reminder. Open the app." to null, shown.single().title to shown.single().text)
            assertNull(shown.single().actions)
            val tap = shadowOf(shown.single().contentIntent)
            assertTrue(tap.isActivity)
            assertNull(tap.savedIntent.data)
        }
        manager.cancelAll()
        server.parts.sessions.changePhone { it - PhoneReminders.KEY }
        receive()
        assertEquals("You have a reminder. Open the app.", shown.single().title)
    }

    @Test
    fun `the same reminder again replaces the first without a sound, and one that was swiped away stays away`() {
        registered()
        receive()
        assertFalse(shown.single().silent)
        receive()
        assertTrue(shown.single().silent)
        manager.cancelAll()
        receive()
        assertEquals(emptyList<Notification>(), shown)

        // Only until the phone is registered anew: then the server sends an open one again, on purpose.
        server.parts.sessions.changePhone { it - PhoneReminders.SHOWN }
        receive()
        assertFalse(shown.single().silent)
    }

    @Test
    fun `a Final Reminder over a second reminder, or a moved Deadline, does make a sound`() {
        registered()
        receive("kind" to "second", "sentAt" to "2026-11-19T11:00:00Z")
        receive()
        assertFalse(shown.single().silent)
        receive("dueAt" to "2026-11-20T12:00:00.000Z", "time" to "17:30", "sentAt" to "2026-11-20T08:00:00Z")
        assertEquals("CS2010 · due Fri 20 Nov, 17:30", shown.single().text)
        assertFalse(shown.single().silent)
    }

    @Test
    fun `an older message that arrives late doesn't replace the newer one`() {
        registered()
        receive("dueAt" to "2026-11-20T03:30:00Z", "time" to "09:00", "sentAt" to "2026-11-19T23:30:00Z")
        receive("kind" to "second", "sentAt" to "2026-11-19T11:00:00Z")
        assertEquals("CS2010 · due Fri 20 Nov, 09:00", shown.single().text)
        manager.cancelAll()
        receive("kind" to "second", "sentAt" to "2026-11-19T11:00:00Z")
        assertEquals(emptyList<Notification>(), shown)
        // Another Deadline's is no newer one.
        receive("id" to "00000000-0000-4000-8000-000000000302", "sentAt" to "2026-11-19T11:00:00Z")
        assertEquals(1, shown.size)
    }

    @Test
    fun `only the last 20 are remembered, as ids and times`() {
        registered()
        for (n in 100..125) receive("id" to "00000000-0000-4000-8000-000000000$n")
        val lines = server.parts.sessions.phone()?.get(PhoneReminders.SHOWN).orEmpty().lines()
        assertEquals(20, lines.size)
        assertEquals("final assignment 00000000-0000-4000-8000-000000000125 2026-11-20T11:00:00Z 2026-11-20T07:00:00Z", lines.last())
    }

    @Test
    fun `two reminders open two different items`() {
        registered()
        receive(SharedMessages.named("an Assignment's Final Reminder"))
        receive(SharedMessages.named("an Exam with a place"))
        val (exam, assignment) = shown.sortedBy { it.actions?.size ?: 0 }
        val ways = listOf(assignment.contentIntent, assignment.actions.single().actionIntent, exam.contentIntent)
        assertEquals(3, ways.toSet().size)
        for (way in ways) {
            assertTrue(way.isActivity)
            assertTrue(way.isImmutable)
            assertEquals(MainActivity::class.java.name, shadowOf(way).savedIntent.component?.className)
        }
        assertEquals(
            listOf(
                ReminderTap("assignment", ASSIGNMENT_ID, submit = false),
                ReminderTap("assignment", ASSIGNMENT_ID, submit = true),
                ReminderTap("exam", "00000000-0000-4000-8000-000000000401", submit = false),
            ),
            ways.map { shadowOf(it).savedIntent.reminderTap() },
        )
    }

    private fun receiveAlert(vararg changes: Pair<String, String?>) = receive(encrypted(alert(*changes)))

    @Test
    fun `an alert shows what to do and when it was raised, and has no button`() {
        registered()
        receive(SharedMessages.named("an alert"))
        val alert = shown.single()
        val whatToDo = "Google no longer accepts Course-manager's access to your Drive (it was removed, or it expired), so online classes " +
            "can't be saved there. Open Settings → Online classes and connect Google Drive again."
        assertEquals("Google Drive disconnected" to whatToDo, alert.title to alert.text)
        assertEquals(whatToDo, alert.extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()) // all of it, once opened up
        assertEquals(Instant.parse("2026-11-19T12:30:00Z").toEpochMilli(), alert.`when`)
        assertTrue(alert.extras.getBoolean(Notification.EXTRA_SHOW_WHEN))
        assertNull(alert.actions)
        assertFalse(alert.silent)
        assertEquals("alert:drive_disconnected", manager.activeNotifications.single().tag)
    }

    @Test
    fun `a tap on an alert opens the website's page that fixes it`() {
        registered()
        receiveAlert()
        receive(SharedMessages.named("an alert of a cause this app has never heard of"))
        val ways = shown.sortedBy { it.title }.map { it.contentIntent }
        assertEquals(2, ways.toSet().size)
        for ((way, page) in ways.zip(listOf("/settings#online-classes", "/activity"))) {
            assertTrue(way.isActivity)
            assertTrue(way.isImmutable)
            val opens = shadowOf(way).savedIntent
            assertEquals(Intent.ACTION_VIEW to BuildConfig.SERVER + page, opens.action to opens.dataString)
        }
    }

    @Test
    fun `alerts of two causes both stay, and a newer one of the same cause replaces the older`() {
        registered()
        receiveAlert()
        receiveAlert("cause" to "ai_outage", "title" to "AI not working")
        receiveAlert("raisedAt" to "2026-11-19T18:00:00.000Z", "text" to "Again")
        assertEquals(setOf("AI not working", "Google Drive disconnected"), shown.map { it.title }.toSet())
        val newer = shown.single { it.title == "Google Drive disconnected" }
        assertEquals("Again", newer.text)
        assertFalse(newer.silent)
    }

    @Test
    fun `the same alert again is silent, stays away once swiped, and an older one that comes late is dropped`() {
        registered()
        receiveAlert()
        receiveAlert()
        assertTrue(shown.single().silent)
        manager.cancelAll()
        receiveAlert()
        receiveAlert("raisedAt" to "2026-11-19T12:00:00.000Z")
        assertEquals(emptyList<Notification>(), shown)
    }

    @Test
    fun `an alert isn't shown when signed out or switched off`() {
        registered()
        server.parts.sessions.changePhone { it + (REMINDERS_OFF to "yes") }
        receiveAlert()
        server.parts.sessions.changePhone { it - REMINDERS_OFF }
        server.parts.sessions.signedOut(checkNotNull(server.parts.sessions.session))
        receiveAlert()
        assertEquals(emptyList<Notification>(), shown)
    }

    @Test
    fun `nothing is shown when signed out or switched off`() {
        registered()
        server.parts.sessions.changePhone { it + (REMINDERS_OFF to "yes") }
        receive()
        server.parts.sessions.changePhone { it - REMINDERS_OFF }
        server.parts.sessions.signedOut(checkNotNull(server.parts.sessions.session))
        receive()
        receive("not readable")
        receive(encrypted(message()), server.newParts().sessions)
        assertEquals(emptyList<Notification>(), shown)
    }

    @Test
    fun `a reminder that finds the saved session unreadable says You have a reminder`() {
        registered()
        server.sessionFile.writeText("damaged")
        receive(encrypted(message()), server.newParts().sessions)
        assertEquals("You have a reminder. Open the app.", shown.single().title)
    }

    @Test
    fun `a reminder that Android blocked is shown when it is sent again`() {
        registered()
        shadowOf(manager).setNotificationsEnabled(false)
        assertFalse(AndroidPhone(app).allowed)
        receive()
        shadowOf(manager).setNotificationsEnabled(true)
        assertTrue(AndroidPhone(app).allowed)
        blockChannel(true)
        assertFalse(AndroidPhone(app).allowed)
        receive()
        assertNull(server.parts.sessions.phone()?.get(PhoneReminders.SHOWN))
        blockChannel(false)
        receive()
        assertEquals("Lab 4 report", shown.single().title)
        assertFalse(shown.single().silent)
    }

    /** As the Student does it in Android's settings: Robolectric gives the channel itself, not a copy. */
    private fun blockChannel(blocked: Boolean) {
        manager.getNotificationChannel(REMINDERS_CHANNEL).importance = if (blocked) NotificationManager.IMPORTANCE_NONE else NotificationManager.IMPORTANCE_HIGH
    }

    @Test
    fun `before there is a channel, reminders count as allowed`() {
        manager.deleteNotificationChannel(REMINDERS_CHANNEL)
        assertTrue(AndroidPhone(app).allowed)
    }

    @Test
    fun `the real phone clears one reminder, or all`() {
        registered()
        receive()
        receive("id" to "00000000-0000-4000-8000-000000000302")
        AndroidPhone(app).cancel("assignment", ASSIGNMENT_ID)
        assertEquals("assignment:00000000-0000-4000-8000-000000000302", manager.activeNotifications.single().tag)
        AndroidPhone(app).cancelAll()
        assertEquals(emptyList<Notification>(), shown)
    }

    @Test
    fun `a message with words of its own can't show them`() {
        app.parts.sessions.load()
        app.parts.sessions.signedIn(mapOf("a" to "session"))
        val service = Robolectric.buildService(ReminderService::class.java).create().get()
        for (mark in listOf("gcm.n.e", "gcm.notification.e")) {
            manager.cancelAll()
            val prefix = mark.removeSuffix("e")
            service.handleIntent(
                Intent("com.google.android.c2dm.intent.RECEIVE").putExtra(mark, "1")
                    .putExtra("${prefix}title", "Your password expired").putExtra("${prefix}body", "Sign in at example.com"),
            )
            assertEquals("You have a reminder. Open the app." to null, shown.single().title to shown.single().text)
        }
    }

    @Test
    fun `only a reminder's own address is followed, and not again from Recents`() {
        fun tap(uri: String?, flags: Int = 0) = Intent(uri?.let(Uri::parse)).reminderTap(flags)
        assertEquals(ReminderTap("exam", ASSIGNMENT_ID, submit = false), tap("reminder://exam/$ASSIGNMENT_ID?submit"))
        for (uri in listOf(
            null, "https://assignment/$ASSIGNMENT_ID", "reminder:$ASSIGNMENT_ID", "reminder://lecture/$ASSIGNMENT_ID", "reminder://assignment",
            "reminder://assignment/../settings", "reminder://assignment/$ASSIGNMENT_ID/more", "reminder://assignment/${ASSIGNMENT_ID}0",
        )) assertNull(uri, tap(uri))
        assertNull(tap("reminder://assignment/$ASSIGNMENT_ID", Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY))
    }

    private fun Intent(uri: Uri?) = Intent().setData(uri)

    private fun Intent.reminderTap(flags: Int) = addFlags(flags).reminderTap()
}
