package dev.piragenth.coursemanager.ui.theme

import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

/** Whether the dark colours are showing. */
val LocalDark = staticCompositionLocalOf { false }

/**
 * The website's colours (docs/design-system.md, 2.1; src/app/globals.css), each written once as a light and dark pair.
 * Screens use these or the Material roles made from them, never a colour of their own. ColourTest checks their contrast
 * and that they are still the website's.
 */
enum class Colour(private val light: Long, private val dark: Long) {
    Background(0xFFF8FAFC, 0xFF0B1120),
    Foreground(0xFF0F172A, 0xFFE2E8F0),
    Card(0xFFFFFFFF, 0xFF111827),
    CardForeground(0xFF0F172A, 0xFFE2E8F0),
    Muted(0xFFF1F5F9, 0xFF1E293B),
    MutedForeground(0xFF475569, 0xFF94A3B8),
    Primary(0xFF0F766E, 0xFF2DD4BF),
    PrimaryHover(0xFF115E59, 0xFF5EEAD4),
    PrimaryForeground(0xFFFFFFFF, 0xFF042F2E),
    PrimarySubtle(0xFFF0FDFA, 0xFF042F2E),
    Border(0xFFE2E8F0, 0xFF334155),
    Input(0xFF8291A6, 0xFF64748B),
    Ring(0xFF0F766E, 0xFF2DD4BF),
    Destructive(0xFFB91C1C, 0xFFF87171),
    DestructiveForeground(0xFFFFFFFF, 0xFF450A0A),
    DestructiveSubtle(0xFFFEF2F2, 0xFF450A0A),
    Warning(0xFFB45309, 0xFFFBBF24),
    WarningSubtle(0xFFFFFBEB, 0xFF451A03),
    Success(0xFF15803D, 0xFF4ADE80),
    SuccessSubtle(0xFFF0FDF4, 0xFF052E16),
    CourseBlue(0xFF1D4ED8, 0xFF60A5FA),
    CourseViolet(0xFF6D28D9, 0xFFA78BFA),
    CoursePink(0xFFBE185D, 0xFFF472B6),
    CourseOrange(0xFFC2410C, 0xFFFB923C),
    CourseCyan(0xFF0E7490, 0xFF22D3EE),
    CourseOlive(0xFF4D7C0F, 0xFFA3E635),
    CourseSlate(0xFF475569, 0xFF94A3B8);

    fun of(dark: Boolean) = Color(if (dark) this.dark else light)

    val value: Color
        @Composable get() = of(LocalDark.current)
}
