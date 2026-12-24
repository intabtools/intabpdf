package org.intabtools.intabpdf.scanner.vision

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PageBoundaryTest {
    private val background = ByteArray(200 * 200) { 75 }
    private val page = NormalizedQuad.defaultInset(0.1f)

    @Test fun eitherPolarityCanSupportAPageButANarrowOutlineCannot() {
        for (tone in listOf(24, 238)) {
            val image = background.copyOf()
            for (y in 20..180) for (x in 20..180) {
                if (x !in 24..176 || y !in 24..176) image[y * 200 + x] = tone.toByte()
            }
            assertFalse(page.hasPageBoundary(image, 200, 200))
            for (y in 24..176) for (x in 24..176) image[y * 200 + x] = tone.toByte()
            assertTrue(page.hasPageBoundary(image, 200, 200))
        }
    }

    @Test fun oneTouchingCornerIsDifferentFromACroppedSideInAnyOrientation() {
        val image = background.copyOf()
        for (y in 20..180) for (x in 20..180) image[y * 200 + x] = 120
        val corner = page.copy(topLeft = NormalizedPoint(0f, 0.1f))
        assertTrue(corner.hasPageBoundary(image, 200, 200))
        val clipped = corner.copy(bottomLeft = NormalizedPoint(0f, 0.9f))
        for (angle in listOf(0, 90, 180, 270)) {
            val rotated = requireNotNull(CoordinateTransform.rotateNormalizedQuad(clipped, angle))
            assertFalse(rotated.hasPageBoundary(image, 200, 200))
        }
    }

    @Test fun narrowMarginsStillDistinguishPaperFromAnEmptyBorder() {
        val close = NormalizedQuad.defaultInset(0.03f)
        val image = background.copyOf()
        for (y in 6..194) for (x in 6..194) {
            if (x !in 8..192 || y !in 8..192) image[y * 200 + x] = 220.toByte()
        }
        assertFalse(close.hasPageBoundary(image, 200, 200))
        for (y in 8..192) for (x in 8..192) image[y * 200 + x] = 220.toByte()
        assertTrue(close.hasPageBoundary(image, 200, 200))
    }
}
