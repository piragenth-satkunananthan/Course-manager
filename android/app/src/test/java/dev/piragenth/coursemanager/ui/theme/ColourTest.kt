package dev.piragenth.coursemanager.ui.theme

import android.content.res.Configuration
import androidx.compose.material3.ColorScheme
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb
import dev.piragenth.coursemanager.R
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

/** The same pairs as the website's tests/unit/contrast.test.ts, in both schemes. */
@RunWith(RobolectricTestRunner::class)
class ColourTest {
    private val schemes = listOf(false, true)

    /** The WCAG 2.x contrast ratio. */
    private fun contrast(a: Color, b: Color): Float {
        val (dark, light) = listOf(a.luminance(), b.luminance()).sorted()
        return (light + 0.05f) / (dark + 0.05f)
    }

    private fun check(atLeast: Float, text: Colour, on: Colour) = schemes.forEach { dark ->
        val ratio = contrast(text.of(dark), on.of(dark))
        assertTrue("$text on $on, ${if (dark) "dark" else "light"}: $ratio", ratio >= atLeast)
    }

    @Test
    fun `measures contrast like WCAG`() {
        assertEquals(21f, contrast(Color.Black, Color.White), 0.001f)
        assertEquals(4.54f, contrast(Color(0xFF767676), Color.White), 0.005f)
    }

    @Test
    fun `text is at least 4,5 to 1 on the page and on cards`() {
        val text = listOf(
            Colour.Foreground, Colour.CardForeground, Colour.MutedForeground, Colour.Primary,
            Colour.Destructive, Colour.Warning, Colour.Success,
        )
        for (t in text) for (on in listOf(Colour.Background, Colour.Card)) check(4.5f, t, on)
    }

    @Test
    fun `text is at least 4,5 to 1 on its button or subtle fill`() {
        check(4.5f, Colour.PrimaryForeground, Colour.Primary)
        check(4.5f, Colour.PrimaryForeground, Colour.PrimaryHover)
        check(4.5f, Colour.DestructiveForeground, Colour.Destructive)
        check(4.5f, Colour.MutedForeground, Colour.Muted)
        check(4.5f, Colour.Primary, Colour.PrimarySubtle)
        check(4.5f, Colour.Destructive, Colour.DestructiveSubtle)
        check(4.5f, Colour.Warning, Colour.WarningSubtle)
        check(4.5f, Colour.Success, Colour.SuccessSubtle)
    }

    @Test
    fun `field borders, the focus ring and Course colours are at least 3 to 1 on cards`() {
        for (c in listOf(Colour.Input, Colour.Ring) + Colour.entries.filter { it.name.startsWith("Course") }) check(3f, c, Colour.Card)
    }

    @Test
    fun `the Material roles made from them can be read too`() {
        val pairs: List<Pair<String, (ColorScheme) -> Pair<Color, Color>>> = listOf(
            "primary" to { it.onPrimary to it.primary },
            "primaryContainer" to { it.onPrimaryContainer to it.primaryContainer },
            "secondary" to { it.onSecondary to it.secondary },
            "secondaryContainer" to { it.onSecondaryContainer to it.secondaryContainer },
            "tertiary" to { it.onTertiary to it.tertiary },
            "tertiaryContainer" to { it.onTertiaryContainer to it.tertiaryContainer },
            "background" to { it.onBackground to it.background },
            "surface" to { it.onSurface to it.surface },
            "surfaceVariant" to { it.onSurfaceVariant to it.surfaceVariant },
            "surfaceContainerHigh" to { it.onSurfaceVariant to it.surfaceContainerHigh },
            "surfaceContainerHighest" to { it.onSurfaceVariant to it.surfaceContainerHighest },
            "inverseSurface" to { it.inverseOnSurface to it.inverseSurface },
            "inversePrimary" to { it.inversePrimary to it.inverseSurface },
            "error" to { it.onError to it.error },
            "errorContainer" to { it.onErrorContainer to it.errorContainer },
        )
        for (scheme in listOf(LightScheme, DarkScheme)) for ((name, pair) in pairs) {
            val (text, on) = pair(scheme)
            assertTrue("$name ${contrast(text, on)}", contrast(text, on) >= 4.5f)
        }
    }

    @Test
    fun `the colours are still the website's`() {
        val css = File("../../src/app/globals.css").readText()
        val website = Regex("""--([\w-]+):\s*light-dark\(#(\w{6}),\s*#(\w{6})\)""").findAll(css)
            .associate { (_, name, light, dark) -> name.split("-").joinToString("") { it.replaceFirstChar(Char::uppercase) } to (light to dark) }
        fun hex(c: Color) = "%06x".format(c.toArgb() and 0xFFFFFF)
        assertTrue(website.isNotEmpty())
        assertEquals(website, Colour.entries.associate { it.name to (hex(it.of(dark = false)) to hex(it.of(dark = true))) })
    }

    private operator fun MatchResult.component1() = groupValues[0]

    private operator fun MatchResult.component2() = groupValues[1]

    private operator fun MatchResult.component3() = groupValues[2]

    private operator fun MatchResult.component4() = groupValues[3]

    @Test
    fun `the window Android draws first has the page's colour`() {
        for ((qualifier, dark) in listOf("notnight" to false, "night" to true)) {
            RuntimeEnvironment.setQualifiers("+$qualifier")
            val context = RuntimeEnvironment.getApplication()
            val night = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
            assertEquals(dark, night == Configuration.UI_MODE_NIGHT_YES)
            assertEquals(Colour.Background.of(dark).toArgb(), context.getColor(R.color.window_background))
        }
    }
}
