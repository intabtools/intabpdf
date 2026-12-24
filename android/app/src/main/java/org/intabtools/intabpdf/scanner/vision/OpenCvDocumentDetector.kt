package org.intabtools.intabpdf.scanner.vision

import android.os.SystemClock
import org.intabtools.intabpdf.scanner.imaging.OpenCvRuntime
import org.opencv.core.Core
import org.opencv.core.CvType
import org.opencv.core.Mat
import org.opencv.core.MatOfPoint
import org.opencv.core.MatOfPoint2f
import org.opencv.core.Point
import org.opencv.core.Scalar
import org.opencv.core.Size
import org.opencv.imgproc.CLAHE
import org.opencv.imgproc.Imgproc
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Clean-room Apache-2.0 OpenCV document quadrilateral detector.
 * Combines Otsu-guided luminance & Lab chroma edge maps, conditional low-light &
 * illumination-normalized candidate maps, foreground region segmentation,
 * dense contour orientation-clustered least-squares line fitting, convex-hull polygon
 * simplification, and directional edge-support + contrast scoring.
 */
class OpenCvDocumentDetector : DocumentDetector {

    private class Workspace {
        val bgr = Mat()
        val resized = Mat()
        val gray = Mat()
        val lab = Mat()
        val denoisedGray = Mat()
        val stretchedGray = Mat()
        val claheGray = Mat()
        val shadowNormGray = Mat()
        val illumSmall = Mat()
        val illumBlurSmall = Mat()
        val illumUpscaled = Mat()
        val grayFloat = Mat()
        val illumFloat = Mat()
        val ratioFloat = Mat()
        val gradMag = Mat()
        val gradBlur = Mat()
        val gx = Mat()
        val gy = Mat()
        val absX = Mat()
        val absY = Mat()

        val morphKernel7: Mat = Imgproc.getStructuringElement(Imgproc.MORPH_ELLIPSE, Size(7.0, 7.0))
        val closeKernel9: Mat = Imgproc.getStructuringElement(Imgproc.MORPH_ELLIPSE, Size(9.0, 9.0))
        val closeKernel5: Mat = Imgproc.getStructuringElement(Imgproc.MORPH_ELLIPSE, Size(5.0, 5.0))
        val smallClose3: Mat = Imgproc.getStructuringElement(Imgproc.MORPH_ELLIPSE, Size(3.0, 3.0))
        val dilateKernel3: Mat = Imgproc.getStructuringElement(Imgproc.MORPH_RECT, Size(3.0, 3.0))
        val clahe: CLAHE = Imgproc.createCLAHE(1.8, Size(8.0, 8.0))
        val hist = IntArray(256)

        var rawGrayBytes = ByteArray(0)
        var workGrayBytes = ByteArray(0)
        var workGradBytes = ByteArray(0)

        fun ensureByteBuffers(totalPixels: Int, reuseRawAsWork: Boolean) {
            if (rawGrayBytes.size != totalPixels) {
                rawGrayBytes = ByteArray(totalPixels)
            }
            if (reuseRawAsWork) {
                if (workGradBytes.size != totalPixels) {
                    workGradBytes = ByteArray(totalPixels)
                }
            } else {
                if (workGrayBytes.size != totalPixels) {
                    workGrayBytes = ByteArray(totalPixels)
                }
                if (workGradBytes.size != totalPixels) {
                    workGradBytes = ByteArray(totalPixels)
                }
            }
        }
    }

    private data class LightingStats(
        val p2: Int,
        val p10: Int,
        val p90: Int,
        val p98: Int,
        val mean: Float,
        val quadSpread: Float,
    ) {
        val span98: Int get() = p98 - p2
        val span90: Int get() = p90 - p10
    }

    private val workspace by lazy(LazyThreadSafetyMode.SYNCHRONIZED) { Workspace() }

    override fun detect(sourceRgbaMat: Mat, mode: DetectionMode): DetectionResult {
        val startMs = SystemClock.elapsedRealtime()
        if (!OpenCvRuntime.ensureInitialized() ||
            sourceRgbaMat.empty() ||
            sourceRgbaMat.cols() < 32 ||
            sourceRgbaMat.rows() < 32
        ) {
            return DetectionResult.empty(0L)
        }

        val maxWorkingDim = if (mode == DetectionMode.LIVE_PREVIEW) 360.0 else 960.0
        synchronized(workspace) {
            val bgr = workspace.bgr
            val resized = workspace.resized
            val gray = workspace.gray
            val lab = workspace.lab
            val gradMag = workspace.gradMag
            val labChannels = ArrayList<Mat>(3)

            try {
                when (sourceRgbaMat.channels()) {
                    4 -> Imgproc.cvtColor(sourceRgbaMat, bgr, Imgproc.COLOR_RGBA2BGR)
                    3 -> sourceRgbaMat.copyTo(bgr)
                    else -> Imgproc.cvtColor(sourceRgbaMat, bgr, Imgproc.COLOR_GRAY2BGR)
                }

                val maxDim = max(bgr.cols(), bgr.rows()).toDouble()
                val scale = if (maxDim > maxWorkingDim) maxWorkingDim / maxDim else 1.0
                if (scale < 1.0) {
                    Imgproc.resize(
                        bgr,
                        resized,
                        Size(
                            max(32, (bgr.cols() * scale).roundToInt()).toDouble(),
                            max(32, (bgr.rows() * scale).roundToInt()).toDouble(),
                        ),
                        0.0,
                        0.0,
                        Imgproc.INTER_AREA,
                    )
                } else {
                    bgr.copyTo(resized)
                }

                val width = resized.cols().toFloat()
                val height = resized.rows().toFloat()
                val frameArea = width * height

                Imgproc.cvtColor(resized, gray, Imgproc.COLOR_BGR2GRAY)
                Imgproc.cvtColor(resized, lab, Imgproc.COLOR_BGR2Lab)
                Core.split(lab, labChannels)

                val wInt = gray.cols()
                val hInt = gray.rows()
                val totalPixels = wInt * hInt
                workspace.ensureByteBuffers(totalPixels, reuseRawAsWork = false)
                val rawGrayBytes = workspace.rawGrayBytes
                gray.get(0, 0, rawGrayBytes)

                val stats = analyzeLightingStats(rawGrayBytes, wInt, hInt, step = if (mode == DetectionMode.LIVE_PREVIEW) 2 else 3)
                val isFlatEmpty = stats.span98 < 14
                // Activate full contrast-stretch + CLAHE only for genuinely dim captures so normal
                // indoor AE frames (or white paper on a dark desk) retain natural contrast & thresholds.
                val needsLowLightEnhance = !isFlatEmpty && (stats.p90 < 130 || (stats.mean < 85f && stats.p90 < 150))
                val needsShadowNorm = !isFlatEmpty && (stats.quadSpread >= 24f || needsLowLightEnhance)

                val workGray: Mat
                val workGrayBytes: ByteArray
                if (needsLowLightEnhance) {
                    prepareLowLightEnhancedGray(gray, stats, workspace)
                    workGray = workspace.claheGray
                    workGray.get(0, 0, workspace.workGrayBytes)
                    workGrayBytes = workspace.workGrayBytes
                } else {
                    workGray = gray
                    workGrayBytes = rawGrayBytes
                }

                val shadowNormGray: Mat? = if (needsShadowNorm) {
                    val illumSource = if (needsLowLightEnhance) workspace.denoisedGray else gray
                    prepareShadowNormalizedGray(illumSource, wInt, hInt, workspace)
                    workspace.shadowNormGray
                } else {
                    null
                }

                buildGradientMagnitudeMap(workGray, gradMag, workspace)
                val workGradBytes = workspace.workGradBytes
                gradMag.get(0, 0, workGradBytes)

                val candidateMaps = buildCandidateMaps(
                    workGray = workGray,
                    shadowNormGray = shadowNormGray,
                    labChannels = labChannels,
                    mode = mode,
                    isLowLight = needsLowLightEnhance,
                    workspace = workspace,
                )
                val best = evaluateCandidates(
                    candidateMaps = candidateMaps,
                    workGrayBytes = workGrayBytes,
                    workGradBytes = workGradBytes,
                    rawGrayBytes = rawGrayBytes,
                    useRawFloorGuard = needsLowLightEnhance,
                    imgW = wInt,
                    imgH = hInt,
                    width = width,
                    height = height,
                    frameArea = frameArea,
                )
                val ridgeRefined = best?.let {
                    refineQuadSidesToGradientRidge(
                        candidate = it,
                        grayBytes = workGrayBytes,
                        gradBytes = workGradBytes,
                        rawGrayBytes = rawGrayBytes,
                        useRawFloorGuard = needsLowLightEnhance,
                        w = wInt,
                        h = hInt,
                    )
                }
                val refined = ridgeRefined?.let {
                    refineLateralStaircaseBoundaries(
                        candidate = it,
                        grayBytes = workGrayBytes,
                        gradBytes = workGradBytes,
                        rawGrayBytes = rawGrayBytes,
                        useRawFloorGuard = needsLowLightEnhance,
                        w = wInt,
                        h = hInt,
                    )
                }

                candidateMaps.forEach { it.release() }
                labChannels.forEach { it.release() }

                if (refined == null) {
                    return DetectionResult.empty(SystemClock.elapsedRealtime() - startMs)
                }

                val outline = refined.outline
                val ambiguous = bridgesSheets(refined.quad, outline, rawGrayBytes, wInt, hInt)
                // A fourth corner inferred from the other three is only a manual suggestion.
                val recovered = if (ambiguous && mode == DetectionMode.STILL_CAPTURE) {
                    separatePage(outline, rawGrayBytes, wInt, hInt)
                } else null
                val quad = recovered ?: refined.quad
                val supported = (!ambiguous || recovered != null) && quad.hasPageBoundary(rawGrayBytes, wInt, hInt)
                val score = if (recovered == null) refined.score else {
                    scoreQuad(quad, workGrayBytes, workGradBytes, rawGrayBytes, needsLowLightEnhance, wInt, hInt)
                }
                return DetectionResult(
                    normalizedQuad = quad,
                    confidence = score.coerceIn(0f, 1f),
                    areaFraction = quad.areaFraction(),
                    touchesOuterMargin = quad.touchesOuterMargin(),
                    hasPageBoundary = supported && (mode == DetectionMode.LIVE_PREVIEW || score >= 0.30f),
                    inferenceTimeMs = SystemClock.elapsedRealtime() - startMs,
                )
            } catch (_: Throwable) {
                candidateMapsSafeRelease(labChannels)
                val elapsed = SystemClock.elapsedRealtime() - startMs
                return DetectionResult.empty(elapsed)
            }
        }
    }

