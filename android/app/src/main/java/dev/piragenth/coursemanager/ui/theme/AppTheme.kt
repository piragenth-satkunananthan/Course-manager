package dev.piragenth.coursemanager.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** The website's look on Android's standard parts, light or dark as the phone is. */
@Composable
fun AppTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalDark provides dark) {
        MaterialTheme(if (dark) DarkScheme else LightScheme, shapes = AppShapes, typography = AppTypography, content = content)
    }
}

internal val LightScheme = scheme(dark = false)
internal val DarkScheme = scheme(dark = true)

/** Every Material role, so none falls back to Material's purple. One accent: secondary and tertiary are teal too. */
private fun scheme(dark: Boolean): ColorScheme {
    fun c(colour: Colour) = colour.of(dark)
    return lightColorScheme(
        primary = c(Colour.Primary),
        onPrimary = c(Colour.PrimaryForeground),
        primaryContainer = c(Colour.PrimarySubtle),
        onPrimaryContainer = c(Colour.Primary),
        inversePrimary = Colour.PrimaryHover.of(!dark), // the darker teal: Primary is just under 4.5:1 here
        secondary = c(Colour.Primary),
        onSecondary = c(Colour.PrimaryForeground),
        secondaryContainer = c(Colour.PrimarySubtle),
        onSecondaryContainer = c(Colour.Primary),
        tertiary = c(Colour.Primary),
        onTertiary = c(Colour.PrimaryForeground),
        tertiaryContainer = c(Colour.PrimarySubtle),
        onTertiaryContainer = c(Colour.Primary),
        background = c(Colour.Background),
        onBackground = c(Colour.Foreground),
        surface = c(Colour.Background),
        onSurface = c(Colour.Foreground),
        surfaceVariant = c(Colour.Muted),
        onSurfaceVariant = c(Colour.MutedForeground),
        surfaceTint = c(Colour.Primary),
        inverseSurface = c(Colour.Foreground),
        inverseOnSurface = c(Colour.Background),
        error = c(Colour.Destructive),
        onError = c(Colour.DestructiveForeground),
        errorContainer = c(Colour.DestructiveSubtle),
        onErrorContainer = c(Colour.Destructive),
        outline = c(Colour.Input),
        outlineVariant = c(Colour.Border),
        scrim = Color.Black,
        surfaceBright = c(Colour.Card),
        surfaceContainer = c(Colour.Card),
        surfaceContainerHigh = c(Colour.Card),
        surfaceContainerHighest = c(Colour.Muted),
        surfaceContainerLow = c(Colour.Card),
        surfaceContainerLowest = c(Colour.Card),
        surfaceDim = c(Colour.Muted),
        primaryFixed = c(Colour.PrimarySubtle),
        primaryFixedDim = c(Colour.PrimarySubtle),
        onPrimaryFixed = c(Colour.Primary),
        onPrimaryFixedVariant = c(Colour.Primary),
        secondaryFixed = c(Colour.PrimarySubtle),
        secondaryFixedDim = c(Colour.PrimarySubtle),
        onSecondaryFixed = c(Colour.Primary),
        onSecondaryFixedVariant = c(Colour.Primary),
        tertiaryFixed = c(Colour.PrimarySubtle),
        tertiaryFixedDim = c(Colour.PrimarySubtle),
        onTertiaryFixed = c(Colour.Primary),
        onTertiaryFixedVariant = c(Colour.Primary),
    )
}

/** Design system 2.3: fields and badges, then buttons and cards, then sheets and dialogs. */
private val AppShapes = Shapes(
    extraSmall = RoundedCornerShape(6.dp),
    small = RoundedCornerShape(6.dp),
    medium = RoundedCornerShape(10.dp),
    large = RoundedCornerShape(14.dp),
    extraLarge = RoundedCornerShape(14.dp),
)

private fun text(size: Int, line: Int, weight: FontWeight) = TextStyle(fontSize = size.sp, lineHeight = line.sp, fontWeight = weight)

/** Design system 2.2, in the phone's own typeface: the website's font isn't in the repository. 12 sp is for badges only. */
private val AppTypography = Typography(
    headlineSmall = text(24, 32, FontWeight.Bold), // text-display, on phones
    titleLarge = text(20, 28, FontWeight.SemiBold), // text-title
    titleMedium = text(18, 26, FontWeight.SemiBold), // text-heading
    titleSmall = text(16, 24, FontWeight.SemiBold), // text-body-strong
    bodyLarge = text(16, 24, FontWeight.Normal), // text-body
    bodyMedium = text(14, 20, FontWeight.Normal), // text-small
    bodySmall = text(14, 20, FontWeight.Normal),
    labelLarge = text(14, 20, FontWeight.SemiBold), // buttons
    labelMedium = text(12, 16, FontWeight.Medium), // text-caption
    labelSmall = text(12, 16, FontWeight.Medium),
)
