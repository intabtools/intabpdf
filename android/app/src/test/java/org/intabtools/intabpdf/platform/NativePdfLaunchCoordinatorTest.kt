package org.intabtools.intabpdf.platform

import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.nio.file.Files
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread

class NativePdfLaunchCoordinatorTest {

    companion object {
        private const val OWN_PACKAGE = "org.intabtools.intabpdf"
        private const val SMALL_TEST_LIMIT = 64L
    }

    private lateinit var tempCacheDir: File

    @Before
    fun setUp() {
        tempCacheDir = Files.createTempDirectory("intab_native_pdf_test_").toFile()
    }

    @After
    fun tearDown() {
        tempCacheDir.deleteRecursively()
    }

    private class FakePdfSourceOpener(
        private val metadataProvider: (String) -> PdfSourceMetadata = {
            PdfSourceMetadata("sample.pdf", null)
        },
        private val streamProvider: (String) -> InputStream?,
    ) : PdfSourceOpener {
        var metadataCallCount = 0
        var openStreamCallCount = 0

        override fun queryMetadata(uriString: String): PdfSourceMetadata {
            metadataCallCount += 1
            return metadataProvider(uriString)
        }

        override fun openInputStream(uriString: String): InputStream? {
            openStreamCallCount += 1
            return streamProvider(uriString)
        }
    }

    private fun validPdfBytes(body: String = "1.7\n%sample\n"): ByteArray {
        return "%PDF-$body".toByteArray(Charsets.US_ASCII)
    }

    @Test
    fun `valid external content URI with launch authorization succeeds and writes published cache file`() {
        val coordinator = NativePdfLaunchCoordinator(maxPdfBytes = SMALL_TEST_LIMIT)
        val uri = "content://com.android.externalstorage.documents/document/primary%3Areport.pdf"
        val opener = FakePdfSourceOpener(
            metadataProvider = { PdfSourceMetadata("Quarterly Report", 16L) },
            streamProvider = { ByteArrayInputStream(validPdfBytes("1.7\ncontent\n")) }
        )

        assertTrue(coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, uri, OWN_PACKAGE))
        assertTrue(coordinator.hasPendingPdf())
        assertEquals(uri, coordinator.consumePendingPdf())
        assertFalse(coordinator.hasPendingPdf())