    private fun candidateMapsSafeRelease(mats: List<Mat>) {
        for (m in mats) {
            runCatching { m.release() }
        }
    }

    private fun analyzeLightingStats(grayBytes: ByteArray, w: Int, h: Int, step: Int): LightingStats {
        val hist = workspace.hist
        hist.fill(0)
        var sampleCount = 0
        var sum = 0L
        val halfW = w / 2
        val halfH = h / 2
        val qSums = LongArray(4)
        val qCounts = IntArray(4)

        var y = 0
        while (y < h) {
            val rowOffset = y * w
            val yQuad = if (y < halfH) 0 else 2
            var x = 0
            while (x < w) {
                val v = grayBytes[rowOffset + x].toInt() and 0xFF
                hist[v]++
                sampleCount++
                sum += v
                val qIdx = yQuad + if (x < halfW) 0 else 1
                qSums[qIdx] += v
                qCounts[qIdx]++
                x += step
            }
            y += step
        }

        if (sampleCount == 0) {
            return LightingStats(0, 0, 255, 255, 128f, 0f)
        }

        val t2 = (sampleCount * 0.02).roundToInt().coerceAtLeast(1)
        val t10 = (sampleCount * 0.10).roundToInt().coerceAtLeast(1)
        val t90 = (sampleCount * 0.90).roundToInt().coerceAtLeast(1)
        val t98 = (sampleCount * 0.98).roundToInt().coerceAtLeast(1)
        var p2 = 0
        var p10 = 0
        var p90 = 255
        var p98 = 255
        var cum = 0
        var found2 = false
        var found10 = false
        var found90 = false

        for (v in 0..255) {
            cum += hist[v]
            if (!found2 && cum >= t2) {
                p2 = v
                found2 = true
            }
            if (!found10 && cum >= t10) {
                p10 = v
                found10 = true
            }
            if (!found90 && cum >= t90) {
                p90 = v
                found90 = true
            }
            if (cum >= t98) {
                p98 = v
                break
            }
        }

        var minQ = Float.MAX_VALUE
        var maxQ = 0f
        for (q in 0 until 4) {
            if (qCounts[q] > 0) {
                val qMean = qSums[q].toFloat() / qCounts[q].toFloat()
                if (qMean < minQ) minQ = qMean
                if (qMean > maxQ) maxQ = qMean
            }
        }
        val quadSpread = if (minQ <= maxQ) (maxQ - minQ) else 0f

        return LightingStats(
            p2 = p2,
            p10 = p10,
            p90 = p90,
            p98 = p98,
            mean = sum.toFloat() / sampleCount.toFloat(),
            quadSpread = quadSpread,
        )
    }

    private fun prepareLowLightEnhancedGray(gray: Mat, stats: LightingStats, ws: Workspace) {
        // Edge-preserving bilateral filter damps dim ISO grain without blunting page corners/edges
        Imgproc.bilateralFilter(gray, ws.denoisedGray, 5, 22.0, 12.0)

        val span = max(24.0, (stats.p98 - stats.p2).toDouble())
        val alpha = min(4.2, 236.0 / span)
        val beta = 8.0 - stats.p2 * alpha
        Core.convertScaleAbs(ws.denoisedGray, ws.stretchedGray, alpha, beta)
        ws.clahe.apply(ws.stretchedGray, ws.claheGray)
    }

    private fun prepareShadowNormalizedGray(sourceGray: Mat, w: Int, h: Int, ws: Workspace) {
        val smallW = max(16, (w / 8.0).roundToInt()).toDouble()
        val smallH = max(16, (h / 8.0).roundToInt()).toDouble()
        Imgproc.resize(sourceGray, ws.illumSmall, Size(smallW, smallH), 0.0, 0.0, Imgproc.INTER_AREA)
        Imgproc.GaussianBlur(ws.illumSmall, ws.illumBlurSmall, Size(11.0, 11.0), 0.0)
        Imgproc.resize(ws.illumBlurSmall, ws.illumUpscaled, Size(w.toDouble(), h.toDouble()), 0.0, 0.0, Imgproc.INTER_LINEAR)
        Core.max(ws.illumUpscaled, Scalar(12.0), ws.illumUpscaled)

        sourceGray.convertTo(ws.grayFloat, CvType.CV_32F)
        ws.illumUpscaled.convertTo(ws.illumFloat, CvType.CV_32F)
        Core.divide(ws.grayFloat, ws.illumFloat, ws.ratioFloat, 190.0)
        Core.convertScaleAbs(ws.ratioFloat, ws.shadowNormGray, 1.0, 0.0)
    }

    private fun buildGradientMagnitudeMap(gray: Mat, outGrad: Mat, ws: Workspace) {
        Imgproc.GaussianBlur(gray, ws.gradBlur, Size(5.0, 5.0), 0.0)
        Imgproc.Sobel(ws.gradBlur, ws.gx, CvType.CV_16S, 1, 0, 3)
        Imgproc.Sobel(ws.gradBlur, ws.gy, CvType.CV_16S, 0, 1, 3)
        Core.convertScaleAbs(ws.gx, ws.absX, 0.25)
        Core.convertScaleAbs(ws.gy, ws.absY, 0.25)
        Core.addWeighted(ws.absX, 0.5, ws.absY, 0.5, 0.0, outGrad)
    }

