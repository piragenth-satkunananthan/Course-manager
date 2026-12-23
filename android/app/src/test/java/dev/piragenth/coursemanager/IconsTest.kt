package dev.piragenth.coursemanager

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.GraphicsMode

/**
 * Android itself draws a notification's icons, and it reads their paths more strictly than Compose does: with a path it
 * can't read (an arc's flags written together, "0 00-2-2") it throws the whole reminder away without a word (#192).
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class IconsTest {
    @Test
    fun `Android itself can read every icon`() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val icons = R.drawable::class.java.fields.filter { it.name.startsWith("ic_") }
        val unreadable = icons.filter { runCatching { checkNotNull(context.getDrawable(it.getInt(null))) }.isFailure }.map { it.name }
        assertEquals(emptyList<String>(), unreadable)
    }
}
