// SPDX-License-Identifier: GPL-3.0-only
// The installer's Material 3 theme: the colours of the phone's wallpaper on Android 12 and later,
// otherwise the terracotta scheme of the design (seed #e5602e); light or dark with the system; and
// its few icons.
package io.github.tizenshelf.tizenshelf.installer

import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** The colours Material has no role for: success, and the drawing's TV, floor, paper and glow. */
@Immutable
data class Extra(
    val ok: Color,
    val okContainer: Color,
    val onOkContainer: Color,
    val tvBody: Color,
    val floor: Color,
    val paper: Color,
    val glow: Color,
)

private val LightExtra = Extra(
    ok = Color(0xFF2E6A3E), okContainer = Color(0xFFB4F1BF), onOkContainer = Color(0xFF00210B),
    tvBody = Color(0xFF1C1B1A), floor = Color(0x243C1E0A), paper = Color(0xFFFFFDFB), glow = Color(0x4DFFA06E),
)

private val DarkExtra = Extra(
    ok = Color(0xFF98D5A3), okContainer = Color(0xFF14512A), onOkContainer = Color(0xFFB4F1BF),
    tvBody = Color(0xFF0B0A0A), floor = Color(0x80000000), paper = Color(0xFF2A201C), glow = Color(0x29FF8250),
)

val LocalExtra = staticCompositionLocalOf { LightExtra }

private val Light = lightColorScheme(
    primary = Color(0xFF9A4521), onPrimary = Color.White,
    primaryContainer = Color(0xFFFFDBCC), onPrimaryContainer = Color(0xFF380D00),
    secondary = Color(0xFF9A4521), onSecondary = Color.White,
    secondaryContainer = Color(0xFFFFDBCC), onSecondaryContainer = Color(0xFF380D00),
    tertiary = Color(0xFF9A4521), onTertiary = Color.White,
    background = Color(0xFFFFF8F5), onBackground = Color(0xFF231A15),
    surface = Color(0xFFFFF8F5), onSurface = Color(0xFF231A15),
    surfaceVariant = Color(0xFFF5DED5), onSurfaceVariant = Color(0xFF53443C),
    surfaceContainerLowest = Color.White, surfaceContainerLow = Color(0xFFFFF1EB),
    surfaceContainer = Color(0xFFFBEBE4), surfaceContainerHigh = Color(0xFFF6E7E0),
    surfaceContainerHighest = Color(0xFFF0E0D9),
    outline = Color(0xFF85736B), outlineVariant = Color(0xFFD8C2B8),
    error = Color(0xFFBA1A1A), onError = Color.White,
    errorContainer = Color(0xFFFFDAD6), onErrorContainer = Color(0xFF410002),
    inverseSurface = Color(0xFF392E2A), inverseOnSurface = Color(0xFFFFEDE6), inversePrimary = Color(0xFFFFB596),
)

private val Dark = darkColorScheme(
    primary = Color(0xFFFFB596), onPrimary = Color(0xFF581D00),
    primaryContainer = Color(0xFF7B2F0D), onPrimaryContainer = Color(0xFFFFDBCC),
    secondary = Color(0xFFFFB596), onSecondary = Color(0xFF581D00),
    secondaryContainer = Color(0xFF7B2F0D), onSecondaryContainer = Color(0xFFFFDBCC),
    tertiary = Color(0xFFFFB596), onTertiary = Color(0xFF581D00),
    background = Color(0xFF1A110D), onBackground = Color(0xFFF1DFD7),
    surface = Color(0xFF1A110D), onSurface = Color(0xFFF1DFD7),
    surfaceVariant = Color(0xFF53443C), onSurfaceVariant = Color(0xFFD8C2B8),
    surfaceContainerLowest = Color(0xFF140C09), surfaceContainerLow = Color(0xFF231915),
    surfaceContainer = Color(0xFF271D19), surfaceContainerHigh = Color(0xFF2F2420),
    surfaceContainerHighest = Color(0xFF3A2F2A),
    outline = Color(0xFFA08D85), outlineVariant = Color(0xFF53443C),
    error = Color(0xFFFFB4AB), onError = Color(0xFF690005),
    errorContainer = Color(0xFF93000A), onErrorContainer = Color(0xFFFFDAD6),
    inverseSurface = Color(0xFFF1DFD7), inverseOnSurface = Color(0xFF392E2A), inversePrimary = Color(0xFF9A4521),
)

