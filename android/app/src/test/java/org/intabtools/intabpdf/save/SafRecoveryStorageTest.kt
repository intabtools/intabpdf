package org.intabtools.intabpdf.save

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.w3c.dom.Element
import java.io.File
import java.io.IOException
import java.util.concurrent.atomic.AtomicInteger
import javax.xml.parsers.DocumentBuilderFactory

class SafRecoveryStorageTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private class NoOpDestinationStorage : SafDestinationStorage {
        override fun load(): PersistedSafDestination? = null
        override fun save(destination: PersistedSafDestination) {}
        override fun clear() {}
    }

    private class RecordingSafGateway : SafTreeGateway {
        val exportedFiles = LinkedHashMap<String, ByteArray>()

        override fun hasPersistedReadWritePermission(treeUriString: String): Boolean = false
        override fun hasAnyPersistedPermission(treeUriString: String): Boolean = false
        override fun releasePersistedPermissionBestEffort(treeUriString: String) {}
        override fun getTreeRootDocumentId(treeUriString: String): String = ""
        override fun buildDocumentUriUsingTree(treeUriString: String, documentId: String): String = ""
        override fun queryDocumentMetadata(documentUriString: String): SafChildEntry? {
            val bytes = exportedFiles[documentUriString] ?: return null
            return SafChildEntry(
                documentId = documentUriString,
                displayName = documentUriString.substringAfterLast('/'),
                mimeType = "application/pdf",
                flags = 0,
                sizeBytes = bytes.size.toLong(),
                uriString = documentUriString,
            )
        }
        override fun listChildren(treeUriString: String, folderDocumentId: String): List<SafChildEntry> = emptyList()
        override fun createDirectory(folderUriString: String, name: String): SafChildEntry? = null
        override fun createDocument(folderUriString: String, mimeType: String, displayName: String): SafChildEntry? = null
        override fun renameDocument(treeUriString: String, folderDocumentId: String, documentUriString: String, newDisplayName: String): SafChildEntry? = null
        override fun deleteDocument(documentUriString: String): Boolean = exportedFiles.remove(documentUriString) != null
        override fun copyLocalFileToDocument(localFile: File, destUriString: String, strictTruncate: Boolean): Long {
            val bytes = localFile.readBytes()
            exportedFiles[destUriString] = bytes
            return bytes.size.toLong()
        }
        override fun copyDocumentToLocalFile(sourceUriString: String, localFile: File): Long = 0L
        override fun measureDocumentByteSize(documentUriString: String): Long? =
            exportedFiles[documentUriString]?.size?.toLong()
    }

    private fun makeRecord(
        recoveryId: String,
        backupFileName: String = "$recoveryId.bin",
        originalFileName: String = "$recoveryId.pdf",
        createdAtMillis: Long = 1_700_000_000_000L,
        sizeBytes: Long = 0L,
        status: RecoveryBackupStatus = RecoveryBackupStatus.PENDING_ACTION,
        failureKind: RecoveryFailureKind = RecoveryFailureKind.REPLACE_WRITE_AND_RESTORE_FAILED,
        safBackupDocumentName: String? = null,
        safBackupUriString: String? = null,
        safTreeUriString: String? = null,
    ): RecoveryBackupRecord = RecoveryBackupRecord(
        recoveryId = recoveryId,
        backupFileName = backupFileName,
        originalFileName = originalFileName,
        mimeType = "application/pdf",
        attemptedDestination = "Documents/InTabPDF",
        explanation = "Preserved recovery copy for $originalFileName.",
        failureKind = failureKind,
        createdAtMillis = createdAtMillis,
        sizeBytes = sizeBytes,
        status = status,
        safBackupDocumentName = safBackupDocumentName,
        safBackupUriString = safBackupUriString,
        safTreeUriString = safTreeUriString,
    )

    @Test
    fun migratesMultipleRecoveryPdfsAndIndexRecordsToNoBackupDir() {
        val legacyDir = tempFolder.newFolder("files", SafRecoveryStorage.RECOVERY_DIR_NAME)
        val targetDir = File(tempFolder.newFolder("no_backup"), SafRecoveryStorage.RECOVERY_DIR_NAME)

        val pdfOneBytes = "%PDF-1.7\nFirst confidential document payload".toByteArray()
        val pdfTwoBytes = "%PDF-1.7\nSecond confidential document payload with more data".toByteArray()
        File(legacyDir, "rec_one.bin").writeBytes(pdfOneBytes)
        File(legacyDir, "rec_two.bin").writeBytes(pdfTwoBytes)

        val legacyStore = SafRecoveryStore(legacyDir)
        legacyStore.upsertRecord(
            makeRecord(
                recoveryId = "rec_one",
                originalFileName = "tax_return_2025.pdf",
                createdAtMillis = 1000L,
                sizeBytes = pdfOneBytes.size.toLong(),
            ),
        )
        legacyStore.upsertRecord(
            makeRecord(
                recoveryId = "rec_two",
                originalFileName = "passport_scan.pdf",
                createdAtMillis = 2000L,
                sizeBytes = pdfTwoBytes.size.toLong(),
                status = RecoveryBackupStatus.EXPORTED_AWAITING_CONFIRMATION,
            ),
        )

        val result = SafRecoveryStorage.prepareRecoveryDirectory(legacyDir, targetDir)
        assertTrue(result is RecoveryMigrationResult.Ready)
        assertEquals(targetDir, (result as RecoveryMigrationResult.Ready).activeDir)
        assertEquals(2, result.migratedCount)

        // Legacy directory and files are cleaned up after verified commit
        assertFalse(legacyDir.exists())

        // Payloads match byte-for-byte
        assertArrayEquals(pdfOneBytes, File(targetDir, "rec_one.bin").readBytes())
        assertArrayEquals(pdfTwoBytes, File(targetDir, "rec_two.bin").readBytes())

        // Index records and associations preserved
        val targetRecords = SafRecoveryStore(targetDir).listRecords()
        assertEquals(2, targetRecords.size)
        val recTwo = targetRecords.first { it.recoveryId == "rec_two" }
        assertEquals("passport_scan.pdf", recTwo.originalFileName)
        assertEquals(RecoveryBackupStatus.EXPORTED_AWAITING_CONFIRMATION, recTwo.status)
        assertTrue(recTwo.backupAvailable)
        val recOne = targetRecords.first { it.recoveryId == "rec_one" }
        assertEquals("tax_return_2025.pdf", recOne.originalFileName)
        assertTrue(recOne.backupAvailable)
    }

    @Test
    fun interruptedMigrationPreservesLegacyDataAndCompletesIdempotentlyOnRetry() {
        val legacyDir = tempFolder.newFolder("files_retry", SafRecoveryStorage.RECOVERY_DIR_NAME)
        val targetDir = File(tempFolder.newFolder("no_backup_retry"), SafRecoveryStorage.RECOVERY_DIR_NAME)

        val bytesA = "%PDF-1.7\nAlpha".toByteArray()
        val bytesB = "%PDF-1.7\nBeta".toByteArray()
        File(legacyDir, "rec_a.bin").writeBytes(bytesA)
        File(legacyDir, "rec_b.bin").writeBytes(bytesB)
        val legacyStore = SafRecoveryStore(legacyDir)
        legacyStore.upsertRecord(makeRecord("rec_a", originalFileName = "alpha.pdf", sizeBytes = bytesA.size.toLong()))
        legacyStore.upsertRecord(makeRecord("rec_b", originalFileName = "beta.pdf", sizeBytes = bytesB.size.toLong()))

        // Simulate failure on the 2nd payload copy (and also simulate a leftover .migtmp from an abrupt crash)
        val copyCalls = AtomicInteger(0)
        val firstAttempt = SafRecoveryStorage.prepareRecoveryDirectory(
            legacyDir = legacyDir,
            targetDir = targetDir,
            copyFile = { src, dst ->
                if (copyCalls.incrementAndGet() == 2) {
                    dst.writeBytes(byteArrayOf(1, 2, 3)) // partial write before crash
                    throw IOException("Simulated I/O interruption")
                }
                SafRecoveryStorage.copyFileWithSync(src, dst)
            },
        )

        assertTrue(firstAttempt is RecoveryMigrationResult.FailedPreservingLegacy)
        assertEquals(legacyDir, (firstAttempt as RecoveryMigrationResult.FailedPreservingLegacy).activeDir)
        assertTrue(File(legacyDir, "rec_a.bin").exists())
        assertTrue(File(legacyDir, "rec_b.bin").exists())
        assertTrue(File(legacyDir, SafRecoveryStore.INDEX_FILE_NAME).exists())

        // Also place a stale pre-existing identical copy + stray .migtmp in targetDir to emulate crash mid-flight
        targetDir.mkdirs()
        SafRecoveryStorage.copyFileWithSync(File(legacyDir, "rec_a.bin"), File(targetDir, "rec_a.bin"))
        File(targetDir, "rec_b.bin.migtmp").writeBytes(byteArrayOf(9, 9))

        // Retry without fault
        val retry = SafRecoveryStorage.prepareRecoveryDirectory(legacyDir, targetDir)
        assertTrue(retry is RecoveryMigrationResult.Ready)
        assertEquals(targetDir, (retry as RecoveryMigrationResult.Ready).activeDir)
        assertFalse(legacyDir.exists())
        assertFalse(File(targetDir, "rec_b.bin.migtmp").exists())
        assertArrayEquals(bytesA, File(targetDir, "rec_a.bin").readBytes())
        assertArrayEquals(bytesB, File(targetDir, "rec_b.bin").readBytes())

        val records = SafRecoveryStore(targetDir).listRecords()
        assertEquals(2, records.size)
        assertEquals(setOf("rec_a", "rec_b"), records.map { it.recoveryId }.toSet())
    }

    @Test
    fun copyVerificationFailureLeavesLegacySourceIntactAndPreservesLegacyAccess() {
        val legacyDir = tempFolder.newFolder("files_verify_fail", SafRecoveryStorage.RECOVERY_DIR_NAME)
        val targetDir = File(tempFolder.newFolder("no_backup_verify_fail"), SafRecoveryStorage.RECOVERY_DIR_NAME)

        val payload = "%PDF-1.7\nImportant Contract".toByteArray()
        File(legacyDir, "rec_contract.bin").writeBytes(payload)
        SafRecoveryStore(legacyDir).upsertRecord(
            makeRecord("rec_contract", originalFileName = "contract.pdf", sizeBytes = payload.size.toLong()),
        )

        // Inject same-length bit-flip corruption so length alone would pass, catching via SHA-256 verification
        val result = SafRecoveryStorage.prepareRecoveryDirectory(
            legacyDir = legacyDir,
            targetDir = targetDir,
            copyFile = { src, dst ->
                val corrupted = src.readBytes()
                corrupted[0] = (corrupted[0].toInt() xor 0x01).toByte()
                dst.writeBytes(corrupted)
            },
        )

        assertTrue(result is RecoveryMigrationResult.FailedPreservingLegacy)
        val failure = result as RecoveryMigrationResult.FailedPreservingLegacy
        assertEquals(legacyDir, failure.activeDir)

        // Legacy data must remain completely intact and accessible
        assertArrayEquals(payload, File(legacyDir, "rec_contract.bin").readBytes())
        val accessible = SafRecoveryStore(failure.activeDir).listRecords()
        assertEquals(1, accessible.size)
        assertEquals("contract.pdf", accessible[0].originalFileName)

        // Failed partial temp files in targetDir must be cleaned up
        assertFalse(File(targetDir, "rec_contract.bin.migtmp").exists())
        assertFalse(File(targetDir, "rec_contract.bin").exists())
    }

    @Test
    fun handlesExistingDestinationFilesAndIdCollisionsWithoutOverwritingNewerData() {
        val legacyDir = tempFolder.newFolder("files_collision", SafRecoveryStorage.RECOVERY_DIR_NAME)
        val targetDir = tempFolder.newFolder("no_backup_collision", SafRecoveryStorage.RECOVERY_DIR_NAME)

        val newerTargetBytes = "%PDF-1.7\nNewer destination payload".toByteArray()
        val olderLegacyBytes = "%PDF-1.7\nOlder legacy payload".toByteArray()

        File(targetDir, "rec_dup.bin").writeBytes(newerTargetBytes)
        SafRecoveryStore(targetDir).upsertRecord(
            makeRecord(
                recoveryId = "rec_dup",
                originalFileName = "newer_report.pdf",
                createdAtMillis = 5000L,
                sizeBytes = newerTargetBytes.size.toLong(),
            ),
        )

        File(legacyDir, "rec_dup.bin").writeBytes(olderLegacyBytes)
        SafRecoveryStore(legacyDir).upsertRecord(
            makeRecord(
                recoveryId = "rec_dup",
                originalFileName = "older_report.pdf",
                createdAtMillis = 1000L,
                sizeBytes = olderLegacyBytes.size.toLong(),
            ),
        )

        val result = SafRecoveryStorage.prepareRecoveryDirectory(legacyDir, targetDir)
        assertTrue(result is RecoveryMigrationResult.Ready)
        assertFalse(legacyDir.exists())

        // Newer target payload and metadata must remain untouched
        assertArrayEquals(newerTargetBytes, File(targetDir, "rec_dup.bin").readBytes())
        val records = SafRecoveryStore(targetDir).listRecords()
        assertEquals(2, records.size)

        val newerRecord = records.first { it.recoveryId == "rec_dup" }
        assertEquals("newer_report.pdf", newerRecord.originalFileName)
        assertEquals("rec_dup.bin", newerRecord.backupFileName)

        val migratedRecord = records.first { it.recoveryId != "rec_dup" }
        assertEquals("older_report.pdf", migratedRecord.originalFileName)
        assertTrue(migratedRecord.backupFileName.startsWith("rec_"))
        assertTrue(migratedRecord.backupFileName.endsWith(".bin"))
        assertArrayEquals(olderLegacyBytes, File(targetDir, migratedRecord.backupFileName).readBytes())
    }

    @Test
    fun reconcilesCorruptIndexBackupSnapshotsOrphanPayloadsAndStalePartFiles() {
        val legacyDir = tempFolder.newFolder("files_orphan", SafRecoveryStorage.RECOVERY_DIR_NAME)
        val targetDir = File(tempFolder.newFolder("no_backup_orphan"), SafRecoveryStorage.RECOVERY_DIR_NAME)

        val indexedBytes = "%PDF-1.7\nIndexed via bak".toByteArray()
        val orphanBytes = "%PDF-1.7\nOrphan payload".toByteArray()
        File(legacyDir, "rec_indexed.bin").writeBytes(indexedBytes)
        File(legacyDir, "rec_orphan.bin").writeBytes(orphanBytes)
        File(legacyDir, "rec_incomplete.bin.part").writeBytes(byteArrayOf(0x25, 0x50))

        // Write valid .bak then corrupt primary recovery_index.json
        val legacyStore = SafRecoveryStore(legacyDir)
        legacyStore.upsertRecord(
            makeRecord("rec_indexed", originalFileName = "recovered_via_bak.pdf", sizeBytes = indexedBytes.size.toLong()),
        )
        val validJson = File(legacyDir, SafRecoveryStore.INDEX_FILE_NAME).readText()
        File(legacyDir, "${SafRecoveryStore.INDEX_FILE_NAME}.bak").writeText(validJson)
        File(legacyDir, SafRecoveryStore.INDEX_FILE_NAME).writeText("{corrupt_truncated_json")

        val result = SafRecoveryStorage.prepareRecoveryDirectory(legacyDir, targetDir)
        assertTrue(result is RecoveryMigrationResult.Ready)
        assertFalse(legacyDir.exists())

        // Corrupt snapshot preserved in targetDir for diagnostics
        assertTrue(File(targetDir, "${SafRecoveryStore.INDEX_FILE_NAME}.corrupt").exists())
        // Stale .part is not promoted as a recovery payload in targetDir
        assertFalse(File(targetDir, "rec_incomplete.bin.part").exists())

        val targetRecords = SafRecoveryStore(targetDir).listRecords()
        assertEquals(2, targetRecords.size)
        val indexed = targetRecords.first { it.recoveryId == "rec_indexed" }
        assertEquals("recovered_via_bak.pdf", indexed.originalFileName)
        assertArrayEquals(indexedBytes, File(targetDir, indexed.backupFileName).readBytes())

        val orphan = targetRecords.first { it.recoveryId == "rec_orphan" }
        assertEquals(RecoveryFailureKind.ORPHANED_BACKUP, orphan.failureKind)
        assertArrayEquals(orphanBytes, File(targetDir, orphan.backupFileName).readBytes())
    }

    @Test
    fun migrationFailurePreservesLegacyEntriesEvenWhenTargetDirAlreadyHasRecords() {
        // Case A: targetDir does not exist / cannot be created -> repository uses legacyDir directly
        val filesA = tempFolder.newFolder("files_fail_a")
        val legacyA = File(filesA, SafRecoveryStorage.RECOVERY_DIR_NAME).apply { mkdirs() }
        val blockingFileTarget = tempFolder.newFile("blocked_no_backup_file")
        val bytesA = "%PDF-1.7\nLegacy A".toByteArray()
        File(legacyA, "rec_legacy_a.bin").writeBytes(bytesA)
        SafRecoveryStore(legacyA).upsertRecord(
            makeRecord("rec_legacy_a", originalFileName = "legacy_a.pdf", sizeBytes = bytesA.size.toLong()),
        )

        val repoA = SafSaveRepository.createForDirectories(
            storage = NoOpDestinationStorage(),
            gateway = RecordingSafGateway(),
            cacheDir = tempFolder.newFolder("cache_a"),
            filesDir = filesA,
            noBackupFilesDir = blockingFileTarget,
        )
        val listA = repoA.listRecoveryBackups()
        assertEquals(1, listA.size)
        assertEquals("legacy_a.pdf", listA[0].originalFileName)
        assertTrue(listA[0].backupAvailable)

        // Case B: targetDir already has a record AND migrating legacyDir fails -> repository still surfaces BOTH
        val filesB = tempFolder.newFolder("files_fail_b")
        val legacyB = File(filesB, SafRecoveryStorage.RECOVERY_DIR_NAME).apply { mkdirs() }
        val noBackupB = tempFolder.newFolder("no_backup_fail_b")
        val targetB = File(noBackupB, SafRecoveryStorage.RECOVERY_DIR_NAME).apply { mkdirs() }

        val targetBytes = "%PDF-1.7\nTarget B".toByteArray()
        File(targetB, "rec_target_b.bin").writeBytes(targetBytes)
        SafRecoveryStore(targetB).upsertRecord(
            makeRecord("rec_target_b", originalFileName = "target_b.pdf", createdAtMillis = 2000L, sizeBytes = targetBytes.size.toLong()),
        )

        val legacyBytesB = "%PDF-1.7\nLegacy B".toByteArray()
        File(legacyB, "rec_legacy_b.bin").writeBytes(legacyBytesB)
        SafRecoveryStore(legacyB).upsertRecord(
            makeRecord("rec_legacy_b", originalFileName = "legacy_b.pdf", createdAtMillis = 1000L, sizeBytes = legacyBytesB.size.toLong()),
        )

        val failRes = SafRecoveryStorage.prepareRecoveryDirectory(
            legacyDir = legacyB,
            targetDir = targetB,
            copyFile = { _, _ -> throw IOException("Disk full during migration") },
        )
        assertTrue(failRes is RecoveryMigrationResult.FailedPreservingLegacy)
        val failedDual = failRes as RecoveryMigrationResult.FailedPreservingLegacy
        val repoB = SafSaveRepository(
            storage = NoOpDestinationStorage(),
            gateway = RecordingSafGateway(),
            stagingDir = tempFolder.newFolder("cache_b"),
            recoveryBackupDir = failedDual.activeDir,
            legacyFallbackDir = failedDual.legacyFallbackDir,
            initialDiagnostic = failedDual.errorMessage,
        )
        val listB = repoB.listRecoveryBackups()
        assertEquals(2, listB.size)
        assertEquals(setOf("rec_target_b", "rec_legacy_b"), listB.map { it.recoveryId }.toSet())
        assertTrue(repoB.prepareRecoveryExport("rec_legacy_b").isSuccess)
    }

    @Test
    fun bothProductionEntryPointsUseSharedNoBackupFilesDirPathAndManifestExcludesLegacyDir() {
        val filesDir = tempFolder.newFolder("prod_files")
        val noBackupDir = tempFolder.newFolder("prod_no_backup")
        val expectedDir = File(noBackupDir, SafRecoveryStorage.RECOVERY_DIR_NAME)

        val repo = SafSaveRepository.createForDirectories(
            storage = NoOpDestinationStorage(),
            gateway = RecordingSafGateway(),
            cacheDir = tempFolder.newFolder("prod_cache"),
            filesDir = filesDir,
            noBackupFilesDir = noBackupDir,
        )
        assertEquals(expectedDir, repo.activeRecoveryDirForTest())

        // Verify DocumentSavePlugin delegates repository creation to SafSaveRepository.createDefault
        val mainSrcDir = locateAndroidMainSrcDir()
        val pluginSource = File(mainSrcDir, "java/org/intabtools/intabpdf/save/DocumentSavePlugin.kt").readText()
        assertTrue(
            "DocumentSavePlugin must delegate to SafSaveRepository.createDefault",
            pluginSource.contains("SafSaveRepository.createDefault("),
        )
        assertFalse(
            "DocumentSavePlugin must not hardcode filesDir recovery storage",
            pluginSource.contains("filesDir"),
        )

        // Verify AndroidManifest.xml and backup XML exclusion rules
        val manifestFile = File(mainSrcDir, "AndroidManifest.xml")
        val factory = DocumentBuilderFactory.newInstance()
        val manifestDoc = factory.newDocumentBuilder().parse(manifestFile)
        val appEl = manifestDoc.getElementsByTagName("application").item(0) as Element
        assertEquals("@xml/backup_rules", appEl.getAttribute("android:fullBackupContent"))
        assertEquals("@xml/data_extraction_rules", appEl.getAttribute("android:dataExtractionRules"))

        val backupRulesFile = File(mainSrcDir, "res/xml/backup_rules.xml")
        assertTrue(backupRulesFile.exists())
        val backupDoc = factory.newDocumentBuilder().parse(backupRulesFile)
        assertHasFileExclude(backupDoc.documentElement, "saf_recovery_backups/")

        val extractionFile = File(mainSrcDir, "res/xml/data_extraction_rules.xml")
        assertTrue(extractionFile.exists())
        val extractionDoc = factory.newDocumentBuilder().parse(extractionFile)
        val cloudBackup = extractionDoc.getElementsByTagName("cloud-backup").item(0) as Element
        val deviceTransfer = extractionDoc.getElementsByTagName("device-transfer").item(0) as Element
        assertNotNull(cloudBackup)
        assertNotNull(deviceTransfer)
        assertHasFileExclude(cloudBackup, "saf_recovery_backups/")
        assertHasFileExclude(deviceTransfer, "saf_recovery_backups/")
    }

    @Test
    fun defect1_crashBeforeIndexCommitFollowedByFailedRetryPreservesLegacyMetadataWithoutOrphanShadowing() {
        val filesDir = tempFolder.newFolder("d1_files")
        val noBackupDir = tempFolder.newFolder("d1_no_backup")
        val legacyDir = File(filesDir, SafRecoveryStorage.RECOVERY_DIR_NAME).apply { mkdirs() }
        val targetDir = File(noBackupDir, SafRecoveryStorage.RECOVERY_DIR_NAME).apply { mkdirs() }

        val taxBytes = "%PDF-1.7\nTax Return 2025".toByteArray()
        val medBytes = "%PDF-1.7\nMedical Bill 2025".toByteArray()
        File(legacyDir, "rec_tax.bin").writeBytes(taxBytes)
        File(legacyDir, "rec_med.bin").writeBytes(medBytes)
        val legacyStore = SafRecoveryStore(legacyDir)
        legacyStore.upsertRecord(makeRecord("rec_tax", originalFileName = "tax_2025.pdf", createdAtMillis = 1000L, sizeBytes = taxBytes.size.toLong()))
        legacyStore.upsertRecord(makeRecord("rec_med", originalFileName = "medical_2025.pdf", createdAtMillis = 2000L, sizeBytes = medBytes.size.toLong()))

        // 1. Simulate crash after copying rec_tax.bin to targetDir, before committing recovery_index.json
        SafRecoveryStorage.copyFileWithSync(File(legacyDir, "rec_tax.bin"), File(targetDir, "rec_tax.bin"))

        // 2. Retry migration and inject failure while copying rec_med.bin
        val failedRetry = SafRecoveryStorage.prepareRecoveryDirectory(
            legacyDir = legacyDir,
            targetDir = targetDir,
            copyFile = { src, dst ->
                if (src.name == "rec_med.bin") {
                    throw IOException("Injected copy failure on second payload")
                }
                SafRecoveryStorage.copyFileWithSync(src, dst)
            },
        )

        assertTrue(failedRetry is RecoveryMigrationResult.FailedPreservingLegacy)
        val failure = failedRetry as RecoveryMigrationResult.FailedPreservingLegacy
        // Must NOT enter dual-dir mode with targetDir's uncommitted orphan shadowing legacyDir
        assertEquals(legacyDir, failure.activeDir)
        assertEquals(null, failure.legacyFallbackDir)

        // 3. Verify valid legacy records remain visible with original metadata and exact payload
        val gateway = RecordingSafGateway()
        val repoOnFailure = SafSaveRepository(
            storage = NoOpDestinationStorage(),
            gateway = gateway,
            stagingDir = tempFolder.newFolder("d1_cache"),
            recoveryBackupDir = failure.activeDir,
            legacyFallbackDir = failure.legacyFallbackDir,
        )
        val listedOnFailure = repoOnFailure.listRecoveryBackups()
        assertEquals(2, listedOnFailure.size)
        assertEquals(setOf("tax_2025.pdf", "medical_2025.pdf"), listedOnFailure.map { it.originalFileName }.toSet())
        assertTrue(listedOnFailure.none { it.failureKind == RecoveryFailureKind.ORPHANED_BACKUP })

        val exportRes = repoOnFailure.exportRecoveryBackupToUri("rec_tax", "content://dest/tax_out.pdf", "tax_out.pdf")
        assertTrue(exportRes is SafExportOutcome.Exported)
        assertArrayEquals(taxBytes, gateway.exportedFiles["content://dest/tax_out.pdf"])

        // 4. Retry successfully without fault: migration completes with zero loss or duplication
        val cleanRetry = SafRecoveryStorage.prepareRecoveryDirectory(legacyDir, targetDir)
        assertTrue(cleanRetry is RecoveryMigrationResult.Ready)
        assertEquals(targetDir, (cleanRetry as RecoveryMigrationResult.Ready).activeDir)
        assertFalse(legacyDir.exists())

        val finalRecords = SafRecoveryStore(targetDir).listRecords()
        assertEquals(2, finalRecords.size)
        assertEquals(setOf("rec_tax", "rec_med"), finalRecords.map { it.recoveryId }.toSet())
        assertArrayEquals(taxBytes, File(targetDir, "rec_tax.bin").readBytes())
        assertArrayEquals(medBytes, File(targetDir, "rec_med.bin").readBytes())
    }

    @Test
    fun defect2_dualDirectorySameIdSamePayloadDeduplicatesAndDeletesBothCopies() {
        val targetDir = tempFolder.newFolder("d2_same_target")
        val legacyDir = tempFolder.newFolder("d2_same_legacy")
        val sharedBytes = "%PDF-1.7\nIdentical Payload".toByteArray()

        File(targetDir, "rec_same.bin").writeBytes(sharedBytes)
        SafRecoveryStore(targetDir).upsertRecord(makeRecord("rec_same", originalFileName = "same.pdf", sizeBytes = sharedBytes.size.toLong()))

        File(legacyDir, "rec_same.bin").writeBytes(sharedBytes)
        SafRecoveryStore(legacyDir).upsertRecord(makeRecord("rec_same", originalFileName = "same.pdf", sizeBytes = sharedBytes.size.toLong()))

        val repo = SafSaveRepository(
            storage = NoOpDestinationStorage(),
            gateway = RecordingSafGateway(),
            stagingDir = tempFolder.newFolder("d2_same_cache"),
            recoveryBackupDir = targetDir,
            legacyFallbackDir = legacyDir,
        )

        val listed = repo.listRecoveryBackups()
        assertEquals(1, listed.size)
        assertEquals("rec_same", listed[0].recoveryId)

        val delOutcome = repo.confirmDeleteRecoveryBackup("rec_same")
        assertTrue(delOutcome is SafDeleteBackupOutcome.Deleted)
        assertFalse(File(targetDir, "rec_same.bin").exists())
        assertFalse(File(legacyDir, "rec_same.bin").exists())
        assertTrue(repo.listRecoveryBackups().isEmpty())
    }

    @Test
    fun defect2_dualDirectorySameIdDifferentPayloadsAndOrphanNonShadowingWorkEndToEnd() {
        val targetDir = tempFolder.newFolder("d2_diff_target")
        val legacyDir = tempFolder.newFolder("d2_diff_legacy")

        val targetPdfBytes = "%PDF-1.7\nTarget distinct payload".toByteArray()
        val legacyPdfBytes = "%PDF-1.7\nLegacy distinct payload".toByteArray()
        val invoiceBytes = "%PDF-1.7\nInvoice Q4 payload".toByteArray()

        // Colliding ID "rec_dup" with different payloads
        File(targetDir, "rec_dup.bin").writeBytes(targetPdfBytes)
        SafRecoveryStore(targetDir).upsertRecord(
            makeRecord("rec_dup", originalFileName = "target_doc.pdf", createdAtMillis = 3000L, sizeBytes = targetPdfBytes.size.toLong()),
        )
        File(legacyDir, "rec_dup.bin").writeBytes(legacyPdfBytes)
        SafRecoveryStore(legacyDir).upsertRecord(
            makeRecord("rec_dup", originalFileName = "legacy_doc.pdf", createdAtMillis = 2000L, sizeBytes = legacyPdfBytes.size.toLong()),
        )

        // Orphan in targetDir with same payload as indexed record in legacyDir -> legacy metadata must win
        File(targetDir, "rec_inv.bin").writeBytes(invoiceBytes)
        File(legacyDir, "rec_inv.bin").writeBytes(invoiceBytes)
        SafRecoveryStore(legacyDir).upsertRecord(
            makeRecord("rec_inv", originalFileName = "invoice_q4.pdf", createdAtMillis = 1000L, sizeBytes = invoiceBytes.size.toLong()),
        )

        val gateway = RecordingSafGateway()
        val repo = SafSaveRepository(
            storage = NoOpDestinationStorage(),
            gateway = gateway,
            stagingDir = tempFolder.newFolder("d2_diff_cache"),
            recoveryBackupDir = targetDir,
            legacyFallbackDir = legacyDir,
        )

        val listed = repo.listRecoveryBackups()
        assertEquals(3, listed.size)
        val targetEntry = listed.first { it.originalFileName == "target_doc.pdf" }
        val legacyEntry = listed.first { it.originalFileName == "legacy_doc.pdf" }
        val invoiceEntry = listed.first { it.originalFileName == "invoice_q4.pdf" }
        assertTrue(targetEntry.recoveryId != legacyEntry.recoveryId)
        assertEquals(RecoveryFailureKind.REPLACE_WRITE_AND_RESTORE_FAILED, invoiceEntry.failureKind)

        // Exporting each distinct record yields its own exact bytes
        assertTrue(repo.exportRecoveryBackupToUri(targetEntry.recoveryId, "content://out/target.pdf", "target.pdf") is SafExportOutcome.Exported)
        assertTrue(repo.exportRecoveryBackupToUri(legacyEntry.recoveryId, "content://out/legacy.pdf", "legacy.pdf") is SafExportOutcome.Exported)
        assertTrue(repo.exportRecoveryBackupToUri(invoiceEntry.recoveryId, "content://out/invoice.pdf", "invoice.pdf") is SafExportOutcome.Exported)
        assertArrayEquals(targetPdfBytes, gateway.exportedFiles["content://out/target.pdf"])
        assertArrayEquals(legacyPdfBytes, gateway.exportedFiles["content://out/legacy.pdf"])
        assertArrayEquals(invoiceBytes, gateway.exportedFiles["content://out/invoice.pdf"])

        // Deleting legacyEntry removes only legacy_doc without touching target_doc or reappearing
        assertTrue(repo.confirmDeleteRecoveryBackup(legacyEntry.recoveryId) is SafDeleteBackupOutcome.Deleted)
        assertFalse(File(legacyDir, "rec_dup.bin").exists())
        assertTrue(File(targetDir, "rec_dup.bin").exists())
        assertArrayEquals(targetPdfBytes, File(targetDir, "rec_dup.bin").readBytes())

        val afterDeleteOne = repo.listRecoveryBackups()
        assertEquals(2, afterDeleteOne.size)
        assertEquals(setOf("target_doc.pdf", "invoice_q4.pdf"), afterDeleteOne.map { it.originalFileName }.toSet())

        // Deleting invoiceEntry (which has an orphan mirror in targetDir) removes both copies and does not reappear
        assertTrue(repo.confirmDeleteRecoveryBackup(invoiceEntry.recoveryId) is SafDeleteBackupOutcome.Deleted)
        assertFalse(File(targetDir, "rec_inv.bin").exists())
        assertFalse(File(legacyDir, "rec_inv.bin").exists())
        val afterDeleteInvoice = repo.listRecoveryBackups()
        assertEquals(1, afterDeleteInvoice.size)
        assertEquals("target_doc.pdf", afterDeleteInvoice[0].originalFileName)
    }

    @Test
    fun defect3_missingPayloadFilenameCollisionAllocatesDistinctFilenameWithoutFabrication() {
        val legacyDir = tempFolder.newFolder("d3_legacy")
        val targetDir = tempFolder.newFolder("d3_target")

        // 1. Destination index record claiming rec_x.bin, with NO file on disk
        SafRecoveryStore(targetDir).upsertRecord(
            makeRecord(
                recoveryId = "rec_target_missing",
                backupFileName = "rec_x.bin",
                originalFileName = "target_missing.pdf",
                createdAtMillis = 4000L,
                sizeBytes = 512L,
                safBackupDocumentName = "intabpdf_bak_target_missing.pdf",
                safBackupUriString = "content://saf/target_missing",
                safTreeUriString = "content://saf/tree",
            ),
        )
        assertFalse(File(targetDir, "rec_x.bin").exists())

        // 2. Different legacy record ALSO claiming rec_x.bin, WITH a valid PDF payload on disk
        val legacyPayload = "%PDF-1.7\nLegitimate legacy payload for rec_x".toByteArray()
        File(legacyDir, "rec_x.bin").writeBytes(legacyPayload)
        SafRecoveryStore(legacyDir).upsertRecord(
            makeRecord(
                recoveryId = "rec_legacy_present",
                backupFileName = "rec_x.bin",
                originalFileName = "legacy_present.pdf",
                createdAtMillis = 2000L,
                sizeBytes = legacyPayload.size.toLong(),
            ),
        )

        // 3. Migrate
        val result = SafRecoveryStorage.prepareRecoveryDirectory(legacyDir, targetDir)
        assertTrue(result is RecoveryMigrationResult.Ready)
        assertFalse(legacyDir.exists())

        // 4. Verify rec_x.bin remains absent (no fabricated/hijacked payload for rec_target_missing)
        assertFalse(File(targetDir, "rec_x.bin").exists())

        val targetRecords = SafRecoveryStore(targetDir).listRecords()
        assertEquals(2, targetRecords.size)

        val targetRec = targetRecords.first { it.recoveryId == "rec_target_missing" }
        assertEquals("rec_x.bin", targetRec.backupFileName)
        assertEquals("target_missing.pdf", targetRec.originalFileName)
        assertFalse(targetRec.backupAvailable)
        assertEquals("unavailable", targetRec.recoverySource)

        val legacyRec = targetRecords.first { it.recoveryId == "rec_legacy_present" }
        assertEquals("legacy_present.pdf", legacyRec.originalFileName)
        assertTrue(legacyRec.backupFileName != "rec_x.bin")
        assertTrue(legacyRec.backupFileName.startsWith("rec_"))
        assertTrue(legacyRec.backupFileName.endsWith(".bin"))
        assertTrue(legacyRec.backupAvailable)
        assertArrayEquals(legacyPayload, File(targetDir, legacyRec.backupFileName).readBytes())
    }

    private fun assertHasFileExclude(parent: Element, expectedPath: String) {
        val excludes = parent.getElementsByTagName("exclude")
        var matched = false
        for (i in 0 until excludes.length) {
            val el = excludes.item(i) as Element
            if (el.getAttribute("domain") == "file" && el.getAttribute("path") == expectedPath) {
                matched = true
                break
            }
        }
        assertTrue("Expected <exclude domain=\"file\" path=\"$expectedPath\"/> inside <${parent.tagName}>", matched)
    }

    private fun locateAndroidMainSrcDir(): File {
        val candidates = listOf(
            File("src/main"),
            File("android/app/src/main"),
        )
        return candidates.firstOrNull { File(it, "AndroidManifest.xml").exists() }
            ?: error("Could not locate android/app/src/main from working directory ${File(".").absolutePath}")
    }
}
