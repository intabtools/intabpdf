package org.intabtools.intabpdf.save

import android.content.Context
import android.util.Log
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.security.MessageDigest
import java.util.UUID

sealed class RecoveryMigrationResult {
    data class Ready(
        val activeDir: File,
        val legacyFallbackDir: File? = null,
        val migratedCount: Int = 0,
    ) : RecoveryMigrationResult()

    data class FailedPreservingLegacy(
        val activeDir: File,
        val legacyFallbackDir: File? = null,
        val errorMessage: String,
    ) : RecoveryMigrationResult()
}

/**
 * Resolves the Android recovery storage location under `noBackupFilesDir` and performs an
 * idempotent, SHA-256-verified migration from legacy `filesDir/saf_recovery_backups`.
 */
object SafRecoveryStorage {

    const val RECOVERY_DIR_NAME = "saf_recovery_backups"
    private const val TAG = "SafRecoveryStorage"
    private const val BUFFER_SIZE = 64 * 1024
    private val migrationLock = Any()

    fun legacyRecoveryDir(context: Context): File =
        File(context.applicationContext.filesDir, RECOVERY_DIR_NAME)

    fun noBackupRecoveryDir(context: Context): File =
        File(context.applicationContext.noBackupFilesDir, RECOVERY_DIR_NAME)

    fun resolveRecoveryDirectory(context: Context): RecoveryMigrationResult {
        val appContext = context.applicationContext
        return resolveRecoveryDirectory(
            filesDir = appContext.filesDir,
            noBackupFilesDir = appContext.noBackupFilesDir,
        )
    }

    fun resolveRecoveryDirectory(filesDir: File, noBackupFilesDir: File): RecoveryMigrationResult {
        val result = prepareRecoveryDirectory(
            legacyDir = File(filesDir, RECOVERY_DIR_NAME),
            targetDir = File(noBackupFilesDir, RECOVERY_DIR_NAME),
        )
        if (result is RecoveryMigrationResult.FailedPreservingLegacy) {
            runCatching {
                Log.w(TAG, "Recovery storage migration incomplete: ${result.errorMessage}")
            }
        }
        return result
    }

