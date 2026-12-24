package org.intabtools.intabpdf.scanner.vision

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

class QuadStabilizerBoundaryTest {

    private val docQuad = NormalizedQuad(
        topLeft = NormalizedPoint(0.15f, 0.15f),
        topRight = NormalizedPoint(0.85f, 0.15f),
        bottomRight = NormalizedPoint(0.85f, 0.85f),
        bottomLeft = NormalizedPoint(0.15f, 0.85f),
    )

    private val goodQuality = FrameQualityMetrics(
        meanLuminance = 120f,
        sharpnessVariance = 60f,
        motionDelta = 0.01f,
    )

    @Test
    fun `opposing corner motion needs confirmation even when no corner is stationary`() {
        val stabilizer = QuadStabilizer()
        repeat(11) { stabilizer.update(docQuad, 0.8f, goodQuality, true, it * 100L) }
        // A competing boundary shortens the right edge while stretching the left.
        val distorted = NormalizedQuad(
            NormalizedPoint(0.14f, 0.12f), NormalizedPoint(0.83f, 0.23f),
            NormalizedPoint(0.88f, 0.75f), NormalizedPoint(0.14f, 0.91f),
        )
        val rejected = stabilizer.update(distorted, 0.44f, goodQuality, true, 1100L)
        assertEquals(docQuad, rejected.overlayQuad)
        assertFalse(rejected.shouldTriggerAutoCapture)
        val restored = stabilizer.update(docQuad, 0.8f, goodQuality, true, 1200L)
        assertEquals(docQuad, restored.overlayQuad)
        assertFalse(restored.shouldTriggerAutoCapture)
        stabilizer.update(distorted, 0.8f, goodQuality, true, 1300L)
        val confirmed = stabilizer.update(distorted, 0.8f, goodQuality, true, 1400L)
        assertEquals(distorted, confirmed.overlayQuad)
        assertFalse(confirmed.shouldTriggerAutoCapture)
    }

    @Test
    fun `two missed frames and a deformed fit cannot extend a stale outline or rearm a duplicate`() {
        val stabilizer = QuadStabilizer()
        repeat(3) { stabilizer.update(docQuad, 0.8f, goodQuality, true, it * 100L) }
        stabilizer.notifyCaptureTriggered(300L, docQuad)
        repeat(2) { stabilizer.update(null, 0f, goodQuality, true, 400L + it * 100L) }
        val distorted = NormalizedQuad(
            NormalizedPoint(0.14f, 0.12f), NormalizedPoint(0.83f, 0.23f),
            NormalizedPoint(0.88f, 0.75f), NormalizedPoint(0.14f, 0.91f),
        )
        val lost = stabilizer.update(distorted, 0.44f, goodQuality, true, 600L)
        assertNull(lost.overlayQuad)
        assertFalse(lost.shouldTriggerAutoCapture)
        repeat(45) {
            val state = stabilizer.update(docQuad, 0.8f, goodQuality, true, 700L + it * 100L)
            assertEquals(it >= 2, state.isLocked)
            assertFalse(state.shouldTriggerAutoCapture)
        }
    }
}