    private fun buildCandidateMaps(
        workGray: Mat,
        shadowNormGray: Mat?,
        labChannels: List<Mat>,
        mode: DetectionMode,
        isLowLight: Boolean,
        workspace: Workspace,
    ): List<Mat> {
        val morphKernel = workspace.morphKernel7
        val closeKernel = workspace.closeKernel9
        val dilateKernel = workspace.dilateKernel3
        val maps = mutableListOf<Mat>()

        // 1. Text-suppressed Otsu-guided Canny edge map (luminance + chroma)
        val closedGray = Mat()
        val blurredGray = Mat()
        val otsuDummy = Mat()
        val grayEdges = Mat()
        val combinedEdges = Mat.zeros(workGray.size(), CvType.CV_8U)
        val chromaLower = if (isLowLight) 20.0 else 36.0
        val chromaUpper = if (isLowLight) 62.0 else 108.0
        try {
            Imgproc.morphologyEx(workGray, closedGray, Imgproc.MORPH_CLOSE, morphKernel)
            Imgproc.GaussianBlur(closedGray, blurredGray, Size(5.0, 5.0), 0.0)
            val otsu = Imgproc.threshold(blurredGray, otsuDummy, 0.0, 255.0, Imgproc.THRESH_BINARY or Imgproc.THRESH_OTSU)
            val lower = (otsu * 0.40).coerceIn(18.0, 85.0)
            val upper = (otsu * 0.95).coerceIn(lower + 32.0, 210.0)
            Imgproc.Canny(blurredGray, grayEdges, lower, upper)
            Core.bitwise_or(combinedEdges, grayEdges, combinedEdges)

            for (chromaIdx in 1..2) {
                val chromaClosed = Mat()
                val chromaBlur = Mat()
                val chromaEdges = Mat()
                try {
                    Imgproc.morphologyEx(labChannels[chromaIdx], chromaClosed, Imgproc.MORPH_CLOSE, morphKernel)
                    Imgproc.GaussianBlur(chromaClosed, chromaBlur, Size(5.0, 5.0), 0.0)
                    Imgproc.Canny(chromaBlur, chromaEdges, chromaLower, chromaUpper)
                    Core.bitwise_or(combinedEdges, chromaEdges, combinedEdges)
                } finally {
                    chromaClosed.release()
                    chromaBlur.release()
                    chromaEdges.release()
                }
            }

            val dilated = Mat()
            val bridged = Mat()
            try {
                Imgproc.dilate(combinedEdges, dilated, dilateKernel)
                Imgproc.morphologyEx(dilated, bridged, Imgproc.MORPH_CLOSE, morphKernel)
                maps += bridged
            } finally {
                dilated.release()
            }
        } finally {
            closedGray.release()
            blurredGray.release()
            otsuDummy.release()
            grayEdges.release()
            combinedEdges.release()
        }

        // 2. Otsu foreground paper-region mask (use tighter closing in LIVE_PREVIEW so narrow
        // gaps between a page's right edge and stacked lower pages/cover are not bridged over)
        val regionBlur = Mat()
        val regionBin = Mat()
        val regionClosed = Mat()
        val regionOpened = Mat()
        val regionCloseKernel = if (mode == DetectionMode.LIVE_PREVIEW) workspace.closeKernel5 else closeKernel
        try {
            Imgproc.GaussianBlur(workGray, regionBlur, Size(7.0, 7.0), 0.0)
            Imgproc.threshold(regionBlur, regionBin, 0.0, 255.0, Imgproc.THRESH_BINARY or Imgproc.THRESH_OTSU)
            Imgproc.morphologyEx(regionBin, regionClosed, Imgproc.MORPH_CLOSE, regionCloseKernel)
            Imgproc.morphologyEx(regionClosed, regionOpened, Imgproc.MORPH_OPEN, morphKernel)
            maps += regionOpened
        } finally {
            regionBlur.release()
            regionBin.release()
            regionClosed.release()
        }

        // 3. Soft luminance Canny + edge-preserving local adaptive mask (splits open notebook spreads along dark binding gutter)
        if (mode == DetectionMode.STILL_CAPTURE) {
            val thresh = Mat()
            val morph = Mat()
            val blur = Mat()
            try {
                Imgproc.GaussianBlur(workGray, blur, Size(7.0, 7.0), 0.0)
                Imgproc.adaptiveThreshold(
                    blur,
                    thresh,
                    255.0,
                    Imgproc.ADAPTIVE_THRESH_GAUSSIAN_C,
                    Imgproc.THRESH_BINARY,
                    25,
                    4.0,
                )
                Imgproc.morphologyEx(thresh, morph, Imgproc.MORPH_OPEN, closeKernel)
                maps += morph
            } finally {
                thresh.release()
                blur.release()
            }

            val adaptGutter = Mat()
            val adaptBlur = Mat()
            val adaptClosed = Mat()
            try {
                Imgproc.GaussianBlur(workGray, adaptBlur, Size(9.0, 9.0), 0.0)
                Imgproc.adaptiveThreshold(
                    adaptBlur,
                    adaptGutter,
                    255.0,
                    Imgproc.ADAPTIVE_THRESH_GAUSSIAN_C,
                    Imgproc.THRESH_BINARY,
                    35,
                    5.0,
                )
                Imgproc.morphologyEx(adaptGutter, adaptClosed, Imgproc.MORPH_CLOSE, workspace.closeKernel5)
                val adaptOpened = Mat()
                Imgproc.morphologyEx(adaptClosed, adaptOpened, Imgproc.MORPH_OPEN, closeKernel)
                maps += adaptOpened
            } finally {
                adaptGutter.release()
                adaptBlur.release()
                adaptClosed.release()
            }
        } else {
            val softBlur = Mat()
            val softCanny = Mat()
            val softDilated = Mat()
            val softClosed = Mat()
            val softLower = if (isLowLight) 20.0 else 28.0
            val softUpper = if (isLowLight) 62.0 else 88.0
            try {
                Imgproc.GaussianBlur(workGray, softBlur, Size(7.0, 7.0), 0.0)
                Imgproc.Canny(softBlur, softCanny, softLower, softUpper)
                Imgproc.dilate(softCanny, softDilated, dilateKernel)
                Imgproc.morphologyEx(softDilated, softClosed, Imgproc.MORPH_CLOSE, morphKernel)
                maps += softClosed
            } finally {
                softBlur.release()
                softCanny.release()
                softDilated.release()
            }

            val adaptBlur = Mat()
            val adaptThresh = Mat()
            val adaptClosed = Mat()
            val adaptOpened = Mat()
            try {
                Imgproc.GaussianBlur(workGray, adaptBlur, Size(7.0, 7.0), 0.0)
                Imgproc.adaptiveThreshold(
                    adaptBlur,
                    adaptThresh,
                    255.0,
                    Imgproc.ADAPTIVE_THRESH_GAUSSIAN_C,
                    Imgproc.THRESH_BINARY,
                    21,
                    5.0,
                )
                Imgproc.morphologyEx(adaptThresh, adaptClosed, Imgproc.MORPH_CLOSE, workspace.smallClose3)
                Imgproc.morphologyEx(adaptClosed, adaptOpened, Imgproc.MORPH_OPEN, workspace.closeKernel5)
                maps += adaptOpened
            } finally {
                adaptBlur.release()
                adaptThresh.release()
                adaptClosed.release()
            }
        }

        // 4. Conditional illumination-normalized maps for shadows & uneven lighting
        if (shadowNormGray != null) {
            val sBlur = Mat()
            val sBin = Mat()
            val sClosed = Mat()
            val sOpened = Mat()
            val sCanny = Mat()
            val sCannyDilated = Mat()
            val sCannyClosed = Mat()
            try {
                Imgproc.GaussianBlur(shadowNormGray, sBlur, Size(7.0, 7.0), 0.0)
                Imgproc.threshold(sBlur, sBin, 0.0, 255.0, Imgproc.THRESH_BINARY or Imgproc.THRESH_OTSU)
                Imgproc.morphologyEx(sBin, sClosed, Imgproc.MORPH_CLOSE, regionCloseKernel)
                Imgproc.morphologyEx(sClosed, sOpened, Imgproc.MORPH_OPEN, morphKernel)
                maps += sOpened

                Imgproc.Canny(sBlur, sCanny, 22.0, 68.0)
                Imgproc.dilate(sCanny, sCannyDilated, dilateKernel)
                Imgproc.morphologyEx(sCannyDilated, sCannyClosed, Imgproc.MORPH_CLOSE, morphKernel)
                maps += sCannyClosed
            } finally {
                sBlur.release()
                sBin.release()
                sClosed.release()
                sCanny.release()
                sCannyDilated.release()
            }
        }

        return maps
    }

