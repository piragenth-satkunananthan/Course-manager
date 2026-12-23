package dev.piragenth.coursemanager.reminders

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.net.Uri
import androidx.core.net.toUri
import dev.piragenth.coursemanager.MainActivity
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.session.SessionState
import dev.piragenth.coursemanager.session.Sessions
import dev.piragenth.coursemanager.session.Sessions.Companion.REMINDERS_OFF
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.websitePage
import java.time.Instant

const val REMINDERS_CHANNEL = "reminders"

/** One tag for each Deadline and each cause of an alert, so a newer notification replaces the older one. */
fun reminderTag(type: String, id: String) = "$type:$id"

const val UNREADABLE_TAG = "unread"
const val NOTIFICATION_ID = 1

val Context.notifications: NotificationManager get() = getSystemService(NotificationManager::class.java)

/** At the app's start, so Android's settings have it before the first reminder. */
fun Context.createRemindersChannel() = notifications.createNotificationChannel(
    NotificationChannel(REMINDERS_CHANNEL, getString(R.string.reminders_channel), NotificationManager.IMPORTANCE_HIGH),
)

/** Android shows them: neither the app's notifications nor this kind of them is switched off. */
val Context.remindersAllowed
    get() = notifications.areNotificationsEnabled() &&
        notifications.getNotificationChannel(REMINDERS_CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE

/**
 * Shows a reminder or an alert from what its message holds. It has no way to call the server, because Google wants the notification
 * shown at once, and a slow connection could lose it.
 */
class ReminderNotifications(private val context: Context, private val sessions: Sessions) {
    fun received(data: Map<String, String>) {
        sessions.load()
        context.createRemindersChannel()
        if (!context.remindersAllowed) return // not remembered as shown, so it can still come later
        val kept = sessions.phone()
        if (kept == null) {
            if ((sessions.state.value as? SessionState.SignedOut)?.unreadable == true) showUnreadable()
            return
        }
        if (REMINDERS_OFF in kept) return
        val message = readMessage(data["m"], kept[PhoneReminders.KEY]) ?: return showUnreadable()

        val shown = kept[PhoneReminders.SHOWN].orEmpty().lines().filter { it.isNotEmpty() }.map(::Shown)
        val new = when (message) {
            is PhoneMessage -> Shown(message)
            is PhoneAlert -> Shown(message)
        }
        if (shown.any { it.item == new.item && it.sentAt > new.sentAt }) return // it was late: a newer one has been here
        val again = shown.any { it.reminder == new.reminder }
        val tag = new.item.let { (type, id) -> reminderTag(type, id) }
        if (again && context.notifications.activeNotifications.none { it.tag == tag }) return // swiped away
        val notification = when (message) {
            is PhoneMessage -> notification(message, silent = again)
            is PhoneAlert -> notification(message, silent = again)
        }
        context.notifications.notify(tag, NOTIFICATION_ID, notification)
        val lines = (shown.filter { it.reminder != new.reminder } + new).takeLast(REMEMBERED).joinToString("\n") { it.line }
        val stillIn = sessions.changePhone { it + (PhoneReminders.SHOWN to lines) } != null
        if (!stillIn) context.notifications.cancel(tag, NOTIFICATION_ID) // signed out at this very moment
    }

    /** One that was shown, as a line of ids and times: `kind type id dueAt sentAt`. */
    private class Shown(val line: String) {
        constructor(m: PhoneMessage) : this("${m.kind} ${m.type} ${m.id} ${m.dueAt} ${m.sentAt}")
        constructor(a: PhoneAlert) : this("$ALERT $ALERT ${a.cause} ${a.raisedAt} ${a.raisedAt}")

        private val words = line.split(" ")
        val item = words.subList(1, 3)
        val reminder = words.subList(0, 4)
        val sentAt: Instant = Instant.parse(words[4])
    }

    private fun showUnreadable() = context.notifications.notify(
        UNREADABLE_TAG,
        NOTIFICATION_ID,
        builder(context.getString(R.string.reminder_unreadable)).setContentIntent(open(null)).build(),
    )

    private fun notification(message: PhoneMessage, silent: Boolean): Notification {
        val words = DateWords(context.resources, message.timeFormat == "12h")
        val at = "${words.day(message.date)}, ${message.time?.let(words::time) ?: context.getString(R.string.time_not_announced)}"
        val text = when {
            message.isAssignment -> context.getString(R.string.reminder_assignment, message.courseCode, at)
            message.place.isNullOrBlank() -> context.getString(R.string.reminder_exam, message.courseCode, at)
            else -> context.getString(R.string.reminder_exam_place, message.courseCode, at, message.place)
        }
        val private = context.getString(if (message.isAssignment) R.string.reminder_assignment_private else R.string.reminder_exam_private, at)
        val item = "$REMINDER_SCHEME://${message.type}/${message.id}".toUri()
        val reminder = builder(message.title)
            .setContentText(text)
            .setContentIntent(open(item))
            .setOnlyAlertOnce(silent)
            .setPublicVersion(builder(private).build())
        if (message.isAssignment) {
            val icon = Icon.createWithResource(context, R.drawable.ic_check)
            val submit = open(item.buildUpon().encodedQuery(SUBMIT).build())
            reminder.addAction(
                Notification.Action.Builder(icon, context.getString(R.string.reminder_submit), submit).setAuthenticationRequired(true).build(),
            )
        }
        return reminder.build()
    }

    /** An alert can wait on the server for quiet hours to end, so it says when it was raised. */
    private fun notification(alert: PhoneAlert, silent: Boolean): Notification = builder(alert.title)
        .setContentText(alert.text)
        .setStyle(Notification.BigTextStyle().bigText(alert.text))
        .setWhen(alert.raisedAt.toEpochMilli())
        .setShowWhen(true)
        .setContentIntent(open(websitePage(alert.page)))
        .setOnlyAlertOnce(silent)
        .build()

    private fun builder(title: String) = Notification.Builder(context, REMINDERS_CHANNEL)
        .setSmallIcon(R.drawable.ic_calendar_clock)
        .setContentTitle(title)
        .setCategory(Notification.CATEGORY_REMINDER)
        .setVisibility(Notification.VISIBILITY_PRIVATE)
        .setAutoCancel(true)

    /** Different [data] keeps the ways into the app apart: Android gives two intents that differ only in extras the same one. */
    private fun open(data: Uri?) = open(Intent(context, MainActivity::class.java).setData(data))

    private fun open(page: Intent) = PendingIntent.getActivity(
        context,
        0,
        page.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    private companion object {
        /** So many reminders are remembered as shown. */
        const val REMEMBERED = 20
    }
}