    /**
     * Pure JVM-testable migration from [legacyDir] to [targetDir].
     *
     * Verifies every copied payload via byte length and SHA-256 before writing the merged
     * destination index atomically, and only deletes legacy files once the destination store
     * has committed and verified cleanly.
     */
    fun prepareRecoveryDirectory(
        legacyDir: File,
        targetDir: File,
        copyFile: (File, File) -> Unit = ::copyFileWithSync,
        digestProvider: (File) -> ByteArray = ::computeSha256,
    ): RecoveryMigrationResult = synchronized(migrationLock) {
        if (!legacyDir.exists()) {
            return@synchronized RecoveryMigrationResult.Ready(activeDir = targetDir)
        }
        if (!legacyDir.isDirectory) {
            return@synchronized RecoveryMigrationResult.FailedPreservingLegacy(
                activeDir = legacyDir,
                errorMessage = "Legacy recovery path is not a directory.",
            )
        }

        val legacyEntries = legacyDir.listFiles()
            ?: return@synchronized RecoveryMigrationResult.FailedPreservingLegacy(
                activeDir = legacyDir,
                errorMessage = "Could not list legacy recovery directory.",
            )

        if (legacyEntries.isEmpty()) {
            legacyDir.delete()
            return@synchronized RecoveryMigrationResult.Ready(activeDir = targetDir)
        }

        val targetExistedBefore = targetDir.exists() && targetDir.isDirectory
        val existingTargetFiles = if (targetExistedBefore) targetDir.listFiles()?.toList().orEmpty() else emptyList()
        val targetHadCommittedIndex = existingTargetFiles.any {
            it.isFile && (
                it.name == SafRecoveryStore.INDEX_FILE_NAME ||
                    it.name == "${SafRecoveryStore.INDEX_FILE_NAME}.tmp" ||
                    it.name == "${SafRecoveryStore.INDEX_FILE_NAME}.bak"
                )
        }
        val legacyBinByName = legacyEntries
            .filter { it.isFile && it.name.startsWith("rec_") && it.name.endsWith(".bin") }
            .associateBy { it.name }
        val uncommittedDuplicateTargetFiles = ArrayList<File>()
        val targetHasUniqueUnindexedPayload = existingTargetFiles.any { file ->
            if (!file.isFile || !file.name.startsWith("rec_") || !file.name.endsWith(".bin")) {
                return@any false
            }
            val matchingLegacy = legacyBinByName[file.name] ?: return@any true
            val isDuplicateOfLegacy = file.length() == matchingLegacy.length() &&
                runCatching { digestProvider(file).contentEquals(digestProvider(matchingLegacy)) }.getOrDefault(false)
            if (isDuplicateOfLegacy && !targetHadCommittedIndex) {
                uncommittedDuplicateTargetFiles.add(file)
                false
            } else {
                !isDuplicateOfLegacy
            }
        }
        val existingTargetRecords = if (targetHadCommittedIndex || targetHasUniqueUnindexedPayload) {
            SafRecoveryStore(targetDir).listRecords()
        } else {
            emptyList()
        }
        val targetHasPriorData = targetHadCommittedIndex || targetHasUniqueUnindexedPayload

        val legacyStore = SafRecoveryStore(legacyDir)
        val legacyRecords = try {
            legacyStore.listRecords()
        } catch (ex: Throwable) {
            return@synchronized failureResult(
                legacyDir = legacyDir,
                targetDir = targetDir,
                targetHasPriorData = targetHasPriorData,
                errorMessage = "Failed to inspect legacy recovery index: ${ex.message ?: "I/O error"}",
            )
        }

        val legacyBinFiles = legacyEntries.filter {
            it.isFile && it.name.startsWith("rec_") && it.name.endsWith(".bin")
        }
        val legacyCorruptIndex = File(legacyDir, "${SafRecoveryStore.INDEX_FILE_NAME}.corrupt")

        // If legacyDir only held stale scratch files (.part / empty temp files) and zero records/payloads, clean up safely.
        if (legacyRecords.isEmpty() && legacyBinFiles.isEmpty() && !legacyCorruptIndex.exists()) {
            deleteLegacyRecoveryFiles(legacyDir, legacyEntries)
            return@synchronized RecoveryMigrationResult.Ready(activeDir = targetDir)
        }

        val newlyCopiedTargetFiles = ArrayList<File>()
        val createdTempFiles = ArrayList<File>()

        try {
            if (!targetDir.exists() && !targetDir.mkdirs()) {
                throw IOException("Could not create destination recovery directory ${targetDir.absolutePath}.")
            }
            if (!targetDir.isDirectory) {
                throw IOException("Destination recovery path is not a directory.")
            }

            val remappedFileNames = HashMap<String, String>()
            val claimedTargetFileNames = existingTargetRecords.mapTo(HashSet()) { it.backupFileName }

            for (srcFile in legacyBinFiles) {
                val srcHash = digestProvider(srcFile)
                val safeDefaultDest = SafRecoveryStore.resolveSafeDataFile(targetDir, srcFile.name)
                    ?: throw IOException("Rejected unsafe legacy recovery filename '${srcFile.name}'.")

                var targetFileName = srcFile.name
                var needsCopy = true

                if (safeDefaultDest.exists()) {
                    if (safeDefaultDest.isFile && safeDefaultDest.length() == srcFile.length()) {
                        val existingHash = digestProvider(safeDefaultDest)
                        if (existingHash.contentEquals(srcHash)) {
                            needsCopy = false
                        }
                    }
                    if (needsCopy) {
                        targetFileName = allocateUniqueRecoveryFileName(targetDir, claimedTargetFileNames)
                        remappedFileNames[srcFile.name] = targetFileName
                    }
                } else if (claimedTargetFileNames.contains(srcFile.name)) {
                    // Destination index already claims this filename for a missing/SAF-only record: never overwrite or attach payload to it.
                    targetFileName = allocateUniqueRecoveryFileName(targetDir, claimedTargetFileNames)
                    remappedFileNames[srcFile.name] = targetFileName
                }

                claimedTargetFileNames.add(targetFileName)

                if (needsCopy) {
                    val destFile = SafRecoveryStore.resolveSafeDataFile(targetDir, targetFileName)
                        ?: throw IOException("Invalid destination filename '$targetFileName'.")
                    val migTmp = File(targetDir, "$targetFileName.migtmp")
                    createdTempFiles.add(migTmp)
                    if (migTmp.exists()) {
                        migTmp.delete()
                    }

                    copyFile(srcFile, migTmp)

                    if (!migTmp.exists() || !migTmp.isFile || migTmp.length() != srcFile.length()) {
                        throw IOException("Copied size mismatch for '${srcFile.name}'.")
                    }
                    val copiedHash = digestProvider(migTmp)
                    if (!copiedHash.contentEquals(srcHash)) {
                        throw IOException("Copied content verification failed for '${srcFile.name}'.")
                    }

                    if (!migTmp.renameTo(destFile)) {
                        copyFile(migTmp, destFile)
                        if (!destFile.exists() || destFile.length() != srcFile.length() || !digestProvider(destFile).contentEquals(srcHash)) {
                            destFile.delete()
                            throw IOException("Failed to finalize verified copy for '${srcFile.name}'.")
                        }
                        migTmp.delete()
                    }
                    newlyCopiedTargetFiles.add(destFile)
                }
            }

            // Preserve any .corrupt diagnostic snapshot from legacyDir before deleting legacy files.
            if (legacyCorruptIndex.exists() && legacyCorruptIndex.isFile) {
                val targetCorrupt = File(targetDir, "${SafRecoveryStore.INDEX_FILE_NAME}.corrupt")
                if (!targetCorrupt.exists()) {
                    val corruptHash = digestProvider(legacyCorruptIndex)
                    val corruptTmp = File(targetDir, "${SafRecoveryStore.INDEX_FILE_NAME}.corrupt.migtmp")
                    createdTempFiles.add(corruptTmp)
                    copyFile(legacyCorruptIndex, corruptTmp)
                    if (!corruptTmp.exists() || corruptTmp.length() != legacyCorruptIndex.length() || !digestProvider(corruptTmp).contentEquals(corruptHash)) {
                        throw IOException("Failed to verify copied corrupt index snapshot.")
                    }
                    if (!corruptTmp.renameTo(targetCorrupt)) {
                        copyFile(corruptTmp, targetCorrupt)
                        corruptTmp.delete()
                    }
                    newlyCopiedTargetFiles.add(targetCorrupt)
                }
            }

            // Merge legacy records with existing destination records without overwriting valid newer entries.
            val merged = mergeRecoveryRecords(
                targetDir = targetDir,
                existingTargetRecords = existingTargetRecords,
                legacyRecords = legacyRecords,
                remappedFileNames = remappedFileNames,
            )

            if (merged.isNotEmpty()) {
                val targetStore = SafRecoveryStore(targetDir)
                targetStore.replaceAllRecords(merged)

                val verifiedTargetIndex = File(targetDir, SafRecoveryStore.INDEX_FILE_NAME)
                if (!verifiedTargetIndex.exists() || !verifiedTargetIndex.isFile) {
                    throw IOException("Destination recovery index was not persisted.")
                }
                val reloaded = targetStore.listRecords()
                if (reloaded.size < merged.size) {
                    throw IOException("Destination recovery index verification count mismatch.")
                }
            }

            // Destination payloads and index are verified on disk; now remove legacy copies safely.
            deleteLegacyRecoveryFiles(legacyDir, legacyDir.listFiles() ?: emptyArray())

            return@synchronized RecoveryMigrationResult.Ready(
                activeDir = targetDir,
                migratedCount = legacyRecords.size,
            )
        } catch (ex: Throwable) {
            for (tmp in createdTempFiles) {
                runCatching { if (tmp.exists()) tmp.delete() }
            }
            if (!targetHasPriorData) {
                for (copied in newlyCopiedTargetFiles) {
                    runCatching { if (copied.exists()) copied.delete() }
                }
                for (dup in uncommittedDuplicateTargetFiles) {
                    runCatching { if (dup.exists()) dup.delete() }
                }
                if (!targetExistedBefore && targetDir.exists() && (targetDir.listFiles()?.isEmpty() == true)) {
                    runCatching { targetDir.delete() }
                }
            }
            return@synchronized failureResult(
                legacyDir = legacyDir,
                targetDir = targetDir,
                targetHasPriorData = targetHasPriorData,
                errorMessage = ex.message ?: "Recovery migration failed.",
            )
        }
    }