    private data class ScoredCandidate(
        val quad: NormalizedQuad,
        val score: Float,
        val outline: Array<Point>,
    )

    private fun outwardSearch(minDim: Int) = max(3, (minDim * 0.014).roundToInt())
    private fun inwardSearch(minDim: Int) = max(8, (minDim * 0.048).roundToInt())

    // The finest hull approximation still contains corners discarded by the four-line fit.
    // A protruding corner beyond the ridge search plus a missing edge indicates a bridge.
    private fun bridgesSheets(
        quad: NormalizedQuad, outline: Array<Point>, gray: ByteArray, w: Int, h: Int,
    ): Boolean {
        if (outline.size <= 4) return false
        val corners = quad.points().map { Point(it.x * w.toDouble(), it.y * h.toDouble()) }
        val tolerance = inwardSearch(min(w, h))
        for (i in corners.indices) {
            val a = corners[i]
            val b = corners[(i + 1) % 4]
            val dx = b.x - a.x
            val dy = b.y - a.y
            val length = hypot(dx, dy)
            val limit = tolerance * length
            for (j in outline.indices) {
                val p = outline[j]
                if (dy * (p.x - a.x) - dx * (p.y - a.y) <= limit) continue
                // A bowed spine can also protrude. Require a straight alternative side
                // from the discarded corner to the far end of the suspected bridge.
                val nearStart = hypot(p.x - a.x, p.y - a.y) < hypot(p.x - b.x, p.y - b.y)
                val far = if (nearStart) b else a
                val neighbor = outline[(j + (if (nearStart) 1 else outline.size - 1)) % outline.size]
                if (hypot(neighbor.x - far.x, neighbor.y - far.y) <= tolerance &&
                    !edgeVisible(a, b, gray, w, h)
                ) return true
            }
        }
        return false
    }

    private fun separatePage(outline: Array<Point>, gray: ByteArray, w: Int, h: Int): NormalizedQuad? {
        var page: NormalizedQuad? = null
        for (i in outline.indices) {
            val a = outline[(i + outline.size - 1) % outline.size]
            val b = outline[i]
            val c = outline[(i + 1) % outline.size]
            // For a roughly front-facing page, opposite edges are nearly parallel.
            // Treat this intersection as a hypothesis until the seam corroborates it.
            val d = Point(a.x + c.x - b.x, a.y + c.y - b.y)
            if (d.x !in 0.0..(w - 1.0) || d.y !in 0.0..(h - 1.0)) continue
            val quad = NormalizedQuad.orderClockwise(listOf(a, b, c, d).map {
                NormalizedPoint((it.x / w).toFloat(), (it.y / h).toFloat())
            }) ?: continue
            // Two exposed sides and a seam across the overlap must agree on a single sheet.
            if (!quad.isValidConvex() || !edgeVisible(a, b, gray, w, h) || !edgeVisible(b, c, gray, w, h)) continue
            if (!edgeVisible(c, d, gray, w, h, seam = true) &&
                !edgeVisible(d, a, gray, w, h, seam = true)
            ) continue
            if (page != null) return null
            page = quad
        }
        return page
    }

    private fun edgeVisible(
        a: Point, b: Point, gray: ByteArray, w: Int, h: Int, seam: Boolean = false,
    ): Boolean {
        val dx = b.x - a.x
        val dy = b.y - a.y
        val length = hypot(dx, dy)
        val radius = outwardSearch(min(w, h))
        var lighter = 0
        var darker = 0
        // Like hasPageBoundary, require a consistent step across an exterior edge.
        // Only the internal seam may be a narrow shadow between similar papers.
        for (step in 2..12) {
            val x = a.x + dx * step / 14
            val y = a.y + dy * step / 14
            fun sample(offset: Int): Int {
                val sx = (x - dy * offset / length).roundToInt().coerceIn(0, w - 1)
                val sy = (y + dx * offset / length).roundToInt().coerceIn(0, h - 1)
                return gray[sy * w + sx].toInt() and 255
            }
            val outside = sample(-radius)
            val inside = sample(radius)
            if (seam) {
                val shoulder = min(outside, inside)
                if ((1 - radius until radius).any { shoulder - sample(it) >= 6 }) darker++
            } else {
                if (inside - outside >= 6) lighter++
                if (outside - inside >= 6) darker++
            }
        }
        return lighter >= 6 || darker >= 6
    }

    private fun evaluateCandidates(
        candidateMaps: List<Mat>,
        workGrayBytes: ByteArray,
        workGradBytes: ByteArray,
        rawGrayBytes: ByteArray,
        useRawFloorGuard: Boolean,
        imgW: Int,
        imgH: Int,
        width: Float,
        height: Float,
        frameArea: Float,
    ): ScoredCandidate? {
        var best: ScoredCandidate? = null

        for (edgeMap in candidateMaps) {
            val contours = ArrayList<MatOfPoint>()
            val hierarchy = Mat()
            try {
                // Use RETR_LIST so inner single-page contours inside an open notebook cover or
                // two-page spread are evaluated alongside outer contours.
                Imgproc.findContours(edgeMap, contours, hierarchy, Imgproc.RETR_LIST, Imgproc.CHAIN_APPROX_SIMPLE)
                val largest = contours
                    .filter {
                        val area = Imgproc.contourArea(it)
                        area >= frameArea * 0.05 && area <= frameArea * 0.94
                    }
                    .sortedByDescending { Imgproc.contourArea(it) }
                    .take(12)

                for (contour in largest) {
                    val contourArea = Imgproc.contourArea(contour)
                    val hullIndices = org.opencv.core.MatOfInt()
                    try {
                        Imgproc.convexHull(contour, hullIndices)
                        val pts = contour.toArray()
                        val hullPts = hullIndices.toArray().map { pts[it] }
                        val hull2f = MatOfPoint2f(*hullPts.toTypedArray())
                        try {
                            val peri = Imgproc.arcLength(hull2f, true)
                            if (peri <= 12.0) continue

                            lateinit var outline: Array<Point>
                            val candidateQuads = mutableListOf<NormalizedQuad>()

                            // Dense orientation-clustered least-squares 4-line fit on smoothed hull/contour
                            fitLinearSideQuad(pts, hull2f, peri, width, height)?.let { candidateQuads += it }

                            // Polygon approximation candidates + curved-edge N-gon reduction to 4 corners
                            for ((index, factor) in listOf(0.015, 0.025, 0.04, 0.06).withIndex()) {
                                val approx = MatOfPoint2f()
                                Imgproc.approxPolyDP(hull2f, approx, factor * peri, true)
                                val approxPts = approx.toArray()
                                approx.release()
                                if (index == 0) outline = approxPts
                                val quadPts = when {
                                    approxPts.size == 4 -> approxPts.toList()
                                    approxPts.size in 5..10 -> reduceConvexPolygonToQuad(approxPts)
                                    else -> null
                                }
                                if (quadPts != null) {
                                    val normalized = quadPts.map { p ->
                                        NormalizedPoint((p.x / width).toFloat(), (p.y / height).toFloat())
                                    }
                                    NormalizedQuad.orderClockwise(normalized)?.let { candidateQuads += it }
                                }
                            }

                            for (quad in candidateQuads) {
                                if (!quad.isValidConvex()) continue
                                // Reject wildly curved/irregular regions that cannot be represented
                                // accurately by a 4-corner quadrilateral
                                val quadPixelArea = quad.areaFraction() * frameArea
                                if (contourArea > 1.0 && quadPixelArea > 1f) {
                                    val areaFit = min(contourArea, quadPixelArea.toDouble()) /
                                        max(contourArea, quadPixelArea.toDouble())
                                    if (areaFit < 0.68) continue
                                }
                                val score = scoreQuad(quad, workGrayBytes, workGradBytes, rawGrayBytes, useRawFloorGuard, imgW, imgH)
                                if (best == null || score > best.score) {
                                    best = ScoredCandidate(quad, score, outline)
                                }
                            }
                        } finally {
                            hull2f.release()
                        }
                    } finally {
                        hullIndices.release()
                    }
                }
            } finally {
                contours.forEach { it.release() }
                hierarchy.release()
            }
        }

        return best
    }