        val result = coordinator.resolvePdf(uri, OWN_PACKAGE, tempCacheDir, opener)
        assertTrue(result.success)
        assertEquals("Quarterly Report.pdf", result.displayName)
        val expectedPublished = File(tempCacheDir, NativePdfPolicy.PUBLISHED_LAUNCH_FILE_NAME)
        assertEquals(expectedPublished, result.resolvedFile)
        assertTrue(expectedPublished.exists())
        assertArrayEquals(validPdfBytes("1.7\ncontent\n"), expectedPublished.readBytes())
        assertEquals(0, tempCacheDir.listFiles { _, name -> name.startsWith(NativePdfPolicy.TEMP_LAUNCH_FILE_PREFIX) }?.size)
    }

    @Test
    fun `legitimate external document providers and multi-user content authorities are allowed`() {
        val authorities = listOf(
            "content://com.google.android.apps.docs.storage/document/acc%3D1%3Bdoc%3D9",
            "content://com.android.providers.downloads.documents/document/42",
            "content://media/external/file/1080",
            "content://0@com.android.externalstorage.documents/document/primary%3ATest.pdf",
            "content://com.whatsapp.provider.media/item/12345"
        )

        for (uri in authorities) {
            val coordinator = NativePdfLaunchCoordinator(maxPdfBytes = SMALL_TEST_LIMIT)
            val opener = FakePdfSourceOpener { ByteArrayInputStream(validPdfBytes()) }
            assertTrue("Expected intent acceptance for $uri", coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, uri, OWN_PACKAGE))
            val result = coordinator.resolvePdf(uri, OWN_PACKAGE, tempCacheDir, opener)
            assertTrue("Expected resolution success for $uri", result.success)
        }
    }

    @Test
    fun `rejects file android-resource http opaque malformed and null-byte URIs`() {
        val disallowedUris = listOf(
            "",
            "   ",
            "file:///data/user/0/$OWN_PACKAGE/files/recovery.json",
            "FILE:///etc/passwd",
            "android.resource://$OWN_PACKAGE/raw/sample",
            "http://example.com/test.pdf",
            "https://example.com/test.pdf",
            "javascript:alert(1)",
            "content:opaque-path",
            "content:///missing-authority/doc.pdf",
            "content://example.org\\path/doc.pdf",
            "content://com.example.provider/doc.pdf%00.pdf",
            "content://com.example%ZZprovider/doc.pdf",
            "content://com.example.provider:8080/doc.pdf",
            "content://evil@com.example.provider/doc.pdf",
            "content://com.example.provider/line\nbreak.pdf",
        )

        for (badUri in disallowedUris) {
            val coordinator = NativePdfLaunchCoordinator(maxPdfBytes = SMALL_TEST_LIMIT)
            val opener = FakePdfSourceOpener { ByteArrayInputStream(validPdfBytes()) }
            assertFalse("Intent should reject $badUri", coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, badUri, OWN_PACKAGE))
            assertFalse(coordinator.hasPendingPdf())

            val result = coordinator.resolvePdf(badUri, OWN_PACKAGE, tempCacheDir, opener)
            assertFalse("resolvePdf should reject $badUri", result.success)
            assertEquals(0, opener.metadataCallCount)
            assertEquals(0, opener.openStreamCallCount)
            assertFalse(result.errorMessage.orEmpty().contains("://"))
        }
    }

    @Test
    fun `rejects app own FileProvider authority across case encoding dot userinfo variants`() {
        val ownProviderVariants = listOf(
            "content://$OWN_PACKAGE.fileprovider/my_cache_images/secret.pdf",
            "content://ORG.INTABTOOLS.INTABPDF.FILEPROVIDER/my_images/secret.pdf",
            "content://o%72g.intabtools.intabpdf.fileprovider/my_images/secret.pdf",
            "content://$OWN_PACKAGE.fileprovider./my_images/secret.pdf",
            "content://0@$OWN_PACKAGE.fileprovider/my_images/secret.pdf",
            "content://spoof@$OWN_PACKAGE.fileprovider/my_images/secret.pdf",
            "content://$OWN_PACKAGE/internal.pdf",
        )

        for (uri in ownProviderVariants) {
            val coordinator = NativePdfLaunchCoordinator(maxPdfBytes = SMALL_TEST_LIMIT)
            val opener = FakePdfSourceOpener { ByteArrayInputStream(validPdfBytes()) }
            assertFalse("Own FileProvider must be rejected for $uri", coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, uri, OWN_PACKAGE))
            val result = coordinator.resolvePdf(uri, OWN_PACKAGE, tempCacheDir, opener)
            assertFalse(result.success)
            assertEquals(NativePdfErrorCode.UNSUPPORTED_URI, result.errorCode)
            assertEquals(0, opener.openStreamCallCount)
        }
    }

    @Test
    fun `rejects arbitrary caller URI and prevents substitution after valid launch is registered`() {
        val coordinator = NativePdfLaunchCoordinator(maxPdfBytes = SMALL_TEST_LIMIT)
        val authorizedUri = "content://com.android.providers.downloads.documents/document/10"
        val substitutedUri = "content://com.android.providers.downloads.documents/document/999"
        val opener = FakePdfSourceOpener { ByteArrayInputStream(validPdfBytes()) }

        // No launch registered at all
        val unlaunchedResult = coordinator.resolvePdf(substitutedUri, OWN_PACKAGE, tempCacheDir, opener)
        assertFalse(unlaunchedResult.success)
        assertEquals(NativePdfErrorCode.UNAUTHORIZED_URI, unlaunchedResult.errorCode)
        assertEquals(0, opener.openStreamCallCount)

        // Valid launch registered -> attacker tries to substitute another URI
        assertTrue(coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, authorizedUri, OWN_PACKAGE))
        val substitutedResult = coordinator.resolvePdf(substitutedUri, OWN_PACKAGE, tempCacheDir, opener)
        assertFalse(substitutedResult.success)
        assertEquals(NativePdfErrorCode.UNAUTHORIZED_URI, substitutedResult.errorCode)
        assertEquals(0, opener.openStreamCallCount)

        // Legitimate URI still resolves cleanly once
        val authorizedResult = coordinator.resolvePdf(authorizedUri, OWN_PACKAGE, tempCacheDir, opener)
        assertTrue(authorizedResult.success)
        assertEquals(1, opener.openStreamCallCount)

        // Replay after single-use consumption fails without a fresh launch intent
        val replayResult = coordinator.resolvePdf(authorizedUri, OWN_PACKAGE, tempCacheDir, opener)
        assertFalse(replayResult.success)
        assertEquals(NativePdfErrorCode.UNAUTHORIZED_URI, replayResult.errorCode)
    }

    @Test
    fun `rejects declared size over limit before opening input stream`() {
        assertEquals(100L * 1024L * 1024L, NativePdfPolicy.MAX_ANDROID_PDF_BYTES)

        val defaultLimit = NativePdfPolicy.MAX_ANDROID_PDF_BYTES
        val defaultCoordinator = NativePdfLaunchCoordinator()
        val overDefaultUri = "content://com.android.externalstorage.documents/document/over_100m.pdf"
        val overDefaultOpener = FakePdfSourceOpener(
            metadataProvider = { PdfSourceMetadata("huge.pdf", defaultLimit + 1L) },
            streamProvider = { ByteArrayInputStream(validPdfBytes()) }
        )
        assertTrue(defaultCoordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, overDefaultUri, OWN_PACKAGE))
        val overDefaultResult = defaultCoordinator.resolvePdf(overDefaultUri, OWN_PACKAGE, tempCacheDir, overDefaultOpener)
        assertFalse(overDefaultResult.success)
        assertEquals(NativePdfErrorCode.TOO_LARGE, overDefaultResult.errorCode)
        assertTrue(overDefaultResult.errorMessage!!.contains("100 MB"))
        assertEquals(0, overDefaultOpener.openStreamCallCount)
        assertFalse(File(tempCacheDir, NativePdfPolicy.PUBLISHED_LAUNCH_FILE_NAME).exists())

        val coordinator = NativePdfLaunchCoordinator(maxPdfBytes = SMALL_TEST_LIMIT)
        val uri = "content://com.android.externalstorage.documents/document/large.pdf"
        val opener = FakePdfSourceOpener(
            metadataProvider = { PdfSourceMetadata("huge.pdf", SMALL_TEST_LIMIT + 1L) },
            streamProvider = { ByteArrayInputStream(validPdfBytes()) }
        )

        assertTrue(coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, uri, OWN_PACKAGE))
        val result = coordinator.resolvePdf(uri, OWN_PACKAGE, tempCacheDir, opener)

        assertFalse(result.success)
        assertEquals(NativePdfErrorCode.TOO_LARGE, result.errorCode)
        assertEquals(0, opener.openStreamCallCount)
        assertFalse(File(tempCacheDir, NativePdfPolicy.PUBLISHED_LAUNCH_FILE_NAME).exists())

        // Exact 100 MiB declared size is accepted without stream rejection
        val exactDefaultUri = "content://com.android.externalstorage.documents/document/exact_100m.pdf"
        val exactDefaultOpener = FakePdfSourceOpener(
            metadataProvider = { PdfSourceMetadata("exact100.pdf", defaultLimit) },
            streamProvider = { ByteArrayInputStream(validPdfBytes()) }
        )
        assertTrue(defaultCoordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, exactDefaultUri, OWN_PACKAGE))
        val exactDefaultResult = defaultCoordinator.resolvePdf(exactDefaultUri, OWN_PACKAGE, tempCacheDir, exactDefaultOpener)
        assertTrue(exactDefaultResult.success)
        assertEquals(1, exactDefaultOpener.openStreamCallCount)
    }

    @Test
    fun `handles unknown size exact limit and oversized spoofed stream via running byte counter`() {
        val exactLimit = 32L
        val exactPayload = "%PDF-1.7\n12345678901234567890123".toByteArray(Charsets.US_ASCII)
        assertEquals(exactLimit.toInt(), exactPayload.size)

        // Unknown size (-1) within limit succeeds
        val okCoord = NativePdfLaunchCoordinator(maxPdfBytes = exactLimit)
        val uriOk = "content://media/external/file/exact"
        assertTrue(okCoord.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, uriOk, OWN_PACKAGE))
        val okRes = okCoord.resolvePdf(
            uriOk,
            OWN_PACKAGE,
            tempCacheDir,
            FakePdfSourceOpener(
                metadataProvider = { PdfSourceMetadata("exact.pdf", -1L) },
                streamProvider = { ByteArrayInputStream(exactPayload) }
            )
        )
        assertTrue(okRes.success)
        assertEquals(exactPayload.size, okRes.resolvedFile!!.readBytes().size)

        // Spoofed small metadata with stream > limit (limit + 1) rejected & cleans temp file
        val overPayload = exactPayload + byteArrayOf('x'.code.toByte())
        val failCoord = NativePdfLaunchCoordinator(maxPdfBytes = exactLimit)
        val uriOver = "content://media/external/file/spoofed"
        assertTrue(failCoord.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, uriOver, OWN_PACKAGE))
        val failRes = failCoord.resolvePdf(
            uriOver,
            OWN_PACKAGE,
            tempCacheDir,
            FakePdfSourceOpener(
                metadataProvider = { PdfSourceMetadata("spoof.pdf", 10L) },
                streamProvider = { ByteArrayInputStream(overPayload) }
            )
        )
        assertFalse(failRes.success)
        assertEquals(NativePdfErrorCode.TOO_LARGE, failRes.errorCode)
        assertEquals(0, tempCacheDir.listFiles { _, name -> name.startsWith(NativePdfPolicy.TEMP_LAUNCH_FILE_PREFIX) }?.size)
        // Existing valid cache from okRes stays untouched
        assertArrayEquals(exactPayload, File(tempCacheDir, NativePdfPolicy.PUBLISHED_LAUNCH_FILE_NAME).readBytes())
    }

    @Test
    fun `validates PDF signature rejects fake pdf mime and names and preserves previous valid file`() {
        val coordinator = NativePdfLaunchCoordinator(maxPdfBytes = 4096L)

        // Seed an existing valid cached launch file
        val goodUri = "content://media/external/file/good"
        val goodBytes = validPdfBytes("1.6\ngood\n")
        assertTrue(coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, goodUri, OWN_PACKAGE))
        assertTrue(
            coordinator.resolvePdf(
                goodUri,
                OWN_PACKAGE,
                tempCacheDir,
                FakePdfSourceOpener { ByteArrayInputStream(goodBytes) }
            ).success
        )

        // Test chunked first reads ("P", "DF-") and BOM + whitespace preamble succeed
        val bomUri = "content://media/external/file/bom"
        val bomBytes = byteArrayOf(0xEF.toByte(), 0xBB.toByte(), 0xBF.toByte(), ' '.code.toByte(), '\n'.code.toByte()) + validPdfBytes()
        val chunkedStream = object : InputStream() {
            private var pos = 0
            override fun read(): Int = if (pos < bomBytes.size) bomBytes[pos++].toInt() and 0xFF else -1
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                if (pos >= bomBytes.size) return -1
                val step = minOf(2, minOf(len, bomBytes.size - pos))
                System.arraycopy(bomBytes, pos, b, off, step)
                pos += step
                return step
            }
        }
        assertTrue(coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, bomUri, OWN_PACKAGE))
        assertTrue(
            coordinator.resolvePdf(
                bomUri,
                OWN_PACKAGE,
                tempCacheDir,
                FakePdfSourceOpener { chunkedStream }
            ).success
        )
        val latestValidBytes = File(tempCacheDir, NativePdfPolicy.PUBLISHED_LAUNCH_FILE_NAME).readBytes()

        // Invalid payloads disguised with .pdf filename must fail and keep latestValidBytes intact
        val nonPdfPayloads = listOf(
            ByteArray(0),
            "%PDF".toByteArray(Charsets.US_ASCII),
            "%PDFX1.7".toByteArray(Charsets.US_ASCII),
            "<html><script>alert(1)</script></html>%PDF-1.7".toByteArray(Charsets.US_ASCII),
            (" ".repeat(1024) + "%PDF-1.7").toByteArray(Charsets.US_ASCII),
            "PK\u0003\u0004not-a-pdf".toByteArray(Charsets.US_ASCII),
        )
        for ((index, badBytes) in nonPdfPayloads.withIndex()) {
            val badUri = "content://media/external/file/bad_$index"
            assertTrue(coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, badUri, OWN_PACKAGE))
            val res = coordinator.resolvePdf(
                badUri,
                OWN_PACKAGE,
                tempCacheDir,
                FakePdfSourceOpener(
                    metadataProvider = { PdfSourceMetadata("malicious.pdf", badBytes.size.toLong()) },
                    streamProvider = { ByteArrayInputStream(badBytes) }
                )
            )
            assertFalse("Non-PDF payload #$index must fail", res.success)
            assertEquals(NativePdfErrorCode.INVALID_PDF, res.errorCode)
            assertArrayEquals(latestValidBytes, File(tempCacheDir, NativePdfPolicy.PUBLISHED_LAUNCH_FILE_NAME).readBytes())
            assertEquals(0, tempCacheDir.listFiles { _, name -> name.startsWith(NativePdfPolicy.TEMP_LAUNCH_FILE_PREFIX) }?.size)
        }
    }

    @Test
    fun `stream IO failure and cancellation delete temp files preserve prior cache and return safe errors`() {
        val coordinator = NativePdfLaunchCoordinator(maxPdfBytes = 4096L)
        val initialBytes = validPdfBytes("1.7\ninitial\n")
        val seedUri = "content://media/external/file/seed"
        assertTrue(coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, seedUri, OWN_PACKAGE))
        assertTrue(coordinator.resolvePdf(seedUri, OWN_PACKAGE, tempCacheDir, FakePdfSourceOpener { ByteArrayInputStream(initialBytes) }).success)

        // IOException mid-stream
        val failingUri = "content://media/external/file/secret_internal_name_12345"
        assertTrue(coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, failingUri, OWN_PACKAGE))
        val ioErrStream = object : InputStream() {
            private var emittedHeader = false
            override fun read(): Int = -1
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                if (!emittedHeader) {
                    emittedHeader = true
                    val hdr = validPdfBytes()
                    System.arraycopy(hdr, 0, b, off, hdr.size)
                    return hdr.size
                }
                throw IOException("/data/user/0/$OWN_PACKAGE/secret failure details")
            }
        }
        val ioResult = coordinator.resolvePdf(failingUri, OWN_PACKAGE, tempCacheDir, FakePdfSourceOpener { ioErrStream })
        assertFalse(ioResult.success)
        assertEquals(NativePdfErrorCode.READ_FAILED, ioResult.errorCode)
        assertFalse(ioResult.errorMessage!!.contains("/data/"))
        assertFalse(ioResult.errorMessage!!.contains("content://"))
        assertArrayEquals(initialBytes, File(tempCacheDir, NativePdfPolicy.PUBLISHED_LAUNCH_FILE_NAME).readBytes())
        assertEquals(0, tempCacheDir.listFiles { _, name -> name.startsWith(NativePdfPolicy.TEMP_LAUNCH_FILE_PREFIX) }?.size)

        // SecurityException maps to PERMISSION_DENIED safely
        val secUri = "content://media/external/file/protected_doc"
        assertTrue(coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, secUri, OWN_PACKAGE))
        val secResult = coordinator.resolvePdf(
            secUri,
            OWN_PACKAGE,
            tempCacheDir,
            FakePdfSourceOpener(
                metadataProvider = { throw SecurityException("UID 10293 lacks permission to $secUri") },
                streamProvider = { null }
            )
        )
        assertFalse(secResult.success)
        assertEquals(NativePdfErrorCode.PERMISSION_DENIED, secResult.errorCode)
        assertFalse(secResult.errorMessage!!.contains(secUri))
        assertFalse(secResult.errorMessage!!.contains("UID 10293"))

        // Cancellation mid-stream removes temp file and signals CANCELLED cleanly
        val cancelFlag = AtomicBoolean(false)
        val cancelUri = "content://media/external/file/cancelled"
        assertTrue(coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, cancelUri, OWN_PACKAGE))
        val cancellingStream = object : InputStream() {
            private var calls = 0
            override fun read(): Int = -1
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                calls += 1
                if (calls == 1) {
                    val hdr = validPdfBytes()
                    System.arraycopy(hdr, 0, b, off, hdr.size)
                    return hdr.size
                }
                cancelFlag.set(true)
                return 0
            }
        }
        val cancelResult = coordinator.resolvePdf(
            cancelUri,
            OWN_PACKAGE,
            tempCacheDir,
            FakePdfSourceOpener { cancellingStream },
            externalCancelFlag = cancelFlag
        )
        assertFalse(cancelResult.success)
        assertTrue(cancelResult.isCancelled)
        assertEquals(NativePdfErrorCode.CANCELLED, cancelResult.errorCode)
        assertArrayEquals(initialBytes, File(tempCacheDir, NativePdfPolicy.PUBLISHED_LAUNCH_FILE_NAME).readBytes())
        assertEquals(0, tempCacheDir.listFiles { _, name -> name.startsWith(NativePdfPolicy.TEMP_LAUNCH_FILE_PREFIX) }?.size)
    }

    @Test
    fun `sanitizes display names and cleans up orphaned temp files without disturbing other cache artifacts`() {
        assertEquals("report.pdf", NativePdfPolicy.sanitizeDisplayName("../../secret/report", null))
        assertEquals("document.pdf", NativePdfPolicy.sanitizeDisplayName("..\n\r", null))

        val coordinator = NativePdfLaunchCoordinator()
        val orphanTemp = File(tempCacheDir, "${NativePdfPolicy.TEMP_LAUNCH_FILE_PREFIX}abc.pdf")
        orphanTemp.writeText("partial")
        val otherExport = File(tempCacheDir, "export.pdf")
        otherExport.writeText("keep")

        coordinator.cleanStaleLaunchCache(tempCacheDir)
        assertFalse(orphanTemp.exists())
        assertTrue(otherExport.exists())
        assertFalse(coordinator.hasActiveStreamForTest())
    }

    @Test
    fun `stale request cannot close newer request stream or overwrite newer cache file`() {
        val coordinator = NativePdfLaunchCoordinator(maxPdfBytes = 4096L)

        // Part A: Superseded request finishing after newer request registered stream2 must not close stream2
        val uri1 = "content://com.example.provider/doc1"
        val uri2 = "content://com.example.provider/doc2"
        val staleBytes = validPdfBytes("1.7\nstale-content\n")
        val freshBytes = validPdfBytes("1.7\nfresh-winner-content\n")

        val stream1PausedBeforeExit = CountDownLatch(1)
        val allowStream1Exit = CountDownLatch(1)
        val stream1Finished = CountDownLatch(1)
        val result1Ref = AtomicReference<NativePdfResolutionResult>()

        val stream1 = object : InputStream() {
            private var emittedData = false
            override fun read(): Int = -1
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                if (!emittedData) {
                    emittedData = true
                    System.arraycopy(staleBytes, 0, b, off, staleBytes.size)
                    return staleBytes.size
                }
                stream1PausedBeforeExit.countDown()
                allowStream1Exit.await(5, TimeUnit.SECONDS)
                return -1
            }
        }

        assertTrue(coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, uri1, OWN_PACKAGE))
        val worker1 = thread(start = true) {
            try {
                val res = coordinator.resolvePdf(
                    uri1,
                    OWN_PACKAGE,
                    tempCacheDir,
                    FakePdfSourceOpener { stream1 }
                )
                result1Ref.set(res)
            } finally {
                stream1Finished.countDown()
            }
        }

        assertTrue(stream1PausedBeforeExit.await(5, TimeUnit.SECONDS))

        // Register launch #2 and pause stream2 inside read() so stream2 is actively tracked
        val stream2EnteredRead = CountDownLatch(1)
        val allowStream2Finish = CountDownLatch(1)
        val stream2ClosedPrematurely = AtomicBoolean(false)
        val result2Ref = AtomicReference<NativePdfResolutionResult>()

        val stream2 = object : InputStream() {
            private var pos = 0
            override fun read(): Int = -1
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                if (pos == 0) {
                    stream2EnteredRead.countDown()
                    allowStream2Finish.await(5, TimeUnit.SECONDS)
                }
                if (pos >= freshBytes.size) return -1
                val step = minOf(len, freshBytes.size - pos)
                System.arraycopy(freshBytes, pos, b, off, step)
                pos += step
                return step
            }

            override fun close() {
                if (allowStream2Finish.count > 0) {
                    stream2ClosedPrematurely.set(true)
                }
            }
        }

        assertTrue(coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, uri2, OWN_PACKAGE))
        val worker2 = thread(start = true) {
            val res = coordinator.resolvePdf(
                uri2,
                OWN_PACKAGE,
                tempCacheDir,
                FakePdfSourceOpener { stream2 }
            )
            result2Ref.set(res)
        }

        assertTrue(stream2EnteredRead.await(5, TimeUnit.SECONDS))
        assertTrue(coordinator.hasActiveStreamForTest())

        // Allow stale request #1 to exit while request #2's stream2 is active
        allowStream1Exit.countDown()
        assertTrue(stream1Finished.await(5, TimeUnit.SECONDS))
        worker1.join(5000)

        assertFalse("Stale request must not close newer request's stream", stream2ClosedPrematurely.get())
        assertTrue("Active stream #2 must remain tracked", coordinator.hasActiveStreamForTest())
        assertFalse(result1Ref.get().success)
        assertEquals(NativePdfErrorCode.CANCELLED, result1Ref.get().errorCode)

        // Release request #2 and verify it publishes freshBytes cleanly
        allowStream2Finish.countDown()
        worker2.join(5000)
        assertTrue(result2Ref.get().success)
        assertFalse(coordinator.hasActiveStreamForTest())
        val published = File(tempCacheDir, NativePdfPolicy.PUBLISHED_LAUNCH_FILE_NAME)
        assertArrayEquals(freshBytes, published.readBytes())

        // Part B: Verify a superseded request reaching EOF after fresh publish still cannot overwrite fresh cache
        val staleEofReached = CountDownLatch(1)
        val allowStaleEofReturn = CountDownLatch(1)
        val staleBFinished = CountDownLatch(1)
        val resultBRef = AtomicReference<NativePdfResolutionResult>()
        val staleBBytes = validPdfBytes("1.7\nlate-stale-overwrite-attempt\n")

        val streamB = object : InputStream() {
            private var emitted = false
            override fun read(): Int = -1
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                if (!emitted) {
                    emitted = true
                    System.arraycopy(staleBBytes, 0, b, off, staleBBytes.size)
                    return staleBBytes.size
                }
                staleEofReached.countDown()
                allowStaleEofReturn.await(5, TimeUnit.SECONDS)
                return -1
            }
        }

        val uriB1 = "content://com.example.provider/b1"
        val uriB2 = "content://com.example.provider/b2"
        val winnerBytes = validPdfBytes("1.7\nwinner-b2\n")

        assertTrue(coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, uriB1, OWN_PACKAGE))
        val workerB1 = thread(start = true) {
            try {
                resultBRef.set(coordinator.resolvePdf(uriB1, OWN_PACKAGE, tempCacheDir, FakePdfSourceOpener { streamB }))
            } finally {
                staleBFinished.countDown()
            }
        }

        assertTrue(staleEofReached.await(5, TimeUnit.SECONDS))
        assertTrue(coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, uriB2, OWN_PACKAGE))
        val winRes = coordinator.resolvePdf(
            uriB2,
            OWN_PACKAGE,
            tempCacheDir,
            FakePdfSourceOpener { ByteArrayInputStream(winnerBytes) }
        )
        assertTrue(winRes.success)
        assertArrayEquals(winnerBytes, published.readBytes())

        allowStaleEofReturn.countDown()
        assertTrue(staleBFinished.await(5, TimeUnit.SECONDS))
        workerB1.join(5000)

        assertFalse(resultBRef.get().success)
        assertEquals(NativePdfErrorCode.CANCELLED, resultBRef.get().errorCode)
        assertArrayEquals(winnerBytes, published.readBytes())
        assertFalse(coordinator.hasActiveStreamForTest())
    }
}