    private fun failureResult(
        legacyDir: File,
        targetDir: File,
        targetHasPriorData: Boolean,
        errorMessage: String,
    ): RecoveryMigrationResult.FailedPreservingLegacy =
        if (targetHasPriorData) {
            RecoveryMigrationResult.FailedPreservingLegacy(
                activeDir = targetDir,
                legacyFallbackDir = legacyDir,
                errorMessage = errorMessage,
            )
        } else {
            RecoveryMigrationResult.FailedPreservingLegacy(
                activeDir = legacyDir,
                legacyFallbackDir = null,
                errorMessage = errorMessage,
            )
        }

    private fun mergeRecoveryRecords(
        targetDir: File,
        existingTargetRecords: List<RecoveryBackupRecord>,
        legacyRecords: List<RecoveryBackupRecord>,
        remappedFileNames: Map<String, String>,
    ): List<RecoveryBackupRecord> {
        val merged = existingTargetRecords.toMutableList()
        val usedIds = merged.mapTo(HashSet()) { it.recoveryId }
        val claimedFiles = merged.mapTo(HashSet()) { it.backupFileName }

        for (rawLegacy in legacyRecords) {
            val mappedFileName = remappedFileNames[rawLegacy.backupFileName] ?: rawLegacy.backupFileName
            val candidate = if (mappedFileName != rawLegacy.backupFileName) {
                rawLegacy.copy(backupFileName = mappedFileName)
            } else {
                rawLegacy
            }

            val existingIdxByFile = merged.indexOfFirst { it.backupFileName == candidate.backupFileName }
            if (existingIdxByFile >= 0 && remappedFileNames[rawLegacy.backupFileName] == null) {
                val existing = merged[existingIdxByFile]
                val fileExistsInTarget = File(targetDir, candidate.backupFileName).isFile
                val sameLogicalMetadata =
                    existing.recoveryId == candidate.recoveryId &&
                        existing.originalFileName == candidate.originalFileName &&
                        existing.createdAtMillis == candidate.createdAtMillis &&
                        existing.sizeBytes == candidate.sizeBytes

                if (fileExistsInTarget || sameLogicalMetadata) {
                    // Same payload file already present (e.g. from interrupted prior attempt): upgrade orphan metadata if needed, otherwise keep newer target record.
                    if (existing.failureKind == RecoveryFailureKind.ORPHANED_BACKUP &&
                        candidate.failureKind != RecoveryFailureKind.ORPHANED_BACKUP
                    ) {
                        val upgradedId = if (candidate.recoveryId == existing.recoveryId || !usedIds.contains(candidate.recoveryId)) {
                            usedIds.remove(existing.recoveryId)
                            usedIds.add(candidate.recoveryId)
                            candidate.recoveryId
                        } else {
                            existing.recoveryId
                        }
                        merged[existingIdxByFile] = candidate.copy(recoveryId = upgradedId)
                    }
                    continue
                }

                // Missing-file collision between two distinct records claiming the same backupFileName: keep both distinct without fabricating payloads.
                val uniqueMissingName = allocateUniqueRecoveryFileName(targetDir, claimedFiles)
                claimedFiles.add(uniqueMissingName)
                val finalId = if (usedIds.contains(candidate.recoveryId)) {
                    allocateUniqueRecoveryId(candidate.recoveryId, usedIds)
                } else {
                    candidate.recoveryId
                }
                usedIds.add(finalId)
                merged.add(candidate.copy(recoveryId = finalId, backupFileName = uniqueMissingName))
                continue
            }

            val existingIdxById = merged.indexOfFirst { it.recoveryId == candidate.recoveryId }
            if (existingIdxById >= 0) {
                val existing = merged[existingIdxById]
                val sameLogicalMetadata =
                    existing.backupFileName == candidate.backupFileName &&
                        existing.originalFileName == candidate.originalFileName &&
                        existing.createdAtMillis == candidate.createdAtMillis &&
                        existing.sizeBytes == candidate.sizeBytes
                if (sameLogicalMetadata) {
                    continue
                }
                // ID collision with a distinct newer target record: preserve both by assigning a unique migrated ID.
                val uniqueId = allocateUniqueRecoveryId(candidate.recoveryId, usedIds)
                usedIds.add(uniqueId)
                claimedFiles.add(candidate.backupFileName)
                merged.add(candidate.copy(recoveryId = uniqueId))
            } else {
                usedIds.add(candidate.recoveryId)
                claimedFiles.add(candidate.backupFileName)
                merged.add(candidate)
            }
        }

        return merged
    }

