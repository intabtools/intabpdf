package org.intabtools.intabpdf.save

import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

enum class TransferPurpose {
    SAVE,
    SHARE,
}

data class StagedTransferProgress(
    val transferId: String,
    val bytesReceived: Long,
    val nextChunkIndex: Int,
)

/**
 * Coordinates chunked incremental staging of JS-generated binary payloads into private
 * app cache files without assembling full-document Base64 strings or ByteArrays on the JVM heap.
 */
class StagedTransferManager(
    private val repository: SafSaveRepository,
    private val shareTempDir: File,
    private val base64Decoder: (String) -> ByteArray,
    private val clockMillis: () -> Long = { System.currentTimeMillis() },
    private val maxTransferBytes: Long = DEFAULT_MAX_TRANSFER_BYTES,
    private val maxChunkBytes: Int = DEFAULT_MAX_CHUNK_BYTES,
    private val shareMaxAgeMillis: Long = DEFAULT_SHARE_MAX_AGE_MILLIS,
) {
    private class TransferSession(
        val transferId: String,
        val purpose: TransferPurpose,
        val file: File,
        val shareSessionDir: File?,
        val expectedTotalBytes: Long,
        var nextChunkIndex: Int = 0,
        var bytesReceived: Long = 0L,
        var completed: Boolean = false,
        var handedOffToShare: Boolean = false,
        var failed: Boolean = false,
        var aborted: Boolean = false,
        var lastUpdatedMillis: Long,
    ) {
        val lock = Any()
    }

    private val sessions = ConcurrentHashMap<String, TransferSession>()

    fun beginTransfer(
        purpose: TransferPurpose,
        expectedTotalBytes: Long,
        targetFileName: String? = null,
    ): String {
        if (expectedTotalBytes <= 0L) {
            throw IllegalArgumentException("File payload must be non-empty.")
        }
        if (expectedTotalBytes > maxTransferBytes) {
            throw IllegalArgumentException(
                "File size ($expectedTotalBytes bytes) exceeds native transfer limit ($maxTransferBytes bytes).",
            )
        }

        val transferId = UUID.randomUUID().toString()
        val now = clockMillis()

        val (stagedFile, shareDir) = when (purpose) {
            TransferPurpose.SAVE -> repository.allocateStagingFile() to null
            TransferPurpose.SHARE -> allocateShareTarget(transferId, targetFileName)
        }

        val session = TransferSession(
            transferId = transferId,
            purpose = purpose,
            file = stagedFile,
            shareSessionDir = shareDir,
            expectedTotalBytes = expectedTotalBytes,
            lastUpdatedMillis = now,
        )
        sessions[transferId] = session
        return transferId
    }

    fun appendBase64Chunk(
        transferId: String,
        chunkIndex: Int,
        offset: Long,
        base64Chunk: String,
    ): StagedTransferProgress {
        if (base64Chunk.isEmpty()) {
            throw IllegalArgumentException("Chunk payload is empty.")
        }
        val session = sessions[transferId]
            ?: throw IllegalStateException("Transfer session not found or already closed.")
        val maxBase64Chars = ((maxChunkBytes.toLong() + 2L) / 3L) * 4L + (maxChunkBytes.toLong() / 8L) + 64L
        if (base64Chunk.length.toLong() > maxBase64Chars) {
            throw IllegalArgumentException(
                "Encoded chunk size (${base64Chunk.length} chars) exceeds maximum allowed chunk.",
            )
        }
        synchronized(session.lock) {
            if (session.aborted) {
                throw IllegalStateException("Transfer was cancelled.")
            }
            if (session.failed) {
                throw IllegalStateException("Transfer failed and cannot accept more chunks.")
            }
            if (session.completed) {
                throw IllegalStateException("Transfer is already finalized.")
            }
        }
        val decoded = try {
            base64Decoder(base64Chunk)
        } catch (ex: IllegalArgumentException) {
            abortTransfer(transferId)
            throw IllegalArgumentException("Invalid base64 chunk payload.", ex)
        }
        if (decoded.isEmpty()) {
            throw IllegalArgumentException("Chunk payload is empty.")
        }
        return appendChunk(transferId, chunkIndex, offset, decoded)
    }

    fun appendChunk(
        transferId: String,
        chunkIndex: Int,
        offset: Long,
        decodedChunk: ByteArray,
    ): StagedTransferProgress {
        val session = sessions[transferId]
            ?: throw IllegalStateException("Transfer session not found or already closed.")

        synchronized(session.lock) {
            if (session.aborted) {
                throw IllegalStateException("Transfer was cancelled.")
            }
            if (session.failed) {
                throw IllegalStateException("Transfer failed and cannot accept more chunks.")
            }
            if (session.completed) {
                throw IllegalStateException("Transfer is already finalized.")
            }
            if (chunkIndex < session.nextChunkIndex) {
                throw IllegalArgumentException(
                    "Duplicate chunk index $chunkIndex; expected ${session.nextChunkIndex}.",
                )
            }
            if (chunkIndex > session.nextChunkIndex) {
                throw IllegalArgumentException(
                    "Out-of-order chunk index $chunkIndex; expected ${session.nextChunkIndex}.",
                )
            }
            if (offset < session.bytesReceived) {
                throw IllegalArgumentException(
                    "Overlapping chunk offset $offset; expected ${session.bytesReceived}.",
                )
            }
            if (offset > session.bytesReceived) {
                throw IllegalArgumentException(
                    "Missing chunk before offset $offset; expected ${session.bytesReceived}.",
                )
            }
            if (decodedChunk.isEmpty()) {
                throw IllegalArgumentException("Chunk payload is empty.")
            }
            if (decodedChunk.size > maxChunkBytes) {
                throw IllegalArgumentException(
                    "Chunk size (${decodedChunk.size} bytes) exceeds maximum allowed chunk ($maxChunkBytes bytes).",
                )
            }
            val nextTotal = session.bytesReceived + decodedChunk.size.toLong()
            if (nextTotal > session.expectedTotalBytes) {
                throw IllegalArgumentException(
                    "Chunk exceeds declared total size (${session.expectedTotalBytes} bytes).",
                )
            }

            try {
                FileOutputStream(session.file, true).use { out ->
                    out.write(decodedChunk)
                    out.flush()
                }
            } catch (ex: Throwable) {
                session.failed = true
                deleteSessionFilesLocked(session)
                sessions.remove(transferId, session)
                throw ex
            }

            session.nextChunkIndex += 1
            session.bytesReceived = nextTotal
            session.lastUpdatedMillis = clockMillis()
            return StagedTransferProgress(
                transferId = transferId,
                bytesReceived = session.bytesReceived,
                nextChunkIndex = session.nextChunkIndex,
            )
        }
    }

    fun getVerifiedCompletedFile(transferId: String, expectedPurpose: TransferPurpose): File {
        val session = sessions[transferId]
            ?: throw IllegalStateException("Transfer session not found or already closed.")

        synchronized(session.lock) {
            if (session.purpose != expectedPurpose) {
                throw IllegalStateException("Transfer session purpose mismatch.")
            }
            if (session.aborted) {
                throw IllegalStateException("Transfer was cancelled.")
            }
            if (session.failed) {
                throw IllegalStateException("Transfer failed prior to completion.")
            }
            if (session.bytesReceived != session.expectedTotalBytes) {
                throw IllegalStateException(
                    "Transfer is incomplete (${session.bytesReceived} of ${session.expectedTotalBytes} bytes received).",
                )
            }
            if (!session.file.exists() || !session.file.isFile || session.file.length() != session.expectedTotalBytes) {
                throw IllegalStateException("Staged transfer file verification failed.")
            }
            session.completed = true
            return session.file
        }
    }

    fun markShareHandedOff(transferId: String): File {
        val session = sessions[transferId]
            ?: throw IllegalStateException("Share transfer session not found.")
        synchronized(session.lock) {
            val verified = getVerifiedCompletedFile(transferId, TransferPurpose.SHARE)
            val now = clockMillis()
            session.handedOffToShare = true
            session.lastUpdatedMillis = now
            verified.setLastModified(now)
            session.shareSessionDir?.setLastModified(now)
            return verified
        }
    }

    fun releaseTransfer(transferId: String?) {
        if (transferId.isNullOrBlank()) return
        val session = sessions.remove(transferId) ?: return
        synchronized(session.lock) {
            session.aborted = true
            deleteSessionFilesLocked(session)
        }
    }

    fun abortTransfer(transferId: String?) {
        releaseTransfer(transferId)
    }

    fun abortIncompleteOrUnsharedTransfers() {
        for (transferId in sessions.keys.toList()) {
            val session = sessions[transferId] ?: continue
            val shouldRelease = synchronized(session.lock) {
                !(session.purpose == TransferPurpose.SHARE && session.handedOffToShare)
            }
            if (shouldRelease) {
                releaseTransfer(transferId)
            }
        }
    }

    fun cleanupStaleShareFiles(maxAgeMillis: Long = shareMaxAgeMillis): Int {
        var removed = 0
        if (!shareTempDir.exists() || !shareTempDir.isDirectory) {
            return 0
        }
        val activeIncompleteShareDirs = HashSet<String>()
        val cutoff = clockMillis() - maxAgeMillis
        for ((id, session) in sessions.entries.toList()) {
            val shouldKeep = synchronized(session.lock) {
                if (session.purpose != TransferPurpose.SHARE) {
                    false
                } else if (!session.handedOffToShare) {
                    true
                } else {
                    session.lastUpdatedMillis > cutoff
                }
            }
            if (shouldKeep) {
                session.shareSessionDir?.let { activeIncompleteShareDirs.add(it.absolutePath) }
            } else if (session.purpose == TransferPurpose.SHARE && session.handedOffToShare) {
                sessions.remove(id, session)
            }
        }
        val children = shareTempDir.listFiles() ?: return 0
        for (entry in children) {
            if (activeIncompleteShareDirs.contains(entry.absolutePath)) continue
            if (entry.lastModified() > cutoff) continue
            if (deleteRecursively(entry)) {
                removed++
            }
        }
        return removed
    }

    fun hasActiveSession(transferId: String): Boolean = sessions.containsKey(transferId)

    fun isTransferPurpose(transferId: String, expectedPurpose: TransferPurpose): Boolean =
        sessions[transferId]?.purpose == expectedPurpose

    private fun allocateShareTarget(transferId: String, targetFileName: String?): Pair<File, File> {
        if (!shareTempDir.exists()) {
            shareTempDir.mkdirs()
        }
        val sessionDir = File(shareTempDir, transferId)
        if (!sessionDir.exists()) {
            sessionDir.mkdirs()
        }
        val safeName = SafDocumentRules.sanitizeTargetFileName(targetFileName ?: "document.pdf")
        val targetFile = File(sessionDir, safeName)
        val canonicalBase = shareTempDir.canonicalPath
        val canonicalTarget = targetFile.canonicalPath
        if (!canonicalTarget.startsWith(canonicalBase + File.separator)) {
            sessionDir.deleteRecursively()
            throw SecurityException("Invalid share target path.")
        }
        return targetFile to sessionDir
    }

    private fun deleteSessionFilesLocked(session: TransferSession) {
        when (session.purpose) {
            TransferPurpose.SAVE -> repository.releaseStagedFile(session.file)
            TransferPurpose.SHARE -> {
                val dir = session.shareSessionDir
                if (dir != null) {
                    deleteRecursively(dir)
                } else if (session.file.exists()) {
                    session.file.delete()
                }
            }
        }
    }

    private fun deleteRecursively(file: File): Boolean {
        if (file.isDirectory) {
            file.listFiles()?.forEach { child -> deleteRecursively(child) }
        }
        return !file.exists() || file.delete()
    }

    companion object {
        const val DEFAULT_CHUNK_BYTES = 1024 * 1024 // 1 MiB
        const val DEFAULT_MAX_CHUNK_BYTES = 4 * 1024 * 1024 // 4 MiB
        const val DEFAULT_MAX_TRANSFER_BYTES = 600L * 1024L * 1024L // 600 MiB
        const val DEFAULT_SHARE_MAX_AGE_MILLIS = 15L * 60L * 1000L // 15 minutes
    }
}
