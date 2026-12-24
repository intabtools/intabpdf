package org.intabtools.intabpdf.scanner.vision

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import kotlinx.coroutines.runBlocking
import org.intabtools.intabpdf.scanner.data.StillCaptureStore
import org.intabtools.intabpdf.scanner.imaging.OpenCvRuntime
import org.intabtools.intabpdf.scanner.ui.camera.CameraPreviewController
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.opencv.core.*
import org.opencv.imgcodecs.Imgcodecs
import org.opencv.imgproc.Imgproc

@RunWith(AndroidJUnit4::class)
class CaptureConfidenceTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()

    @Test fun steadyFrameCannotStartCountdown() = replay("frame6", expectLock = true)
    @Test fun steadyPartialPageCannotStartCountdown() = replay("partial0", expectLock = true)
    @Test fun weakTextureKeepsOriginal() = replay("texture2", expectLock = false)

    @Test fun outlineAloneCannotTriggerAuto() = checkScene(outline = true, expectPage = false)
    @Test fun cutOffSideCannotTriggerAuto() = checkScene(left = -90.0, expectPage = false)
    @Test fun closeUpKeepsVisibleEdges() = checkScene(left = 5.0, expectPage = true)

    private fun replay(name: String, expectLock: Boolean) =
        checkScene(asset = name, expectLock = expectLock, expectPage = false)

    private fun checkScene(
        left: Double = 86.0,
        outline: Boolean = false,
        asset: String? = null,
        expectLock: Boolean = false,
        expectPage: Boolean,
    ): Unit = runBlocking {
        assertTrue(OpenCvRuntime.ensureInitialized())
        val scene = Mat(480, 640, CvType.CV_8UC4, Scalar(74.0, 74.0, 74.0, 255.0))
        val controller = CameraPreviewController(context, initialAutoCaptureEnabled = true)
        val store = StillCaptureStore(context, OpenCvDocumentDetector())
        val raw = store.newTempRawCaptureFile()
        val bgr = Mat()
        try {
            if (asset != null) {
                val assets = InstrumentationRegistry.getInstrumentation().context.assets
                assets.open("confidence/$asset.jpg").use { input -> raw.outputStream().use { input.copyTo(it) } }
                val image = Imgcodecs.imread(raw.absolutePath)
                try {
                    Imgproc.cvtColor(image, scene, Imgproc.COLOR_BGR2RGBA)
                } finally {
                    image.release()
                }
            } else {
                Imgproc.rectangle(scene, Point(left, 60.0), Point(557.0, 423.0),
                    Scalar(235.0, 235.0, 235.0, 255.0), if (outline) 9 else -1)
                if (!outline) {
                    for (y in 110..360 step 25) {
                        Imgproc.line(scene, Point(95.0, y.toDouble()), Point(480.0, y.toDouble()),
                            Scalar(44.0, 44.0, 44.0, 255.0), 3)
                    }
                }
                Imgproc.cvtColor(scene, bgr, Imgproc.COLOR_RGBA2BGR)
                assertTrue(Imgcodecs.imwrite(raw.absolutePath, bgr))
            }
            val states = listOf(100L, 200L, 300L, 750L, 1300L, 1800L).map {
                controller.analyzeAndStabilizeMat(scene, rotationDegrees = 0, nowMs = it)
            }
            val original = raw.readBytes()
            val page = store.saveFullResolutionCapture(raw, states.last().overlayQuad, autoCaptured = false)
            try {
                assertArrayEquals(original, File(page.sourceFilePath).readBytes())
                assertEquals("automatic capture", expectPage, states.any { it.shouldTriggerAutoCapture })
                assertEquals("saved crop", expectPage, page.detectedQuad != null)
                assertEquals(!expectPage, page.detectionRecovered)
                if (expectPage || expectLock) assertTrue(states.drop(2).all { it.overlayQuad != null })
                if (!expectPage) {
                    assertTrue(states.all { it.autoCaptureProgress == 0f })
                    assertEquals(NormalizedQuad.fullFrame(), page.effectiveQuad)
                }
            } finally {
                store.deletePage(page.pageId)
            }
        } finally {
            raw.delete()
            bgr.release()
            scene.release()
            controller.shutdown()
        }
    }
}
