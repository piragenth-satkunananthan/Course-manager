package dev.piragenth.coursemanager.api

import java.time.LocalTime
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

/** `GET /settings` for Reminder settings. Read apart from [Settings], so nothing in it can keep Home from loading. */
@Serializable
data class ReminderSettings(val notify: ReminderTimes, val defaults: Settings.Defaults)

/** The settings of the website's Notifications that the app can change. Null is off. */
@Serializable
data class ReminderTimes(
    val digestOn: Boolean,
    @Serializable(TimeText::class) val digestTime: LocalTime,
    val reminderHours: Int,
    val secondReminderHours: Int?,
    @Serializable(TimeText::class) val quietStart: LocalTime?,
    @Serializable(TimeText::class) val quietEnd: LocalTime?,
) {
    /** With the [fields] as they are in [mine]. */
    fun with(mine: ReminderTimes, fields: Set<ReminderField>) = ReminderTimes(
        digestOn = if (ReminderField.Digest in fields) mine.digestOn else digestOn,
        digestTime = if (ReminderField.Digest in fields) mine.digestTime else digestTime,
        reminderHours = if (ReminderField.Final in fields) mine.reminderHours else reminderHours,
        secondReminderHours = if (ReminderField.Second in fields) mine.secondReminderHours else secondReminderHours,
        quietStart = if (ReminderField.Quiet in fields) mine.quietStart else quietStart,
        quietEnd = if (ReminderField.Quiet in fields) mine.quietEnd else quietEnd,
    )

    /** `PATCH /settings` for the [fields] only: null turns one off, and one that isn't there stays as it is. */
    fun body(fields: Set<ReminderField>): JsonObject = buildJsonObject {
        putJsonObject("notify") {
            if (ReminderField.Digest in fields) {
                put("digestOn", digestOn)
                if (digestOn) put("digestTime", digestTime.toString())
            }
            if (ReminderField.Final in fields) put("reminderHours", reminderHours)
            if (ReminderField.Second in fields) put("secondReminderHours", secondReminderHours)
            if (ReminderField.Quiet in fields) {
                put("quietStart", quietStart?.toString())
                put("quietEnd", quietEnd?.toString())
            }
        }
    }
}

/** What is changed together. One end of quiet hours without the other could be joined to one the Student never saw. */
enum class ReminderField { Digest, Final, Second, Quiet }
