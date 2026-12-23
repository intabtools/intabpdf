package org.intabtools.intabpdf.scanner.vision

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.intabtools.intabpdf.scanner.imaging.OpenCvRuntime
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.opencv.core.Core
import org.opencv.core.CvType
import org.opencv.core.Mat
import org.opencv.core.Point
import org.opencv.core.Scalar
import org.opencv.imgproc.Imgproc

@RunWith(AndroidJUnit4::class)
class OverlappingPagesTest {
    private fun withSheets(seam: Boolean, check: (Mat) -> Unit) {
        assertTrue(OpenCvRuntime.ensureInitialized())
        val scene = Mat(800, 600, CvType.CV_8UC4, Scalar(45.0, 45.0, 45.0, 255.0))
        try {
            val paper = Scalar(192.0, 185.0, 151.0, 255.0)
            Imgproc.rectangle(scene, Point(215.0, 100.0), Point(515.0, 550.0), paper, -1)
            Imgproc.rectangle(scene, Point(120.0, 175.0), Point(420.0, 625.0), paper, -1)
            if (seam) {
                Imgproc.line(scene, Point(421.0, 175.0), Point(421.0, 550.0),
                    Scalar(150.0, 145.0, 114.0, 255.0), 1)
            }
            check(scene)
        } finally {
            scene.release()
        }
    }

    @Test fun frontSheetWithVisibleSeamWinsOverCombinedHull() = withSheets(true) {
        val detector = OpenCvDocumentDetector()
        val front = NormalizedQuad(
            NormalizedPoint(0.2f, 175f / 800), NormalizedPoint(0.7f, 175f / 800),
            NormalizedPoint(0.7f, 625f / 800), NormalizedPoint(0.2f, 625f / 800),
        )
        for (angle in listOf(0, 90, 180, 270)) {
            val expected = requireNotNull(CoordinateTransform.rotateNormalizedQuad(front, angle))
            val result = detector.detect(it, DetectionMode.STILL_CAPTURE)
            assertTrue("$angle degrees: $result", result.hasPageBoundary &&
                requireNotNull(result.normalizedQuad).maxCornerDistance(expected) < 0.025f)
            Core.rotate(it, it, Core.ROTATE_90_CLOCKWISE)
        }
    }

    @Test fun indistinguishableSheetsKeepFullFrame() = withSheets(false) {
        val result = OpenCvDocumentDetector().detect(it, DetectionMode.STILL_CAPTURE)
        assertFalse("$result", result.hasPageBoundary)
    }

    @Test fun ambiguousAndEstimatedOutlinesCannotStartCountdown() {
        for (seam in listOf(false, true)) withSheets(seam) {
            val result = OpenCvDocumentDetector().detect(it, DetectionMode.LIVE_PREVIEW)
            assertFalse("$result", result.hasPageBoundary)
            val stabilizer = QuadStabilizer()
            for (time in 0L..2000L step 100L) {
                val state = stabilizer.update(result.normalizedQuad, result.confidence,
                    FrameQualityMetrics(140f, 80f, 0f), result.hasPageBoundary, time)
                assertTrue(state.autoCaptureProgress == 0f && !state.shouldTriggerAutoCapture)
            }
        }
    }
}
