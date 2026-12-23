package dev.piragenth.coursemanager

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.lifecycle.ViewModelProvider
import dev.piragenth.coursemanager.reminders.ASSIGNMENT_ID
import dev.piragenth.coursemanager.reminders.ReminderTap
import dev.piragenth.coursemanager.reminders.Taps
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner

/** How a tapped reminder gets into the app. What it does there is in ReminderTapTest. */
@RunWith(RobolectricTestRunner::class)
class MainActivityTest {
    private val tapped = Intent(Intent.ACTION_VIEW, Uri.parse("reminder://assignment/$ASSIGNMENT_ID"))
    private val MainActivity.tap get() = ViewModelProvider(this)[Taps::class.java].open

    private fun started(intent: Intent, saved: Bundle? = null) = Robolectric.buildActivity(MainActivity::class.java, intent).create(saved)

    @Test
    fun `a tap reaches the app when it was closed, and when it was open`() {
        assertEquals(ReminderTap("assignment", ASSIGNMENT_ID, submit = false), started(tapped).get().tap)
        val open = started(Intent(Intent.ACTION_MAIN))
        assertNull(open.get().tap)
        val submit = Intent(tapped).setData(Uri.parse("${tapped.data}?submit"))
        open.newIntent(submit)
        assertEquals(ReminderTap("assignment", ASSIGNMENT_ID, submit = true), open.get().tap)
        open.newIntent(Intent(Intent.ACTION_MAIN)) // the app's own icon doesn't drop one that waits
        assertEquals(ReminderTap("assignment", ASSIGNMENT_ID, submit = true), open.get().tap)
    }

    @Test
    fun `an intent that comes again does nothing`() {
        assertNull(started(tapped, saved = Bundle()).get().tap)
        assertNull(started(Intent(tapped).addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)).get().tap)
    }
}
