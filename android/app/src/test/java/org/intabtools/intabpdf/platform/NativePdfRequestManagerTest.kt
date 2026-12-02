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
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

class NativePdfRequestManagerTest {

    companion object {
        private const val OWN_PACKAGE = "org.intabtools.intabpdf"
    }

    private lateinit var tempCacheDir: File

    @Before
    fun setUp() {
        tempCacheDir = Files.createTempDirectory("intab_req_mgr_test_").toFile()
    }

    @After
    fun tearDown() {
        tempCacheDir.deleteRecursively()
    }

    @Test
    fun `cancelling active request closes tracked stream and resolves caller with CANCELLED`() {
        val coordinator = NativePdfLaunchCoordinator()
        val manager = NativePdfRequestManager(
            maxWorkers = 2,
            onCancelActive = { coordinator.cancelActiveResolution() }
        )

        val uri = "content://com.android.externalstorage.documents/document/blocked.pdf"
        assertTrue(coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, uri, OWN_PACKAGE))

        val streamEnteredRead = CountDownLatch(1)
        val streamClosed = AtomicBoolean(false)
        val streamExited = CountDownLatch(1)
        val callbackLatch = CountDownLatch(1)
        val callbackCount = AtomicInteger(0)
        val capturedResult = AtomicReference<NativePdfResolutionResult>()

        val blockedStream = object : InputStream() {
            private val closeLock = Object()
            override fun read(): Int = -1
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                synchronized(closeLock) {
                    streamEnteredRead.countDown()
                    while (!streamClosed.get()) {
                        closeLock.wait()
                    }
                    throw IOException("Stream closed")
                }
            }

