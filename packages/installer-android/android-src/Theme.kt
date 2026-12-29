// SPDX-License-Identifier: GPL-3.0-only
// The installer's theme: the store's "Evening" colours and its font, Overpass, light or dark with the
// system. One white plate is the one main action; orange marks only the part of the address being typed. The
// values are the site's and the page's on a computer (packages/installer/src/ui/tokens.ts).
package io.github.tizenshelf.tizenshelf.installer

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp

/** The colours Material has no role for. */
@Immutable
data class Extra(
    /** The one main action: its plate and the words on it. */
    val plate: Color,
    val onPlate: Color,
    /** Raised (cards, fields) and overlay (a held button, key caps) on the ground. */
    val raised: Color,
    val overlay: Color,
    val muted: Color,
    val hair: Color,
    /** The bar under the part of the address that is typed. Nothing else is orange. */
    val accent: Color,
    val ok: Color,
    val bad: Color,
)

private val LightExtra = Extra(
    plate = Color(0xFF151413), onPlate = Color(0xFFFAF8F6), raised = Color(0xFFF1EDE9), overlay = Color(0xFFE4DFDA),
    muted = Color(0xFF6A645F), hair = Color(0x1F151413), accent = Color(0xFFB2491F), ok = Color(0xFF2E6A3E), bad = Color(0xFFB3261E),
)

private val DarkExtra = Extra(
    plate = Color(0xFFF5F5F7), onPlate = Color(0xFF151413), raised = Color(0xFF1A1817), overlay = Color(0xFF2B2826),
    muted = Color(0xFF9D9C9F), hair = Color(0x1FFFFFFF), accent = Color(0xFFFF8A4C), ok = Color(0xFF82E09F), bad = Color(0xFFFF9B8F),
)

val LocalExtra = staticCompositionLocalOf { DarkExtra }

// Material's roles, for the parts drawn by Material (text fields, the snackbar, text buttons): the
// ground, the text, the links in the link colour.
private val Light = lightColorScheme(
    primary = Color(0xFFA3401A), onPrimary = Color.White,
    secondary = Color(0xFFA3401A), onSecondary = Color.White,
    tertiary = Color(0xFFA3401A), onTertiary = Color.White,
    background = Color(0xFFFAF8F6), onBackground = Color(0xFF151413),
    surface = Color(0xFFFAF8F6), onSurface = Color(0xFF151413),
    surfaceVariant = Color(0xFFF1EDE9), onSurfaceVariant = Color(0xFF3A3633),
    surfaceContainerLowest = Color(0xFFFAF8F6), surfaceContainerLow = Color(0xFFF1EDE9),
    surfaceContainer = Color(0xFFF1EDE9), surfaceContainerHigh = Color(0xFFE4DFDA),
    surfaceContainerHighest = Color(0xFFE4DFDA),
    outline = Color(0xFF6A645F), outlineVariant = Color(0xFFDCD6D0),
    error = Color(0xFFB3261E), onError = Color.White,
    inverseSurface = Color(0xFF151413), inverseOnSurface = Color(0xFFFAF8F6), inversePrimary = Color(0xFFFFB08A),
)

private val Dark = darkColorScheme(
    primary = Color(0xFFFFB08A), onPrimary = Color(0xFF151413),
    secondary = Color(0xFFFFB08A), onSecondary = Color(0xFF151413),
    tertiary = Color(0xFFFFB08A), onTertiary = Color(0xFF151413),
    background = Color(0xFF0D0C0B), onBackground = Color(0xFFF5F5F7),
    surface = Color(0xFF0D0C0B), onSurface = Color(0xFFF5F5F7),
    surfaceVariant = Color(0xFF1A1817), onSurfaceVariant = Color(0xFFD6D5D8),
    surfaceContainerLowest = Color(0xFF0D0C0B), surfaceContainerLow = Color(0xFF1A1817),
    surfaceContainer = Color(0xFF1A1817), surfaceContainerHigh = Color(0xFF2B2826),
    surfaceContainerHighest = Color(0xFF2B2826),
    outline = Color(0xFF9D9C9F), outlineVariant = Color(0xFF2E2C2B),
    error = Color(0xFFFF9B8F), onError = Color(0xFF151413),
    inverseSurface = Color(0xFFF5F5F7), inverseOnSurface = Color(0xFF151413), inversePrimary = Color(0xFFA3401A),
)