    /**
     * Reconstructs a quadrilateral by clustering contour boundary segments into four dominant
     * edge orientations, fitting an orthogonal least-squares line through all supporting points
     * of each side, and intersecting adjacent lines.
     */
    private fun fitLinearSideQuad(
        contourPts: Array<Point>,
        hull2f: MatOfPoint2f,
        perimeter: Double,
        width: Float,
        height: Float,
    ): NormalizedQuad? {
        val denseApprox = MatOfPoint2f()
        val sourcePts: Array<Point>
        try {
            if (contourPts.size >= 16) {
                val c2f = MatOfPoint2f(*contourPts)
                Imgproc.approxPolyDP(c2f, denseApprox, 0.004 * perimeter, true)
                c2f.release()
                sourcePts = denseApprox.toArray()
            } else {
                Imgproc.approxPolyDP(hull2f, denseApprox, 0.005 * perimeter, true)
                sourcePts = denseApprox.toArray()
            }
        } finally {
            denseApprox.release()
        }

        val n = sourcePts.size
        if (n < 4) return null

        data class Segment(
            val p1: Point,
            val p2: Point,
            val len: Double,
            val angleModPi: Double,
            val midX: Double,
            val midY: Double,
        )

        val segs = ArrayList<Segment>(n)
        for (i in 0 until n) {
            val a = sourcePts[i]
            val b = sourcePts[(i + 1) % n]
            val len = hypot(b.x - a.x, b.y - a.y)
            if (len < 3.0) continue
            var ang = atan2(b.y - a.y, b.x - a.x)
            if (ang < 0) ang += Math.PI
            if (ang >= Math.PI) ang -= Math.PI
            segs += Segment(a, b, len, ang, (a.x + b.x) * 0.5, (a.y + b.y) * 0.5)
        }
        if (segs.size < 4) return null

        // Group segments into clusters sharing similar orientation (mod Pi) and spatial proximity
        class SideCluster(
            var refAngle: Double,
            var totalLen: Double,
            var sumMidX: Double,
            var sumMidY: Double,
            val points: MutableList<Point>,
        )

        val clusters = mutableListOf<SideCluster>()
        val angleTol = Math.toRadians(20.0)
        val diag = hypot(width.toDouble(), height.toDouble())
        val maxNormalSep = diag * 0.12

        for (seg in segs.sortedByDescending { it.len }) {
            var matched: SideCluster? = null
            for (c in clusters) {
                val diff = angleDiffModPi(seg.angleModPi, c.refAngle)
                if (diff <= angleTol) {
                    val cMidX = c.sumMidX / c.totalLen
                    val cMidY = c.sumMidY / c.totalLen
                    // Perpendicular distance from segment midpoint to cluster center along cluster normal
                    val nx = -sin(c.refAngle)
                    val ny = cos(c.refAngle)
                    val perpDist = abs((seg.midX - cMidX) * nx + (seg.midY - cMidY) * ny)
                    if (perpDist <= maxNormalSep) {
                        matched = c
                        break
                    }
                }
            }
            if (matched != null) {
                matched.totalLen += seg.len
                matched.sumMidX += seg.midX * seg.len
                matched.sumMidY += seg.midY * seg.len
                matched.points += seg.p1
                matched.points += seg.p2
            } else {
                clusters += SideCluster(
                    refAngle = seg.angleModPi,
                    totalLen = seg.len,
                    sumMidX = seg.midX * seg.len,
                    sumMidY = seg.midY * seg.len,
                    points = mutableListOf(seg.p1, seg.p2),
                )
            }
        }

        // Select top 4 clusters representing distinct document sides (no duplicate collinear side)
        val chosen = mutableListOf<SideCluster>()
        for (c in clusters.sortedByDescending { it.totalLen }) {
            val cMidX = c.sumMidX / c.totalLen
            val cMidY = c.sumMidY / c.totalLen
            val duplicatesSide = chosen.any { existing ->
                val eMidX = existing.sumMidX / existing.totalLen
                val eMidY = existing.sumMidY / existing.totalLen
                val sameAngle = angleDiffModPi(c.refAngle, existing.refAngle) < Math.toRadians(22.0)
                val nx = -sin(existing.refAngle)
                val ny = cos(existing.refAngle)
                val perpDist = abs((cMidX - eMidX) * nx + (cMidY - eMidY) * ny)
                sameAngle && perpDist < diag * 0.08
            }
            if (!duplicatesSide) {
                chosen += c
                if (chosen.size == 4) break
            }
        }
        if (chosen.size != 4) return null

        // Order the 4 sides cyclically around the cluster centroid
        val cx = chosen.sumOf { it.sumMidX / it.totalLen } / 4.0
        val cy = chosen.sumOf { it.sumMidY / it.totalLen } / 4.0
        val orderedSides = chosen.sortedBy { c ->
            atan2((c.sumMidY / c.totalLen) - cy, (c.sumMidX / c.totalLen) - cx)
        }

        val lines = orderedSides.map { fitOrthogonalLine(it.points) ?: return null }
        val intersections = ArrayList<NormalizedPoint>(4)
        for (i in 0 until 4) {
            val l1 = lines[i]
            val l2 = lines[(i + 1) % 4]
            val inter = intersectLines(l1.first, l1.second, l2.first, l2.second) ?: return null
            val nx = (inter.x / width).toFloat()
            val ny = (inter.y / height).toFloat()
            if (!nx.isFinite() || !ny.isFinite() || nx < -0.08f || ny < -0.08f || nx > 1.08f || ny > 1.08f) {
                return null
            }
            intersections += NormalizedPoint(nx, ny).clamped()
        }
        return NormalizedQuad.orderClockwise(intersections)
    }