            override fun close() {
                synchronized(closeLock) {
                    streamClosed.set(true)
                    closeLock.notifyAll()
                }
            }
        }

        val opener = object : PdfSourceOpener {
            override fun queryMetadata(uriString: String) = PdfSourceMetadata("blocked.pdf", null)
            override fun openInputStream(uriString: String): InputStream = blockedStream
        }

        manager.submit(
            work = { cancelFlag ->
                try {
                    coordinator.resolvePdf(uri, OWN_PACKAGE, tempCacheDir, opener, cancelFlag)
                } finally {
                    streamExited.countDown()
                }
            },
            deliverResult = { res ->
                callbackCount.incrementAndGet()
                capturedResult.set(res)
                callbackLatch.countDown()
            }
        )

        assertTrue("Worker must enter blocked read", streamEnteredRead.await(5, TimeUnit.SECONDS))
        assertTrue("Active stream must be tracked", coordinator.hasActiveStreamForTest())

        manager.cancelActive()

        assertTrue("Caller callback must settle promptly", callbackLatch.await(5, TimeUnit.SECONDS))
        assertTrue("Worker read must unblock on close", streamExited.await(5, TimeUnit.SECONDS))
        assertTrue(streamClosed.get())
        assertFalse("Active stream must be cleared", coordinator.hasActiveStreamForTest())
        assertEquals(1, callbackCount.get())
        assertFalse(capturedResult.get().success)
        assertEquals(NativePdfErrorCode.CANCELLED, capturedResult.get().errorCode)

        manager.destroy()
    }

    @Test
    fun `new request runs immediately when obsolete request stays stalled in uninterruptible read`() {
        val coordinator = NativePdfLaunchCoordinator()
        val manager = NativePdfRequestManager(
            maxWorkers = 2,
            onCancelActive = { coordinator.cancelActiveResolution() }
        )

        val stalledEntered = CountDownLatch(1)
        val releaseStalled = CountDownLatch(1)
        val stalledCallbackCount = AtomicInteger(0)
        val stalledResult = AtomicReference<NativePdfResolutionResult>()
        val stalledSettled = CountDownLatch(1)

        val uri1 = "content://com.example.provider/stalled"
        assertTrue(coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, uri1, OWN_PACKAGE))

        val stalledOpener = object : PdfSourceOpener {
            override fun queryMetadata(uriString: String) = PdfSourceMetadata("stalled.pdf", null)
            override fun openInputStream(uriString: String): InputStream = object : InputStream() {
                override fun read(): Int = -1
                override fun read(b: ByteArray, off: Int, len: Int): Int {
                    stalledEntered.countDown()
                    releaseStalled.await()
                    return -1
                }
            }
        }

        manager.submit(
            work = { cancelFlag -> coordinator.resolvePdf(uri1, OWN_PACKAGE, tempCacheDir, stalledOpener, cancelFlag) },
            deliverResult = { res ->
                stalledCallbackCount.incrementAndGet()
                stalledResult.set(res)
                stalledSettled.countDown()
            }
        )

        assertTrue(stalledEntered.await(5, TimeUnit.SECONDS))

        // Second request arrives even though first worker is still stalled inside uninterruptible read()
        val uri2 = "content://com.example.provider/fresh"
        val freshBytes = "%PDF-1.7\nfresh\n".toByteArray(Charsets.US_ASCII)
        val freshOpener = object : PdfSourceOpener {
            override fun queryMetadata(uriString: String) = PdfSourceMetadata("fresh.pdf", freshBytes.size.toLong())
            override fun openInputStream(uriString: String): InputStream = ByteArrayInputStream(freshBytes)
        }
        val freshResult = AtomicReference<NativePdfResolutionResult>()
        val freshSettled = CountDownLatch(1)
        val freshCallbackCount = AtomicInteger(0)

        assertTrue(coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, uri2, OWN_PACKAGE))
        manager.submit(
            work = { cancelFlag -> coordinator.resolvePdf(uri2, OWN_PACKAGE, tempCacheDir, freshOpener, cancelFlag) },
            deliverResult = { res ->
                freshCallbackCount.incrementAndGet()
                freshResult.set(res)
                freshSettled.countDown()
            }
        )

        // Fresh request completes BEFORE stalled thread ever unblocks
        assertTrue(stalledSettled.await(5, TimeUnit.SECONDS))
        assertTrue(freshSettled.await(5, TimeUnit.SECONDS))
        assertEquals(NativePdfErrorCode.CANCELLED, stalledResult.get().errorCode)
        assertTrue(freshResult.get().success)
        assertArrayEquals(freshBytes, File(tempCacheDir, NativePdfPolicy.PUBLISHED_LAUNCH_FILE_NAME).readBytes())

        // Now release stalled thread and verify callback isn't invoked a second time and cache stays intact
        releaseStalled.countDown()
        val postWait = CountDownLatch(1)
        postWait.countDown()
        assertEquals(1, stalledCallbackCount.get())
        assertEquals(1, freshCallbackCount.get())
        assertArrayEquals(freshBytes, File(tempCacheDir, NativePdfPolicy.PUBLISHED_LAUNCH_FILE_NAME).readBytes())

        manager.destroy()
    }

    @Test
    fun `burst requests saturate bounded pool without unbounded queue and only latest unstarted request runs`() {
        val coordinator = NativePdfLaunchCoordinator()
        val manager = NativePdfRequestManager(
            maxWorkers = 1,
            onCancelActive = { coordinator.cancelActiveResolution() }
        )

        val workerOccupied = CountDownLatch(1)
        val allowFirstToFinish = CountDownLatch(1)
        val firstCallback = CountDownLatch(1)

        manager.submit(
            work = {
                workerOccupied.countDown()
                allowFirstToFinish.await(5, TimeUnit.SECONDS)
                NativePdfResolutionResult(success = false, errorCode = NativePdfErrorCode.CANCELLED)
            },
            deliverResult = { firstCallback.countDown() }
        )
        assertTrue(workerOccupied.await(5, TimeUnit.SECONDS))

        val totalBurst = 8
        val executedBurstIds = CopyOnWriteArrayList<Int>()
        val callbackCounts = Array(totalBurst) { AtomicInteger(0) }
        val burstResults = Array(totalBurst) { AtomicReference<NativePdfResolutionResult>() }
        val burstLatches = Array(totalBurst) { CountDownLatch(1) }

        for (i in 0 until totalBurst) {
            val idx = i
            manager.submit(
                work = {
                    executedBurstIds.add(idx)
                    NativePdfResolutionResult(success = true, displayName = "doc-$idx.pdf")
                },
                deliverResult = { res ->
                    callbackCounts[idx].incrementAndGet()
                    burstResults[idx].set(res)
                    burstLatches[idx].countDown()
                }
            )
            // Bounded single pending slot holds only latest request (workers still <= maxWorkers = 1)
            assertEquals(1, manager.activeWorkerCountForTest())
            assertTrue(manager.hasPendingTaskForTest())
        }

        // All superseded burst requests (0..totalBurst-2) settled immediately as CANCELLED once
        for (i in 0 until totalBurst - 1) {
            assertTrue("Burst item $i should settle immediately", burstLatches[i].await(5, TimeUnit.SECONDS))
            assertEquals(1, callbackCounts[i].get())
            assertEquals(NativePdfErrorCode.CANCELLED, burstResults[i].get().errorCode)
        }

        // Allow wedged worker 1 to proceed to bounded pending latest slot
        allowFirstToFinish.countDown()
        assertTrue(firstCallback.await(5, TimeUnit.SECONDS))
        assertTrue(burstLatches[totalBurst - 1].await(5, TimeUnit.SECONDS))

        // Only the final burst request executed; obsolete intermediate requests were coalesced away
        assertEquals(listOf(totalBurst - 1), executedBurstIds.toList())
        assertEquals(1, callbackCounts[totalBurst - 1].get())
        assertTrue(burstResults[totalBurst - 1].get().success)
        assertEquals("doc-${totalBurst - 1}.pdf", burstResults[totalBurst - 1].get().displayName)

        manager.destroy()
    }

    @Test
    fun `plugin destroy cancels active stream suppresses post-destroy callbacks and ignores new submits`() {
        val coordinator = NativePdfLaunchCoordinator()
        val manager = NativePdfRequestManager(
            maxWorkers = 2,
            onCancelActive = { coordinator.cancelActiveResolution() }
        )

        val uri = "content://com.example.provider/destroy-test"
        assertTrue(coordinator.onLaunchIntent(NativePdfLaunchCoordinator.ACTION_VIEW, uri, OWN_PACKAGE))

        val enteredRead = CountDownLatch(1)
        val exitedWork = CountDownLatch(1)
        val streamClosed = AtomicBoolean(false)
        val callbackInvocations = AtomicInteger(0)

        val opener = object : PdfSourceOpener {
            override fun queryMetadata(uriString: String) = PdfSourceMetadata("destroy.pdf", null)
            override fun openInputStream(uriString: String): InputStream = object : InputStream() {
                private val lock = Object()
                override fun read(): Int = -1
                override fun read(b: ByteArray, off: Int, len: Int): Int {
                    synchronized(lock) {
                        enteredRead.countDown()
                        while (!streamClosed.get()) {
                            lock.wait()
                        }
                        throw IOException("Closed on destroy")
                    }
                }

                override fun close() {
                    synchronized(lock) {
                        streamClosed.set(true)
                        lock.notifyAll()
                    }
                }
            }
        }

        manager.submit(
            work = { cancelFlag ->
                try {
                    coordinator.resolvePdf(uri, OWN_PACKAGE, tempCacheDir, opener, cancelFlag)
                } finally {
                    exitedWork.countDown()
                }
            },
            deliverResult = { callbackInvocations.incrementAndGet() }
        )

        assertTrue(enteredRead.await(5, TimeUnit.SECONDS))
        manager.destroy()

        assertTrue(exitedWork.await(5, TimeUnit.SECONDS))
        assertTrue(streamClosed.get())
        assertFalse(coordinator.hasActiveStreamForTest())
        assertEquals(0, callbackInvocations.get())

        // Submitting after destroy does nothing and invokes zero callbacks
        val postDestroyWorkRan = AtomicBoolean(false)
        manager.submit(
            work = {
                postDestroyWorkRan.set(true)
                NativePdfResolutionResult(success = true)
            },
            deliverResult = { callbackInvocations.incrementAndGet() }
        )
        assertFalse(postDestroyWorkRan.get())
        assertEquals(0, callbackInvocations.get())
    }
}
