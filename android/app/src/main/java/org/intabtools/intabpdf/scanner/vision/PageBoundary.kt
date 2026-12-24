package org.intabtools.intabpdf.scanner.vision

import kotlin.math.hypot
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * A high gradient can come from a narrow line on a uniform surface. Look beyond
 * the line for a sustained change between paper and background. Test only the
 * final candidate, using the unenhanced working image already in memory.
 */
internal fun NormalizedQuad.hasPageBoundary(gray: ByteArray, width: Int, height: Int): Boolean {
    val corners = points()
    var supported = false
    val offset = min(width, height) * 0.05f
    for (i in corners.indices) {
        val a = corners[i]
        val b = corners[(i + 1) % 4]
        val x = a.x * width
        val y = a.y * height
        val endX = b.x * width
        val endY = b.y * height
        // A side pinned to the sensor boundary lacks a visible outside edge.
        // A single near-edge corner or a tight but visible margin is fine.
        if ((x <= 1f && endX <= 1f) || (x >= width - 2 && endX >= width - 2) ||
            (y <= 1f && endY <= 1f) || (y >= height - 2 && endY >= height - 2)
        ) return false

        if (supported) continue
        val dx = endX - x
        val dy = endY - y
        val length = hypot(dx, dy)
        if (length < 1f) return false
        val nx = -dy * offset / length
        val ny = dx * offset / length
        var lighter = 0
        var darker = 0
        // Skip corners. Require a majority of the eleven pairs in one direction.
        for (step in 2..12) {
            val cx = x + dx * step / 14f
            val cy = y + dy * step / 14f
            // Close-ups can have less background than the normal sample offset.
            // Use the last visible pixel instead of treating missing evidence as a pass.
            val ix = (cx + nx).roundToInt().coerceIn(0, width - 1)
            val iy = (cy + ny).roundToInt().coerceIn(0, height - 1)
            val ox = (cx - nx).roundToInt().coerceIn(0, width - 1)
            val oy = (cy - ny).roundToInt().coerceIn(0, height - 1)
            val delta = (gray[iy * width + ix].toInt() and 255) - (gray[oy * width + ox].toInt() and 255)
            if (delta >= 6) lighter++
            if (delta <= -6) darker++
        }
        supported = lighter >= 6 || darker >= 6
    }
    return supported
}