    /**
     * Simplifies a convex 5..10-vertex polygon (such as a page with slightly curved or uneven
     * notebook edges) to 4 corners by iteratively removing the vertex that contributes the
     * smallest marginal triangle area.
     */
    private fun reduceConvexPolygonToQuad(points: Array<Point>): List<Point>? {
        if (points.size < 4) return null
        val poly = points.toMutableList()
        while (poly.size > 4) {
            var removeIdx = -1
            var minArea = Double.MAX_VALUE
            val n = poly.size
            for (i in 0 until n) {
                val a = poly[(i - 1 + n) % n]
                val b = poly[i]
                val c = poly[(i + 1) % n]
                val twiceTriArea = abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x))
                if (twiceTriArea < minArea) {
                    minArea = twiceTriArea
                    removeIdx = i
                }
            }
            if (removeIdx < 0) return null
            poly.removeAt(removeIdx)
        }
        return poly
    }

    private fun fitOrthogonalLine(points: List<Point>): Pair<Point, Point>? {
        if (points.size < 2) return null
        var mx = 0.0
        var my = 0.0
        for (p in points) {
            mx += p.x
            my += p.y
        }
        mx /= points.size
        my /= points.size

        var sxx = 0.0
        var sxy = 0.0
        var syy = 0.0
        for (p in points) {
            val dx = p.x - mx
            val dy = p.y - my
            sxx += dx * dx
            sxy += dx * dy
            syy += dy * dy
        }
        val theta = 0.5 * atan2(2.0 * sxy, sxx - syy)
        val p1 = Point(mx, my)
        val p2 = Point(mx + cos(theta), my + sin(theta))
        return p1 to p2
    }

    /**
     * Refines each quad edge along its own normal within a tight local band to snap off
     * morphological dilation halos, stacked-page rims, or outer cover margins onto the primary
     * high-contrast page boundary without breaking tilted/trapezoidal geometry or centre binding.
     */
    private fun refineQuadSidesToGradientRidge(
        candidate: ScoredCandidate,
        grayBytes: ByteArray,
        gradBytes: ByteArray,
        rawGrayBytes: ByteArray,
        useRawFloorGuard: Boolean,
        w: Int,
        h: Int,
    ): ScoredCandidate {
        val pts = candidate.quad.points()
        val samplesPerSide = 15

        // Determine dominant foreground-vs-background contrast polarity across the quad
        var netContrast = 0.0
        for (i in 0 until 4) {
            val a = pts[i]
            val b = pts[(i + 1) % 4]
            val nx = -(b.y - a.y)
            val ny = (b.x - a.x)
            val len = hypot(nx.toDouble(), ny.toDouble()).coerceAtLeast(1e-5)
            val ux = nx / len
            val uy = ny / len
            for (step in 1..samplesPerSide) {
                val t = step / (samplesPerSide + 1).toDouble()
                val px = (a.x + (b.x - a.x) * t) * w
                val py = (a.y + (b.y - a.y) * t) * h
                val inX = (px + ux * 4.0).toInt().coerceIn(0, w - 1)
                val inY = (py + uy * 4.0).toInt().coerceIn(0, h - 1)
                val outX = (px - ux * 4.0).toInt().coerceIn(0, w - 1)
                val outY = (py - uy * 4.0).toInt().coerceIn(0, h - 1)
                netContrast += ((grayBytes[inY * w + inX].toInt() and 0xFF) - (grayBytes[outY * w + outX].toInt() and 0xFF))
            }
        }
        val polarity = if (netContrast >= 0.0) 1.0 else -1.0

        val minDim = min(w, h)
        val maxOutward = outwardSearch(minDim)
        val maxInward = inwardSearch(minDim)

        val refinedLines = ArrayList<Pair<Point, Point>>(4)
        var anyShifted = false

        for (i in 0 until 4) {
            val a = pts[i]
            val b = pts[(i + 1) % 4]
            val ax = a.x * w.toDouble()
            val ay = a.y * h.toDouble()
            val bx = b.x * w.toDouble()
            val by = b.y * h.toDouble()

            val nx = -(b.y - a.y)
            val ny = (b.x - a.x)
            val len = hypot(nx.toDouble(), ny.toDouble()).coerceAtLeast(1e-5)
            val ux = nx / len
            val uy = ny / len

            var bestShift = 0
            var bestShiftScore = Double.NEGATIVE_INFINITY
            var baseShiftScore = 0.0

            for (shift in -maxOutward..maxInward) {
                var edgeSum = 0.0
                var contrastSum = 0.0
                var strongSamples = 0

                for (step in 1..samplesPerSide) {
                    val t = step / (samplesPerSide + 1).toDouble()
                    val px = ax + (bx - ax) * t + ux * shift
                    val py = ay + (by - ay) * t + uy * shift

                    var peakGrad = 0
                    for (offset in -1..1) {
                        val sx = (px + ux * offset).toInt().coerceIn(0, w - 1)
                        val sy = (py + uy * offset).toInt().coerceIn(0, h - 1)
                        val g = gradBytes[sy * w + sx].toInt() and 0xFF
                        if (g > peakGrad) peakGrad = g
                    }
                    if (peakGrad >= 14) strongSamples++
                    edgeSum += (peakGrad / 68.0).coerceAtMost(1.0)

                    val inX = (px + ux * 4.0).toInt().coerceIn(0, w - 1)
                    val inY = (py + uy * 4.0).toInt().coerceIn(0, h - 1)
                    val outX = (px - ux * 4.0).toInt().coerceIn(0, w - 1)
                    val outY = (py - uy * 4.0).toInt().coerceIn(0, h - 1)
                    val signedDiff = ((grayBytes[inY * w + inX].toInt() and 0xFF) - (grayBytes[outY * w + outX].toInt() and 0xFF)) * polarity
                    contrastSum += (signedDiff / 255.0).coerceIn(-0.5, 1.0)
                }

                val meanEdge = edgeSum / samplesPerSide
                val meanContrast = contrastSum / samplesPerSide
                val supportFraction = strongSamples.toDouble() / samplesPerSide
                // Mild preference for tight inner page edge over outer cover/stack halo when tied
                val tightBias = if (shift > 0) 0.025 else 0.0
                val score = if (supportFraction >= 0.55 && meanContrast > 0.03) {
                    meanEdge * 0.62 + meanContrast * 0.38 + tightBias
                } else {
                    -1.0
                }
                if (shift == 0) {
                    baseShiftScore = score
                }
                if (score > bestShiftScore) {
                    bestShiftScore = score
                    bestShift = shift
                }
            }

            val acceptedShift = if (bestShift != 0 && bestShiftScore > baseShiftScore + 0.015) {
                anyShifted = true
                bestShift
            } else {
                0
            }
            refinedLines += Point(ax + ux * acceptedShift, ay + uy * acceptedShift) to
                Point(bx + ux * acceptedShift, by + uy * acceptedShift)
        }

        if (!anyShifted) return candidate

        val intersections = ArrayList<NormalizedPoint>(4)
        for (i in 0 until 4) {
            val l1 = refinedLines[(i + 3) % 4]
            val l2 = refinedLines[i]
            val inter = intersectLines(l1.first, l1.second, l2.first, l2.second) ?: return candidate
            val nx = (inter.x / w).toFloat()
            val ny = (inter.y / h).toFloat()
            if (!nx.isFinite() || !ny.isFinite() || nx < -0.02f || ny < -0.02f || nx > 1.02f || ny > 1.02f) {
                return candidate
            }
            intersections += NormalizedPoint(nx, ny).clamped()
        }
        val refinedQuad = NormalizedQuad.orderClockwise(intersections) ?: return candidate
        if (!refinedQuad.isValidConvex()) return candidate
        val refinedScore = scoreQuad(refinedQuad, grayBytes, gradBytes, rawGrayBytes, useRawFloorGuard, w, h)
        return if (refinedScore >= candidate.score) {
            candidate.copy(quad = refinedQuad, score = refinedScore)
        } else {
            candidate
        }
    }

    /**
     * Separates the topmost open-book target sheet from protruding staircase-like underlying
     * sheets along ONLY the lateral (left/right) boundaries. Top and bottom edges remain
     * untouched, and centre-binding edges remain anchored on the spine shadow.
     */
    private fun refineLateralStaircaseBoundaries(
        candidate: ScoredCandidate,
        grayBytes: ByteArray,
        gradBytes: ByteArray,
        rawGrayBytes: ByteArray,
        useRawFloorGuard: Boolean,
        w: Int,
        h: Int,
    ): ScoredCandidate {
        fun sampleGray(gx: Double, gy: Double): Double {
            val ix = gx.roundToInt().coerceIn(0, w - 1)
            val iy = gy.roundToInt().coerceIn(0, h - 1)
            return (grayBytes[iy * w + ix].toInt() and 0xFF).toDouble()
        }

        val pts = candidate.quad.points()
        val lines = ArrayList<Pair<Point, Point>>(4)
        var anyRefined = false
        val samplesPerSide = 19

        for (i in 0 until 4) {
            val a = pts[i]
            val b = pts[(i + 1) % 4]
            val ax = a.x * w.toDouble()
            val ay = a.y * h.toDouble()
            val bx = b.x * w.toDouble()
            val by = b.y * h.toDouble()
            val originalLine = Point(ax, ay) to Point(bx, by)

            // Leave Top (0) and Bottom (2) edges untouched
            if (i != 1 && i != 3) {
                lines += originalLine
                continue
            }

            // Only treat as lateral left/right edge when predominantly vertical-ish
            if (abs(by - ay) <= abs(bx - ax) * 1.15) {
                lines += originalLine
                continue
            }

            val oppA = pts[(i + 2) % 4]
            val oppB = pts[(i + 3) % 4]
            val midX = (ax + bx) * 0.5
            val midY = (ay + by) * 0.5
            val oppMidX = ((oppA.x + oppB.x) * 0.5) * w.toDouble()
            val oppMidY = ((oppA.y + oppB.y) * 0.5) * h.toDouble()
            val span = hypot(oppMidX - midX, oppMidY - midY)
            val maxScan = min((w * 0.12).roundToInt(), (span * 0.22).roundToInt())
            if (maxScan < 6) {
                lines += originalLine
                continue
            }

            val nx = -(b.y - a.y)
            val ny = (b.x - a.x)
            val len = hypot(nx.toDouble(), ny.toDouble()).coerceAtLeast(1e-5)
            val ux = nx / len
            val uy = ny / len

            // Reference brightness well inside the page vs immediately outside the initial quad
            var interiorSum = 0.0
            var outsideSum = 0.0
            for (k in 0 until samplesPerSide) {
                val t = 0.10 + 0.80 * (k.toDouble() / (samplesPerSide - 1))
                val baseX = ax + (bx - ax) * t
                val baseY = ay + (by - ay) * t
                interiorSum += sampleGray(baseX + ux * (maxScan - 1).coerceAtLeast(6), baseY + uy * (maxScan - 1).coerceAtLeast(6))
                outsideSum += sampleGray(baseX - ux * 5.0, baseY - uy * 5.0)
            }
            val interiorRef = interiorSum / samplesPerSide
            val outsideBg = outsideSum / samplesPerSide
            val minOuterPaper = max(interiorRef * 0.62, outsideBg + (interiorRef - outsideBg) * 0.45)
            if (interiorRef <= outsideBg + 10.0 || interiorRef < 90.0) {
                lines += originalLine
                continue
            }

            var bestStairS = -1
            for (s in 8..maxScan) {
                val outerMid = (3 + ((s - 8) / 2).coerceAtLeast(0)).coerceAtMost((s - 5).coerceAtLeast(3))
                val outerFar = (s - 5).coerceAtLeast(3)
                val outerSamples = intArrayOf(3, outerMid, outerFar)
                val innerStart = (s + 4).coerceAtMost(maxScan)
                val innerEnd = min(s + 9, maxScan)
                if (innerEnd < innerStart + 2) continue
                val innerSamples = intArrayOf(
                    innerStart,
                    (innerStart + 2).coerceAtMost(innerEnd),
                    innerEnd,
                )

                var outerBandSum = 0.0
                var shelfMidSum = 0.0
                var innerBandSum = 0.0
                var supportCount = 0
                var stepSum = 0.0
                var farStepSum = 0.0
                var creaseSum = 0.0

                for (k in 0 until samplesPerSide) {
                    val t = 0.10 + 0.80 * (k.toDouble() / (samplesPerSide - 1))
                    val baseX = ax + (bx - ax) * t
                    val baseY = ay + (by - ay) * t

                    for ((index, dOut) in outerSamples.withIndex()) {
                        val gray = sampleGray(baseX + ux * dOut, baseY + uy * dOut)
                        outerBandSum += gray
                        if (index == 1) shelfMidSum += gray
                    }
                    for (dIn in innerSamples) {
                        innerBandSum += sampleGray(baseX + ux * dIn, baseY + uy * dIn)
                    }

                    var bestLocalEdge = Double.NEGATIVE_INFINITY
                    var bestStep4 = 0.0
                    var bestFarStep = 0.0
                    var bestValley = 0.0
                    var bestInVsOut = 0.0

                    for (delta in -1..1) {
                        val sLoc = (s + delta).toDouble()
                        val vC = sampleGray(baseX + ux * sLoc, baseY + uy * sLoc)
                        val vO2 = sampleGray(baseX + ux * (sLoc - 2.5), baseY + uy * (sLoc - 2.5))
                        val vI2 = sampleGray(baseX + ux * (sLoc + 2.5), baseY + uy * (sLoc + 2.5))
                        val vO4 = sampleGray(baseX + ux * (sLoc - 4.5), baseY + uy * (sLoc - 4.5))
                        val vI4 = sampleGray(baseX + ux * (sLoc + 4.5), baseY + uy * (sLoc + 4.5))
                        val vO5 = sampleGray(baseX + ux * max(3.0, sLoc - 5.5), baseY + uy * max(3.0, sLoc - 5.5))
                        val vI5 = sampleGray(baseX + ux * min(maxScan.toDouble(), sLoc + 5.5), baseY + uy * min(maxScan.toDouble(), sLoc + 5.5))

                        val step2 = vI2 - vO2
                        val valley = min(vI2, vO2) - vC
                        val edgeSig = max(step2, valley * 1.4)
                        if (edgeSig > bestLocalEdge) {
                            bestLocalEdge = edgeSig
                            bestStep4 = vI4 - vO4
                            bestFarStep = vI5 - vO5
                            bestValley = valley
                            bestInVsOut = vI4 - vO4
                        }
                    }

                    stepSum += bestStep4
                    farStepSum += bestFarStep
                    creaseSum += bestValley
                    if (bestInVsOut >= -4.0 && bestLocalEdge >= 7.5) {
                        supportCount++
                    }
                }

                val outerBandMean = outerBandSum / (samplesPerSide * outerSamples.size)
                val innerBandMean = innerBandSum / (samplesPerSide * innerSamples.size)
                val supportFraction = supportCount.toDouble() / samplesPerSide
                val avgStep = stepSum / samplesPerSide
                val avgFarStep = farStepSum / samplesPerSide
                val avgCrease = creaseSum / samplesPerSide

                val outerIsPaper = outerBandMean >= minOuterPaper
                // Require both the outer clean shelf and the wider step across +/-5.5px to be strictly
                // dimmer than the inner target page so an internal printed border on a uniform page does not trigger.
                // A dark printed line can bias the sample nearest it. The middle
                // of a genuine underlying sheet must also be darker than the page.
                val shelfMidMean = shelfMidSum / samplesPerSide
                val stepsOntoBrighterTarget = innerBandMean >= max(outerBandMean, shelfMidMean) + 4.0 && avgFarStep >= 2.5
                val validRidge = supportFraction >= 0.72 && (avgStep >= 3.0 || (avgCrease >= 6.5 && avgStep >= 0.5))

                if (outerIsPaper && stepsOntoBrighterTarget && validRidge) {
                    bestStairS = s
                }
            }

            if (bestStairS > 0) {
                val ridgePoints = ArrayList<Point>(samplesPerSide)
                for (k in 0 until samplesPerSide) {
                    val t = 0.10 + 0.80 * (k.toDouble() / (samplesPerSide - 1))
                    val baseX = ax + (bx - ax) * t
                    val baseY = ay + (by - ay) * t

                    var bestOffset = bestStairS.toDouble()
                    var bestSig = Double.NEGATIVE_INFINITY
                    var bestValid = false
                    for (delta in -3..3) {
                        val sLoc = (bestStairS + delta).coerceIn(2, maxScan).toDouble()
                        val vC = sampleGray(baseX + ux * sLoc, baseY + uy * sLoc)
                        val vO2 = sampleGray(baseX + ux * (sLoc - 2.5), baseY + uy * (sLoc - 2.5))
                        val vI2 = sampleGray(baseX + ux * (sLoc + 2.5), baseY + uy * (sLoc + 2.5))
                        val vO4 = sampleGray(baseX + ux * (sLoc - 4.5), baseY + uy * (sLoc - 4.5))
                        val vI4 = sampleGray(baseX + ux * (sLoc + 4.5), baseY + uy * (sLoc + 4.5))
                        val edgeSig = max(vI2 - vO2, (min(vI2, vO2) - vC) * 1.4)
                        if (vI4 - vO4 >= -4.0 && edgeSig >= 6.0 && edgeSig > bestSig) {
                            bestSig = edgeSig
                            bestOffset = sLoc
                            bestValid = true
                        }
                    }
                    if (bestValid) {
                        ridgePoints += Point(baseX + ux * bestOffset, baseY + uy * bestOffset)
                    }
                }

                val fittedLine = if (ridgePoints.size >= 10) {
                    fitOrthogonalLine(ridgePoints)
                } else {
                    null
                } ?: (Point(ax + ux * bestStairS, ay + uy * bestStairS) to Point(bx + ux * bestStairS, by + uy * bestStairS))

                lines += fittedLine
                anyRefined = true
            } else {
                lines += originalLine
            }
        }

        if (!anyRefined) return candidate

        val intersections = ArrayList<NormalizedPoint>(4)
        for (i in 0 until 4) {
            val l1 = lines[(i + 3) % 4]
            val l2 = lines[i]
            val inter = intersectLines(l1.first, l1.second, l2.first, l2.second) ?: return candidate
            val nx = (inter.x / w).toFloat()
            val ny = (inter.y / h).toFloat()
            if (!nx.isFinite() || !ny.isFinite() || nx < -0.02f || ny < -0.02f || nx > 1.02f || ny > 1.02f) {
                return candidate
            }
            intersections += NormalizedPoint(nx, ny).clamped()
        }
        val refinedQuad = NormalizedQuad.orderClockwise(intersections) ?: return candidate
        if (!refinedQuad.isValidConvex()) return candidate

        val rescored = scoreQuad(refinedQuad, grayBytes, gradBytes, rawGrayBytes, useRawFloorGuard, w, h)
        // Preserve usable confidence even when adjacent underlying sheets reduce local contrast vs desk
        val effectiveScore = maxOf(rescored, candidate.score * 0.88f).coerceIn(0f, 1f)
        return candidate.copy(quad = refinedQuad, score = effectiveScore)
    }

    private fun scoreQuad(
        quad: NormalizedQuad,
        grayBytes: ByteArray,
        gradBytes: ByteArray,
        rawGrayBytes: ByteArray,
        useRawFloorGuard: Boolean,
        w: Int,
        h: Int,
    ): Float {
        val pts = quad.points()
        val area = quad.areaFraction()

        // Favor typical framed document sizes [0.14 .. 0.78] without rewarding full-frame backgrounds
        val areaScore = when {
            area < 0.06f -> 0.15f
            area < 0.14f -> 0.35f + ((area - 0.06f) / 0.08f) * 0.45f
            area <= 0.78f -> 0.85f + (1f - abs(area - 0.45f) / 0.35f).coerceIn(0f, 1f) * 0.15f
            area <= 0.90f -> 0.82f - ((area - 0.78f) / 0.12f) * 0.25f
            else -> 0.45f
        }

        var edgeSum = 0.0
        var minSideEdge = 1.0
        var contrastSum = 0.0
        var minSideContrast = 1.0
        var signedContrastNet = 0.0
        var absContrastTotal = 0.0
        var rawContrastSum = 0.0
        val samplesPerSide = 14

        for (i in 0 until 4) {
            val a = pts[i]
            val b = pts[(i + 1) % 4]
            val nx = -(b.y - a.y)
            val ny = (b.x - a.x)
            val len = hypot(nx.toDouble(), ny.toDouble()).coerceAtLeast(1e-5)
            val ux = nx / len
            val uy = ny / len

            var sideEdgeSum = 0.0
            var signedSideContrast = 0.0
            var rawSignedSideContrast = 0.0

            for (step in 1..samplesPerSide) {
                val t = step / (samplesPerSide + 1).toDouble()
                val px = (a.x + (b.x - a.x) * t) * w
                val py = (a.y + (b.y - a.y) * t) * h

                // Peak gradient within +-2 px normal to the fitted edge
                var peakGrad = 0
                for (offset in -2..2) {
                    val sx = (px + ux * offset).toInt().coerceIn(0, w - 1)
                    val sy = (py + uy * offset).toInt().coerceIn(0, h - 1)
                    val g = gradBytes[sy * w + sx].toInt() and 0xFF
                    if (g > peakGrad) peakGrad = g
                }
                sideEdgeSum += (peakGrad / 68.0).coerceAtMost(1.0)

                val inX = (px + ux * 4.5).toInt().coerceIn(0, w - 1)
                val inY = (py + uy * 4.5).toInt().coerceIn(0, h - 1)
                val outX = (px - ux * 4.5).toInt().coerceIn(0, w - 1)
                val outY = (py - uy * 4.5).toInt().coerceIn(0, h - 1)
                val inIdx = inY * w + inX
                val outIdx = outY * w + outX
                val inVal = grayBytes[inIdx].toInt() and 0xFF
                val outVal = grayBytes[outIdx].toInt() and 0xFF
                signedSideContrast += (inVal - outVal) / 255.0

                if (useRawFloorGuard) {
                    val rawIn = rawGrayBytes[inIdx].toInt() and 0xFF
                    val rawOut = rawGrayBytes[outIdx].toInt() and 0xFF
                    rawSignedSideContrast += (rawIn - rawOut) / 255.0
                }
            }

            val sideEdgeAvg = sideEdgeSum / samplesPerSide
            val sideSignedAvg = signedSideContrast / samplesPerSide
            val sideContrastAvg = abs(sideSignedAvg)
            edgeSum += sideEdgeAvg
            contrastSum += sideContrastAvg
            signedContrastNet += sideSignedAvg
            absContrastTotal += sideContrastAvg
            if (useRawFloorGuard) {
                rawContrastSum += abs(rawSignedSideContrast / samplesPerSide)
            }
            if (sideEdgeAvg < minSideEdge) minSideEdge = sideEdgeAvg
            if (sideContrastAvg < minSideContrast) minSideContrast = sideContrastAvg
        }

        val edgeScore = ((edgeSum / 4.0) * 0.65 + minSideEdge * 0.35).toFloat().coerceIn(0f, 1f)
        val rawContrast = ((contrastSum / 4.0) * 0.65 + minSideContrast * 0.35).toFloat().coerceIn(0f, 1f)
        val polarityConsistency = if (absContrastTotal > 1e-4) {
            (abs(signedContrastNet) / absContrastTotal).toFloat().coerceIn(0f, 1f)
        } else {
            1f
        }
        val contrastScore = (rawContrast * (0.70f + 0.30f * polarityConsistency)).coerceIn(0f, 1f)
        val perspectiveScore = computePerspectiveGeometryScore(pts)

        val marginPenalty = if (quad.touchesOuterMargin(margin = 0.01f)) 0.80f else 1.0f
        // An off-center small sliver near the left/right border of the camera frame is usually
        // a partially visible opposite notebook page rather than the primary framed page.
        val cx = pts.sumOf { it.x.toDouble() }.toFloat() / 4f
        val centerOffset = abs(cx - 0.5f)
        val sliverPenalty = if (area < 0.24f && centerOffset > 0.20f) {
            (1f - ((centerOffset - 0.20f) / 0.30f).coerceIn(0f, 1f) * 0.32f)
        } else {
            1.0f
        }
        // Prevent noise amplification from producing high confidence on empty flat dark scenes
        // while preserving confidence on legitimate dim / partially shaded low-contrast pages.
        val rawSignalTrust = if (useRawFloorGuard) {
            val rawAvg = (rawContrastSum / 4.0).toFloat()
            ((rawAvg - 0.010f) / 0.025f).coerceIn(0f, 1f)
        } else {
            1.0f
        }
        val rawScore = (edgeScore * 0.45f) + (contrastScore * 0.25f) + (areaScore * 0.20f) + (perspectiveScore * 0.10f)
        return (rawScore * marginPenalty * sliverPenalty * rawSignalTrust).coerceIn(0f, 1f)
    }

    /**
     * Evaluates convex quadrilateral plausibility across normal and perspective-distorted
     * (trapezoidal / oblique) page geometries without requiring 90-degree corners or equal
     * opposite side lengths.
     */
    private fun computePerspectiveGeometryScore(pts: List<NormalizedPoint>): Float {
        var minCorner = 180f
        var maxCorner = 0f
        for (i in 0 until 4) {
            val prev = pts[(i + 3) % 4]
            val curr = pts[i]
            val next = pts[(i + 1) % 4]
            val v1x = prev.x - curr.x
            val v1y = prev.y - curr.y
            val v2x = next.x - curr.x
            val v2y = next.y - curr.y
            val len1 = hypot(v1x, v1y).coerceAtLeast(1e-5f)
            val len2 = hypot(v2x, v2y).coerceAtLeast(1e-5f)
            val cosA = ((v1x * v2x + v1y * v2y) / (len1 * len2)).coerceIn(-1f, 1f)
            val angleDeg = Math.toDegrees(acos(cosA.toDouble())).toFloat()
            if (angleDeg < minCorner) minCorner = angleDeg
            if (angleDeg > maxCorner) maxCorner = angleDeg
        }
        val lowScore = ((minCorner - 20f) / 14f).coerceIn(0f, 1f)
        val highScore = ((160f - maxCorner) / 14f).coerceIn(0f, 1f)
        return min(lowScore, highScore)
    }

    private fun angleDiffModPi(a: Double, b: Double): Double {
        val diff = abs(a - b) % Math.PI
        return min(diff, Math.PI - diff)
    }

    private fun intersectLines(p1: Point, p2: Point, p3: Point, p4: Point): Point? {
        val denom = (p1.x - p2.x) * (p3.y - p4.y) - (p1.y - p2.y) * (p3.x - p4.x)
        if (abs(denom) < 1e-6) return null
        val t1 = p1.x * p2.y - p1.y * p2.x
        val t2 = p3.x * p4.y - p3.y * p4.x
        val px = (t1 * (p3.x - p4.x) - (p1.x - p2.x) * t2) / denom
        val py = (t1 * (p3.y - p4.y) - (p1.y - p2.y) * t2) / denom
        return Point(px, py)
    }
}