/** The phone's address, read across the room: 28/34 medium, digits of one width. */
val AddressStyle = TextStyle(fontSize = 28.sp, lineHeight = 34.sp, fontWeight = FontWeight.Medium, fontFeatureSettings = "tnum", letterSpacing = 0.3.sp)

@Composable
fun InstallerTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    val base = Typography()
    // Headline 32/40 regular as in the design; everything else is Material's scale, in sp.
    val type = base.copy(headlineLarge = base.headlineLarge.copy(fontWeight = FontWeight.Normal))
    val context = LocalContext.current
    val scheme = when {
        Build.VERSION.SDK_INT >= 31 -> if (dark) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
        else -> if (dark) Dark else Light
    }
    // The drawing's light and paper follow the scheme: the glow is the primary's light tone, the
    // paper the lightest (or, in the dark, a raised) surface. Success and the TV stay as they are.
    val extra = (if (dark) DarkExtra else LightExtra).copy(
        glow = (if (dark) scheme.primary else scheme.inversePrimary).copy(alpha = if (dark) 0.16f else 0.30f),
        paper = if (dark) scheme.surfaceContainerHigh else scheme.surfaceContainerLowest,
    )
    CompositionLocalProvider(LocalExtra provides extra) {
        MaterialTheme(colorScheme = scheme, typography = type, content = content)
    }
}

private fun icon(path: String): ImageVector =
    ImageVector.Builder(defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
        .addPath(PathParser().parsePathString(path).toNodes(), fill = SolidColor(Color.Black))
        .build()

/** Material Symbols, as drawn in the design; only these few, so no icon library. */
object Icons {
    val close = icon("M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z")
    val back = icon("M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z")
    val help = icon("M11 18h2v-2h-2zm1-16a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm0-14a4 4 0 0 0-4 4h2a2 2 0 1 1 4 0c0 2-3 1.75-3 5h2c0-2.25 3-2.5 3-5a4 4 0 0 0-4-4z")
    val copy = icon("M9 18q-.8 0-1.4-.6T7 16V4q0-.8.6-1.4T9 2h9q.8 0 1.4.6T20 4v12q0 .8-.6 1.4T18 18zm0-2h9V4H9zm-4 6q-.8 0-1.4-.6T3 20V6h2v14h11v2z")
    val error = icon("M12 17q.4 0 .7-.3t.3-.7-.3-.7-.7-.3-.7.3-.3.7.3.7.7.3zm-1-4h2V7h-2zm1 9a10 10 0 1 1 0-20 10 10 0 0 1 0 20z")
    val external = icon("M5 21q-.8 0-1.4-.6T3 19V5q0-.8.6-1.4T5 3h7v2H5v14h14v-7h2v7q0 .8-.6 1.4T19 21zm4.7-5.3-1.4-1.4L17.6 5H14V3h7v7h-2V6.4z")
    val tv = icon("M21 3H3q-.8 0-1.4.6T1 5v12q0 .8.6 1.4T3 19h5v2h8v-2h5q.8 0 1.4-.6T23 17V5q0-.8-.6-1.4T21 3zm0 14H3V5h18z")
    val check = icon("M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z")
    val paste = icon("M5 21q-.8 0-1.4-.6T3 19V5q0-.8.6-1.4T5 3h4.2q.3-.9 1.1-1.4T12 1t1.8.6T14.9 3H19q.8 0 1.4.6T21 5v14q0 .8-.6 1.4T19 21zm0-2h14V5h-2v3H7V5H5zm7-14q.4 0 .7-.3T13 4t-.3-.7T12 3t-.7.3T11 4t.3.7.7.3z")
}
