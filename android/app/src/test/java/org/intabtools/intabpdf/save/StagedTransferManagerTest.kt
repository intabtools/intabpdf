package org.intabtools.intabpdf.save

import android.provider.DocumentsContract
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.Base64

class StagedTransferManagerTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private class MemoryDestinationStorage : SafDestinationStorage {
        var current: PersistedSafDestination? = null
        override fun load(): PersistedSafDestination? = current
        override fun save(destination: PersistedSafDestination) {
            current = destination
        }
        override fun clear() {
            current = null
        }
    }

    private class MinimalSafTreeGateway : SafTreeGateway {
        val treeUri = "content://com.android.externalstorage.documents/tree/primary%3ADocuments"
        val files = LinkedHashMap<String, ByteArray>()
        var failCopy = false
        private var counter = 1

        override fun hasPersistedReadWritePermission(treeUriString: String): Boolean = treeUriString == treeUri
        override fun hasAnyPersistedPermission(treeUriString: String): Boolean = treeUriString == treeUri
        override fun releasePersistedPermissionBestEffort(treeUriString: String) = Unit
        override fun getTreeRootDocumentId(treeUriString: String): String = "primary:Documents"
        override fun buildDocumentUriUsingTree(treeUriString: String, documentId: String): String =
            "$treeUriString/document/$documentId"

        override fun queryDocumentMetadata(documentUriString: String): SafChildEntry? {
            if (documentUriString.endsWith("/document/primary%3ADocuments") || documentUriString.endsWith("/document/primary:Documents")) {
                return SafChildEntry(
                    documentId = "primary:Documents",
                    displayName = "Documents",
                    mimeType = DocumentsContract.Document.MIME_TYPE_DIR,
                    flags = DocumentsContract.Document.FLAG_DIR_SUPPORTS_CREATE,
                    sizeBytes = null,
                    uriString = documentUriString,
                )
            }
            val data = files[documentUriString] ?: return null
            val name = documentUriString.substringAfterLast('/')
            return SafChildEntry(
                documentId = name,
                displayName = name,
                mimeType = "application/pdf",
                flags = DocumentsContract.Document.FLAG_SUPPORTS_WRITE or DocumentsContract.Document.FLAG_SUPPORTS_DELETE,
                sizeBytes = data.size.toLong(),
                uriString = documentUriString,
            )
        }

        override fun listChildren(treeUriString: String, folderDocumentId: String): List<SafChildEntry> {
            return files.entries.map { (uri, data) ->
                val name = uri.substringAfterLast('/')
                SafChildEntry(
                    documentId = name,
                    displayName = name,
                    mimeType = "application/pdf",
                    flags = DocumentsContract.Document.FLAG_SUPPORTS_WRITE or DocumentsContract.Document.FLAG_SUPPORTS_DELETE,
                    sizeBytes = data.size.toLong(),
                    uriString = uri,
                )
            }
        }

        override fun createDirectory(folderUriString: String, name: String): SafChildEntry? = null

        override fun createDocument(folderUriString: String, mimeType: String, displayName: String): SafChildEntry {
            val uri = "$treeUri/document/${counter++}_$displayName"
            files[uri] = ByteArray(0)
            return SafChildEntry(
                documentId = uri.substringAfterLast('/'),
                displayName = displayName,
                mimeType = mimeType,
                flags = DocumentsContract.Document.FLAG_SUPPORTS_WRITE or DocumentsContract.Document.FLAG_SUPPORTS_DELETE,
                sizeBytes = 0L,
                uriString = uri,
            )
        }

        override fun renameDocument(
            treeUriString: String,
            folderDocumentId: String,
            documentUriString: String,
            newDisplayName: String,
        ): SafChildEntry? = null

        override fun deleteDocument(documentUriString: String): Boolean {
            return files.remove(documentUriString) != null
        }

        override fun copyLocalFileToDocument(localFile: File, destUriString: String, strictTruncate: Boolean): Long {
            if (failCopy) {
                throw java.io.IOException("Simulated SAF write I/O error")
            }
            val bytes = localFile.readBytes()
            files[destUriString] = bytes
            return bytes.size.toLong()
        }

        override fun copyDocumentToLocalFile(sourceUriString: String, localFile: File): Long = 0L

        override fun measureDocumentByteSize(documentUriString: String): Long? =
            files[documentUriString]?.size?.toLong()
    }

    private data class Harness(
        val manager: StagedTransferManager,
        val repository: SafSaveRepository,
        val storage: MemoryDestinationStorage,
        val gateway: MinimalSafTreeGateway,
        val stagingDir: File,
        val shareTempDir: File,
        val clock: LongArray,
    )

    private fun newHarness(
        maxTransferBytes: Long = StagedTransferManager.DEFAULT_MAX_TRANSFER_BYTES,
        maxChunkBytes: Int = StagedTransferManager.DEFAULT_MAX_CHUNK_BYTES,
        shareMaxAgeMillis: Long = StagedTransferManager.DEFAULT_SHARE_MAX_AGE_MILLIS,
    ): Harness {
        val clock = longArrayOf(1_700_000_000_000L)
        val stagingDir = tempFolder.newFolder("saf_stage_${System.nanoTime()}")
        val recoveryDir = tempFolder.newFolder("saf_recovery_${System.nanoTime()}")
        val shareTempDir = tempFolder.newFolder("share_tmp_${System.nanoTime()}")
        val storage = MemoryDestinationStorage()
        val gateway = MinimalSafTreeGateway()
        storage.save(
            PersistedSafDestination(
                treeUriString = gateway.treeUri,
                folderUriString = "${gateway.treeUri}/document/primary:Documents",
                folderDocumentId = "primary:Documents",
                folderDisplayName = "Documents",
                displayPath = "Documents",
            ),
        )
        val repository = SafSaveRepository(
            storage = storage,
            gateway = gateway,
            stagingDir = stagingDir,
            recoveryBackupDir = recoveryDir,
            clockMillis = { clock[0] },
        )
        val manager = StagedTransferManager(
            repository = repository,
            shareTempDir = shareTempDir,
            base64Decoder = { Base64.getDecoder().decode(it) },
            clockMillis = { clock[0] },
            maxTransferBytes = maxTransferBytes,
            maxChunkBytes = maxChunkBytes,
            shareMaxAgeMillis = shareMaxAgeMillis,
        )
        return Harness(manager, repository, storage, gateway, stagingDir, shareTempDir, clock)
    }

    private fun deterministicBytes(size: Int, seed: Int = 17): ByteArray {
        return ByteArray(size) { idx -> ((idx * 31 + seed) and 0xFF).toByte() }
    }

    @Test
    fun incrementalChunkedBase64TransferWritesExactBytesWithPartialTail() {
        val h = newHarness()
        val totalSize = 2 * 1024 * 1024 + 317 // 2 MiB + 317 B partial final chunk
        val payload = deterministicBytes(totalSize, seed = 41)
        val encoder = Base64.getEncoder()

        val transferId = h.manager.beginTransfer(TransferPurpose.SAVE, totalSize.toLong())
        assertTrue(h.manager.hasActiveSession(transferId))

        var offset = 0
        var chunkIndex = 0
        val chunkSize = StagedTransferManager.DEFAULT_CHUNK_BYTES
        while (offset < totalSize) {
            val end = minOf(offset + chunkSize, totalSize)
            val chunkB64 = encoder.encodeToString(payload.copyOfRange(offset, end))
            val progress = h.manager.appendBase64Chunk(transferId, chunkIndex, offset.toLong(), chunkB64)
            assertEquals(end.toLong(), progress.bytesReceived)
            assertEquals(chunkIndex + 1, progress.nextChunkIndex)
            offset = end
            chunkIndex += 1
        }

        val completedFile = h.manager.getVerifiedCompletedFile(transferId, TransferPurpose.SAVE)
        assertTrue(completedFile.exists())
        assertEquals(totalSize.toLong(), completedFile.length())
        assertArrayEquals(payload, completedFile.readBytes())

        h.manager.releaseTransfer(transferId)
        assertFalse(h.manager.hasActiveSession(transferId))
        assertFalse(completedFile.exists())
        assertEquals(0, h.stagingDir.listFiles()?.size ?: 0)
    }

    @Test
    fun concurrentSaveAndShareTransfersStayIsolated() {
        val h = newHarness()
        val saveBytes = deterministicBytes(32_768, seed = 1)
        val shareBytes = deterministicBytes(24_576, seed = 99)
        val encoder = Base64.getEncoder()

        val saveId = h.manager.beginTransfer(TransferPurpose.SAVE, saveBytes.size.toLong())
        val shareId = h.manager.beginTransfer(TransferPurpose.SHARE, shareBytes.size.toLong(), "../report final.pdf")
        assertTrue(saveId != shareId)

        h.manager.appendBase64Chunk(saveId, 0, 0L, encoder.encodeToString(saveBytes.copyOfRange(0, 16_384)))
        h.manager.appendBase64Chunk(shareId, 0, 0L, encoder.encodeToString(shareBytes.copyOfRange(0, 12_288)))
        h.manager.appendBase64Chunk(saveId, 1, 16_384L, encoder.encodeToString(saveBytes.copyOfRange(16_384, 32_768)))
        h.manager.appendBase64Chunk(shareId, 1, 12_288L, encoder.encodeToString(shareBytes.copyOfRange(12_288, 24_576)))

        val saveFile = h.manager.getVerifiedCompletedFile(saveId, TransferPurpose.SAVE)
        val shareFile = h.manager.markShareHandedOff(shareId)

        assertArrayEquals(saveBytes, saveFile.readBytes())
        assertArrayEquals(shareBytes, shareFile.readBytes())
        assertTrue(shareFile.canonicalPath.startsWith(h.shareTempDir.canonicalPath + File.separator))
        assertFalse(shareFile.name.contains(".."))

        h.manager.releaseTransfer(saveId)
        assertFalse(saveFile.exists())
        // Releasing SAVE must leave SHARE intact until SHARE is explicitly released.
        assertTrue(shareFile.exists())
        assertArrayEquals(shareBytes, shareFile.readBytes())

        h.manager.releaseTransfer(shareId)
        assertFalse(shareFile.exists())
    }

    @Test
    fun sequenceOffsetAndSizeValidationRejectsCorruptStreams() {
        val h = newHarness(maxTransferBytes = 1024L, maxChunkBytes = 256)
        val encoder = Base64.getEncoder()

        try {
            h.manager.beginTransfer(TransferPurpose.SAVE, 0L)
            fail("Expected empty payload rejection")
        } catch (_: IllegalArgumentException) {}

        try {
            h.manager.beginTransfer(TransferPurpose.SAVE, 2048L)
            fail("Expected oversized total bytes rejection")
        } catch (_: IllegalArgumentException) {}

        val id = h.manager.beginTransfer(TransferPurpose.SAVE, 512L)
        val chunk0 = encoder.encodeToString(deterministicBytes(128))
        h.manager.appendBase64Chunk(id, 0, 0L, chunk0)

        // Duplicate chunkIndex
        try {
            h.manager.appendBase64Chunk(id, 0, 128L, chunk0)
            fail("Expected duplicate chunk index failure")
        } catch (ex: IllegalArgumentException) {
            assertTrue(ex.message!!.contains("Duplicate chunk index"))
        }

        // Out-of-order chunkIndex
        try {
            h.manager.appendBase64Chunk(id, 2, 128L, chunk0)
            fail("Expected out-of-order chunk index failure")
        } catch (ex: IllegalArgumentException) {
            assertTrue(ex.message!!.contains("Out-of-order chunk index"))
        }

        // Overlapping offset
        try {
            h.manager.appendBase64Chunk(id, 1, 64L, chunk0)
            fail("Expected overlapping offset failure")
        } catch (ex: IllegalArgumentException) {
            assertTrue(ex.message!!.contains("Overlapping chunk offset"))
        }

        // Missing gap offset
        try {
            h.manager.appendBase64Chunk(id, 1, 256L, chunk0)
            fail("Expected missing chunk offset failure")
        } catch (ex: IllegalArgumentException) {
            assertTrue(ex.message!!.contains("Missing chunk before offset"))
        }

        // Oversized single chunk (decoded bytes limit)
        try {
            h.manager.appendBase64Chunk(id, 1, 128L, encoder.encodeToString(deterministicBytes(300)))
            fail("Expected chunk size limit failure")
        } catch (ex: IllegalArgumentException) {
            assertTrue(ex.message!!.contains("exceeds maximum allowed chunk"))
        }

        // Pre-decode oversized base64 payload limit
        try {
            h.manager.appendBase64Chunk(id, 1, 128L, "A".repeat(600))
            fail("Expected encoded base64 length rejection")
        } catch (ex: IllegalArgumentException) {
            assertTrue(ex.message!!.contains("Encoded chunk size"))
        }

        // Whitespace-only base64 with MIME/Android decoder decodes to empty byte array -> rejected explicitly
        val mimeManager = StagedTransferManager(
            repository = h.repository,
            shareTempDir = h.shareTempDir,
            base64Decoder = { Base64.getMimeDecoder().decode(it) },
        )
        val mimeId = mimeManager.beginTransfer(TransferPurpose.SAVE, 128L)
        try {
            mimeManager.appendBase64Chunk(mimeId, 0, 0L, "   ")
            fail("Expected whitespace-only payload rejection")
        } catch (ex: IllegalArgumentException) {
            assertTrue(ex.message!!.contains("empty"))
        } finally {
            mimeManager.abortTransfer(mimeId)
        }

        // Incomplete finalization attempt
        try {
            h.manager.getVerifiedCompletedFile(id, TransferPurpose.SAVE)
            fail("Expected incomplete verification failure")
        } catch (ex: IllegalStateException) {
            assertTrue(ex.message!!.contains("incomplete"))
        }

        // Chunk exceeding declared total size
        try {
            h.manager.appendBase64Chunk(id, 1, 128L, encoder.encodeToString(deterministicBytes(200)))
            h.manager.appendBase64Chunk(id, 2, 328L, encoder.encodeToString(deterministicBytes(200)))
            fail("Expected overflow of declared total size")
        } catch (ex: IllegalArgumentException) {
            assertTrue(ex.message!!.contains("exceeds declared total size"))
        }

        // Purpose mismatch once completed
        h.manager.appendBase64Chunk(id, 2, 328L, encoder.encodeToString(deterministicBytes(184)))
        try {
            h.manager.getVerifiedCompletedFile(id, TransferPurpose.SHARE)
            fail("Expected transfer purpose mismatch")
        } catch (ex: IllegalStateException) {
            assertTrue(ex.message!!.contains("purpose mismatch"))
        }

        h.manager.abortTransfer(id)
    }

    @Test
    fun corruptBase64AndExplicitAbortDeleteStagingFile() {
        val h = newHarness()
        val id = h.manager.beginTransfer(TransferPurpose.SAVE, 100L)
        h.manager.appendBase64Chunk(id, 0, 0L, Base64.getEncoder().encodeToString(deterministicBytes(32)))
        assertEquals(1, h.stagingDir.listFiles()?.size ?: 0)

        try {
            h.manager.appendBase64Chunk(id, 1, 32L, "%%%not-valid-base64%%%")
            fail("Expected invalid base64 rejection")
        } catch (ex: IllegalArgumentException) {
            assertTrue(ex.message!!.contains("Invalid base64"))
        }

        assertFalse(h.manager.hasActiveSession(id))
        assertEquals(0, h.stagingDir.listFiles()?.size ?: 0)

        val abortId = h.manager.beginTransfer(TransferPurpose.SAVE, 100L)
        h.manager.appendBase64Chunk(abortId, 0, 0L, Base64.getEncoder().encodeToString(deterministicBytes(32)))
        assertEquals(1, h.stagingDir.listFiles()?.size ?: 0)
        h.manager.abortTransfer(abortId)
        assertFalse(h.manager.hasActiveSession(abortId))
        assertEquals(0, h.stagingDir.listFiles()?.size ?: 0)
    }

    @Test
    fun abortIncompleteOrUnsharedTransfersPreservesHandedOffSharesAndCleansStaleShareDirs() {
        val h = newHarness(shareMaxAgeMillis = 60_000L)
        val encoder = Base64.getEncoder()

        val incompleteSaveId = h.manager.beginTransfer(TransferPurpose.SAVE, 1024L)
        h.manager.appendBase64Chunk(incompleteSaveId, 0, 0L, encoder.encodeToString(deterministicBytes(256)))

        val unhandedShareId = h.manager.beginTransfer(TransferPurpose.SHARE, 512L, "pending.pdf")
        h.manager.appendBase64Chunk(unhandedShareId, 0, 0L, encoder.encodeToString(deterministicBytes(128)))

        val activeShareId = h.manager.beginTransfer(TransferPurpose.SHARE, 256L, "shared.pdf")
        h.manager.appendBase64Chunk(activeShareId, 0, 0L, encoder.encodeToString(deterministicBytes(256)))
        val handedOffShareFile = h.manager.markShareHandedOff(activeShareId)

        // Create an orphan stale directory from a previous process
        val orphanDir = File(h.shareTempDir, "orphan-old-session").apply { mkdirs() }
        val orphanFile = File(orphanDir, "old.pdf").apply { writeBytes(deterministicBytes(64)) }
        orphanDir.setLastModified(h.clock[0] - 120_000L)
        orphanFile.setLastModified(h.clock[0] - 120_000L)

        // Active unhanded share stays protected during cleanupStaleShareFiles
        val removedStale = h.manager.cleanupStaleShareFiles()
        assertEquals(1, removedStale)
        assertFalse(orphanDir.exists())
        assertTrue(handedOffShareFile.exists())
        assertTrue(h.manager.hasActiveSession(unhandedShareId))

        // Plugin destroy cleans incomplete SAVE and unshared SHARE, keeping already handed-off share target
        h.manager.abortIncompleteOrUnsharedTransfers()
        assertFalse(h.manager.hasActiveSession(incompleteSaveId))
        assertFalse(h.manager.hasActiveSession(unhandedShareId))
        assertEquals(0, h.stagingDir.listFiles()?.size ?: 0)
        assertTrue(handedOffShareFile.exists())

        // Once share TTL expires, stale cleanup removes the expired handed-off share dir too
        h.clock[0] += 120_000L
        handedOffShareFile.parentFile?.setLastModified(h.clock[0] - 120_000L)
        val removedExpired = h.manager.cleanupStaleShareFiles()
        assertEquals(1, removedExpired)
        assertFalse(handedOffShareFile.exists())
    }

    @Test
    fun delayedShareConsumerCanReadHandedOffFilePastResumeUntilTtlExpires() {
        val h = newHarness() // uses production 15-minute DEFAULT_SHARE_MAX_AGE_MILLIS
        val encoder = Base64.getEncoder()
        val payload = deterministicBytes(512 * 1024 + 77, seed = 88)

        val shareId = h.manager.beginTransfer(TransferPurpose.SHARE, payload.size.toLong(), "delayed-share.pdf")
        h.manager.appendBase64Chunk(shareId, 0, 0L, encoder.encodeToString(payload))

        // Simulate time passing during chunk upload before handoff; markShareHandedOff refreshes mtime & timestamp
        h.clock[0] += 5_000L
        val handedOffFile = h.manager.markShareHandedOff(shareId)
        val handoffTime = h.clock[0]
        assertTrue(handedOffFile.exists())

        // Even 120 seconds (well past old 15s timer) and 10 minutes later, repeated lifecycle sweeps keep the file intact
        for (elapsedMs in listOf(20_000L, 120_000L, 600_000L)) {
            h.clock[0] = handoffTime + elapsedMs
            val removed = h.manager.cleanupStaleShareFiles()
            assertEquals(0, removed)
            assertTrue("Expected handed-off share file to remain readable at +${elapsedMs}ms", handedOffFile.exists())
            assertArrayEquals(payload, handedOffFile.readBytes())
        }

        // Simulate another share starting 16 minutes after the first handoff (disk dir mtime stays at handoffTime)
        h.clock[0] = handoffTime + 16L * 60L * 1000L
        handedOffFile.setLastModified(handoffTime)
        handedOffFile.parentFile?.setLastModified(handoffTime)

        val secondShareId = h.manager.beginTransfer(TransferPurpose.SHARE, 64L, "second-share.pdf")
        h.manager.appendBase64Chunk(secondShareId, 0, 0L, encoder.encodeToString(deterministicBytes(64, seed = 3)))
        val secondFile = h.manager.markShareHandedOff(secondShareId)

        val reaped = h.manager.cleanupStaleShareFiles()
        assertEquals(1, reaped)
        assertFalse("Expired first share directory should be reaped after 15m TTL", handedOffFile.exists())
        assertTrue("Fresh second share must stay readable", secondFile.exists())

        h.manager.releaseTransfer(secondShareId)
    }

    @Test
    fun safHandoffPreservesFileAcrossRetryableFailureAndDeletesStagingAfterSuccess() {
        val h = newHarness()
        val payload = deterministicBytes(512 * 1024 + 99, seed = 73)
        val encoder = Base64.getEncoder()

        val id = h.manager.beginTransfer(TransferPurpose.SAVE, payload.size.toLong())
        h.manager.appendBase64Chunk(id, 0, 0L, encoder.encodeToString(payload))
        val stagedFile = h.manager.getVerifiedCompletedFile(id, TransferPurpose.SAVE)

        // First attempt fails at SAF destination -> transfer remains staged for safe retry
        h.gateway.failCopy = true
        val failedOutcome = h.repository.saveStagedPayload(
            stagedFile = stagedFile,
            requestedFileName = "output.pdf",
            mimeType = "application/pdf",
            replaceExisting = false,
        )
        assertTrue(failedOutcome is SafSaveOutcome.Failed)
        assertTrue(stagedFile.exists())
        assertTrue(h.manager.hasActiveSession(id))

        // Second attempt succeeds with renamed/resolved destination using same staged file
        h.gateway.failCopy = false
        val successOutcome = h.repository.saveStagedPayload(
            stagedFile = stagedFile,
            requestedFileName = "output.pdf",
            mimeType = "application/pdf",
            replaceExisting = false,
        )
        assertTrue(successOutcome is SafSaveOutcome.Success)
        val saved = successOutcome as SafSaveOutcome.Success
        assertArrayEquals(payload, h.gateway.files[saved.documentUriString])

        // Only after terminal completion does caller release the transfer staging file
        h.manager.releaseTransfer(id)
        assertFalse(stagedFile.exists())
        assertFalse(h.manager.hasActiveSession(id))
        assertEquals(0, h.stagingDir.listFiles()?.size ?: 0)
    }
}