/** Overpass in the three weights the screens use. Letters it lacks come from the system's fonts. */
val Overpass = FontFamily(
    Font(R.font.overpass_regular, FontWeight.Normal),
    Font(R.font.overpass_bold, FontWeight.Bold),
    Font(R.font.overpass_extrabold, FontWeight.ExtraBold),
)

/** The phone's address, read across the room: digits of one width. */
val AddressStyle = TextStyle(fontFamily = Overpass, fontSize = 17.sp, lineHeight = 24.sp, fontFeatureSettings = "tnum")

/**
 * The address to check on the TV, read across the room; the screen gives it its size (AddressParts).
 * One line that does not change, so no tabular digits: shaping with a font feature the headline font
 * has not used cost an 11 ms frame.
 */
val AddressLargeStyle = TextStyle(fontFamily = Overpass, fontWeight = FontWeight.ExtraBold)

@Composable
fun InstallerTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    val base = Typography()
    fun TextStyle.over() = copy(fontFamily = Overpass)
    // The title 32/36 extra bold, the line under it 18/26, as the store's pages.
    val type = Typography(
        displayLarge = base.displayLarge.over(), displayMedium = base.displayMedium.over(), displaySmall = base.displaySmall.over(),
        headlineLarge = TextStyle(fontFamily = Overpass, fontSize = 32.sp, lineHeight = 36.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = (-0.01).em, lineBreak = LineBreak.Heading),
        headlineMedium = base.headlineMedium.over(), headlineSmall = base.headlineSmall.over().copy(fontWeight = FontWeight.ExtraBold),
        titleLarge = base.titleLarge.over(),
        titleMedium = TextStyle(fontFamily = Overpass, fontSize = 18.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold),
        titleSmall = TextStyle(fontFamily = Overpass, fontSize = 16.sp, lineHeight = 22.sp, fontWeight = FontWeight.Normal),
        bodyLarge = TextStyle(fontFamily = Overpass, fontSize = 18.sp, lineHeight = 26.sp),
        bodyMedium = TextStyle(fontFamily = Overpass, fontSize = 16.sp, lineHeight = 23.sp),
        bodySmall = base.bodySmall.over(),
        labelLarge = TextStyle(fontFamily = Overpass, fontSize = 18.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold),
        labelMedium = base.labelMedium.over(), labelSmall = base.labelSmall.over(),
    )
    CompositionLocalProvider(LocalExtra provides if (dark) DarkExtra else LightExtra) {
        MaterialTheme(colorScheme = if (dark) Dark else Light, typography = type, content = content)
    }
}

private fun icon(path: String): ImageVector =
    ImageVector.Builder(defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
        .addPath(PathParser().parsePathString(path).toNodes(), fill = SolidColor(Color.Black))
        .build()

/** Material Symbols, as drawn in the design; only these few, so no icon library. */
object Icons {
    val copy = icon("M9 18q-.8 0-1.4-.6T7 16V4q0-.8.6-1.4T9 2h9q.8 0 1.4.6T20 4v12q0 .8-.6 1.4T18 18zm0-2h9V4H9zm-4 6q-.8 0-1.4-.6T3 20V6h2v14h11v2z")
    val error = icon("M12 17q.4 0 .7-.3t.3-.7-.3-.7-.7-.3-.7.3-.3.7.3.7.7.3zm-1-4h2V7h-2zm1 9a10 10 0 1 1 0-20 10 10 0 0 1 0 20z")
    val external = icon("M5 21q-.8 0-1.4-.6T3 19V5q0-.8.6-1.4T5 3h7v2H5v14h14v-7h2v7q0 .8-.6 1.4T19 21zm4.7-5.3-1.4-1.4L17.6 5H14V3h7v7h-2V6.4z")
    val tv = icon("M21 3H3q-.8 0-1.4.6T1 5v12q0 .8.6 1.4T3 19h5v2h8v-2h5q.8 0 1.4-.6T23 17V5q0-.8-.6-1.4T21 3zm0 14H3V5h18z")
    val check = icon("M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z")
}