    private fun allocateUniqueRecoveryFileName(
        targetDir: File,
        claimedFileNames: Set<String> = emptySet(),
    ): String {
        while (true) {
            val candidate = "rec_mig_${UUID.randomUUID()}.bin"
            if (!claimedFileNames.contains(candidate) && !File(targetDir, candidate).exists()) {
                return candidate
            }
        }
    }

    private fun allocateUniqueRecoveryId(baseId: String, usedIds: Set<String>): String {
        var candidate = "${baseId}_migrated"
        var suffix = 2
        while (usedIds.contains(candidate)) {
            candidate = "${baseId}_migrated_$suffix"
            suffix++
        }
        return candidate
    }

    private fun deleteLegacyRecoveryFiles(legacyDir: File, entries: Array<File>) {
        for (entry in entries) {
            if (!entry.isFile) continue
            val name = entry.name
            val isLegacyRecoveryArtifact =
                (name.startsWith("rec_") && (name.endsWith(".bin") || name.endsWith(".bin.part"))) ||
                    name == SafRecoveryStore.INDEX_FILE_NAME ||
                    name == "${SafRecoveryStore.INDEX_FILE_NAME}.tmp" ||
                    name == "${SafRecoveryStore.INDEX_FILE_NAME}.bak" ||
                    name == "${SafRecoveryStore.INDEX_FILE_NAME}.bak.tmp" ||
                    name == "${SafRecoveryStore.INDEX_FILE_NAME}.corrupt" ||
                    name.endsWith(".part")
            if (isLegacyRecoveryArtifact) {
                entry.delete()
            }
        }
        if (legacyDir.listFiles()?.isEmpty() == true) {
            legacyDir.delete()
        }
    }

    fun copyFileWithSync(src: File, dst: File) {
        FileInputStream(src).use { input ->
            FileOutputStream(dst, false).use { output ->
                val buf = ByteArray(BUFFER_SIZE)
                while (true) {
                    val read = input.read(buf)
                    if (read <= 0) break
                    output.write(buf, 0, read)
                }
                output.flush()
                output.fd.sync()
            }
        }
    }

    fun computeSha256(file: File): ByteArray {
        val digest = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { input ->
            val buf = ByteArray(BUFFER_SIZE)
            while (true) {
                val read = input.read(buf)
                if (read <= 0) break
                digest.update(buf, 0, read)
            }
        }
        return digest.digest()
    }
}
