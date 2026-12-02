package org.intabtools.intabpdf.platform

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.InterruptedIOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

data class PdfSourceMetadata(
    val displayName: String?,
    val reportedSizeBytes: Long?,
)

interface PdfSourceOpener {
    fun queryMetadata(uriString: String): PdfSourceMetadata
    fun openInputStream(uriString: String): InputStream?
}

data class NativePdfResolutionResult(
    val success: Boolean,
    val errorCode: NativePdfErrorCode? = null,
    val errorMessage: String? = null,
    val displayName: String? = null,
    val resolvedFile: File? = null,
) {
    val isCancelled: Boolean
        get() = errorCode == NativePdfErrorCode.CANCELLED

    fun toJsonString(): String {
        val obj = org.json.JSONObject()
        obj.put("success", success)
        if (success && resolvedFile != null) {
            obj.put("name", displayName ?: "document.pdf")
            val rawFileUri = resolvedFile.toURI().toString()
            val normalizedFileUrl = if (rawFileUri.startsWith("file:/") && !rawFileUri.startsWith("file:///")) {
                "file:///" + rawFileUri.removePrefix("file:/")
            } else {
                rawFileUri
            }
            obj.put("fileUrl", normalizedFileUrl)
        } else {
            val code = errorCode ?: NativePdfErrorCode.READ_FAILED
            obj.put("code", code.code)
            obj.put("error", errorMessage ?: code.userMessage)
            if (isCancelled) {
                obj.put("cancelled", true)
            }
        }
        return obj.toString()
    }
}

class NativePdfLaunchCoordinator(
    private val maxPdfBytes: Long = NativePdfPolicy.MAX_ANDROID_PDF_BYTES,
    private val diagLogger: (String) -> Unit = {},
) {
    companion object {
        const val ACTION_VIEW = "android.intent.action.VIEW"
        private const val COPY_BUFFER_SIZE = 65536
    }

    private class CancelledException : IOException("Cancelled")
    private class TooLargeException : IOException("Size limit exceeded")
    private class InvalidPdfException : IOException("Invalid PDF header")

    private val launchLock = Any()
    private val cacheFileLock = Any()
    private val currentGeneration = AtomicLong(0L)

    @Volatile
    private var hasPendingPdfLaunch: Boolean = false

    @Volatile
    private var pendingPdfUri: String? = null

    private var authorizedLaunchKey: String? = null
    private var currentCancelFlag: AtomicBoolean? = null
    private var activeInputStream: InputStream? = null
    private var activeStreamGeneration: Long = -1L

    fun hasPendingPdf(): Boolean = hasPendingPdfLaunch

    internal fun hasActiveStreamForTest(): Boolean {
        synchronized(launchLock) {
            return activeInputStream != null
        }
    }

    fun onLaunchIntent(action: String?, uriString: String?, ownPackageName: String?): Boolean {
        if (ACTION_VIEW != action) {
            return false
        }
        val validation = NativePdfPolicy.validateExternalLaunchUri(uriString, ownPackageName)
        val streamToClose: InputStream?
        val accepted: Boolean
        synchronized(launchLock) {
            currentGeneration.incrementAndGet()
            currentCancelFlag?.set(true)
            streamToClose = activeInputStream
            activeInputStream = null
            activeStreamGeneration = -1L
            when (validation) {
                is UriValidationResult.Valid -> {
                    hasPendingPdfLaunch = true
                    pendingPdfUri = validation.originalUri
                    authorizedLaunchKey = validation.canonicalMatchKey
                    accepted = true
                }

                is UriValidationResult.Invalid -> {
                    diagLogger("Rejected external launch intent URI: ${validation.diagnosticReason}")
                    hasPendingPdfLaunch = false
                    pendingPdfUri = null
                    authorizedLaunchKey = null
                    accepted = false
                }
            }
        }
        closeQuietly(streamToClose)
        return accepted
    }

    fun consumePendingPdf(): String {
        synchronized(launchLock) {
            val uri = pendingPdfUri
            if (hasPendingPdfLaunch && uri != null) {
                hasPendingPdfLaunch = false
                pendingPdfUri = null
                return uri
            }
            hasPendingPdfLaunch = false
            pendingPdfUri = null
            return ""
        }
    }

    fun clearPendingPdf() {
        val streamToClose: InputStream?
        synchronized(launchLock) {
            currentGeneration.incrementAndGet()
            hasPendingPdfLaunch = false
            pendingPdfUri = null
            authorizedLaunchKey = null
            currentCancelFlag?.set(true)
            currentCancelFlag = null
            streamToClose = activeInputStream
            activeInputStream = null
            activeStreamGeneration = -1L
        }
        closeQuietly(streamToClose)
    }

    fun cancelActiveResolution() {
        val streamToClose: InputStream?
        synchronized(launchLock) {
            currentGeneration.incrementAndGet()
            currentCancelFlag?.set(true)
            streamToClose = activeInputStream
            activeInputStream = null
            activeStreamGeneration = -1L
        }
        closeQuietly(streamToClose)
    }

    fun cleanStaleLaunchCache(cacheDir: File?) {
        if (cacheDir == null) return
        synchronized(cacheFileLock) {
            try {
                val published = File(cacheDir, NativePdfPolicy.PUBLISHED_LAUNCH_FILE_NAME)
                if (published.exists() && published.isFile) {
                    published.delete()
                }
                val entries = cacheDir.listFiles() ?: return
                for (entry in entries) {
                    if (entry.isFile &&
                        entry.name.startsWith(NativePdfPolicy.TEMP_LAUNCH_FILE_PREFIX) &&
                        entry.name.endsWith(NativePdfPolicy.TEMP_LAUNCH_FILE_SUFFIX)
                    ) {
                        entry.delete()
                    }
                }
            } catch (ignored: Exception) {
                diagLogger("Cache cleanup error: ${ignored.javaClass.simpleName}")
            }
        }
    }

    fun resolvePdf(
        uriString: String?,
        ownPackageName: String?,
        cacheDir: File?,
        sourceOpener: PdfSourceOpener,
        externalCancelFlag: AtomicBoolean? = null,
    ): NativePdfResolutionResult {
        val validation = NativePdfPolicy.validateExternalLaunchUri(uriString, ownPackageName)
        if (validation is UriValidationResult.Invalid) {
            diagLogger("Rejected PDF URI in resolvePdf: ${validation.diagnosticReason}")
            return failure(validation.errorCode)
        }
        val validUri = validation as UriValidationResult.Valid

        val opCancelFlag = externalCancelFlag ?: AtomicBoolean(false)
        val streamToClose: InputStream?
        val myGeneration: Long
        synchronized(launchLock) {
            val expectedKey = authorizedLaunchKey
            if (expectedKey == null || expectedKey != validUri.canonicalMatchKey) {
                diagLogger("Rejected unauthorized PDF URI resolution attempt")
                return failure(NativePdfErrorCode.UNAUTHORIZED_URI)
            }
            if (opCancelFlag.get()) {
                return failure(NativePdfErrorCode.CANCELLED)
            }
            myGeneration = currentGeneration.incrementAndGet()
            // Bind single-use launch authorization to this resolution call and cancel any superseded run.
            if (currentCancelFlag !== opCancelFlag) {
                currentCancelFlag?.set(true)
                currentCancelFlag = opCancelFlag
            }
            streamToClose = activeInputStream
            activeInputStream = null
            activeStreamGeneration = -1L
            authorizedLaunchKey = null
        }
        closeQuietly(streamToClose)

        if (isCancelledOrSuperseded(opCancelFlag, myGeneration)) {
            clearOperationTracking(opCancelFlag, null, myGeneration)
            return failure(NativePdfErrorCode.CANCELLED)
        }

        if (cacheDir == null || (!cacheDir.exists() && !cacheDir.mkdirs())) {
            clearOperationTracking(opCancelFlag, null, myGeneration)
            diagLogger("Cache directory unavailable for native PDF resolution")
            return failure(NativePdfErrorCode.READ_FAILED)
        }

        val metadata: PdfSourceMetadata
        try {
            metadata = sourceOpener.queryMetadata(validUri.originalUri)
        } catch (secEx: SecurityException) {
            clearOperationTracking(opCancelFlag, null, myGeneration)
            if (isCancelledOrSuperseded(opCancelFlag, myGeneration)) {
                return failure(NativePdfErrorCode.CANCELLED)
            }
            diagLogger("Metadata query denied: ${secEx.javaClass.simpleName}")
            return failure(NativePdfErrorCode.PERMISSION_DENIED)
        } catch (ex: Exception) {
            clearOperationTracking(opCancelFlag, null, myGeneration)
            if (isCancelledOrSuperseded(opCancelFlag, myGeneration)) {
                return failure(NativePdfErrorCode.CANCELLED)
            }
            diagLogger("Metadata query failed: ${ex.javaClass.simpleName}")
            return failure(NativePdfErrorCode.READ_FAILED)
        }

        if (isCancelledOrSuperseded(opCancelFlag, myGeneration)) {
            clearOperationTracking(opCancelFlag, null, myGeneration)
            return failure(NativePdfErrorCode.CANCELLED)
        }

        val reportedSize = metadata.reportedSizeBytes
        if (reportedSize != null && reportedSize >= 0L && reportedSize > maxPdfBytes) {
            clearOperationTracking(opCancelFlag, null, myGeneration)
            diagLogger("Rejected PDF before stream copy due to declared size")
            return failure(NativePdfErrorCode.TOO_LARGE)
        }

        val displayName = NativePdfPolicy.sanitizeDisplayName(metadata.displayName, null)
        val tempFile = File(
            cacheDir,
            "${NativePdfPolicy.TEMP_LAUNCH_FILE_PREFIX}${UUID.randomUUID()}${NativePdfPolicy.TEMP_LAUNCH_FILE_SUFFIX}"
        )
        val publishedFile = File(cacheDir, NativePdfPolicy.PUBLISHED_LAUNCH_FILE_NAME)
        var published = false
        var openedInput: InputStream? = null

        try {
            if (isCancelledOrSuperseded(opCancelFlag, myGeneration)) {
                throw CancelledException()
            }

            openedInput = sourceOpener.openInputStream(validUri.originalUri)
            if (openedInput == null) {
                if (isCancelledOrSuperseded(opCancelFlag, myGeneration)) {
                    throw CancelledException()
                }
                diagLogger("ContentResolver returned null InputStream")
                return failure(NativePdfErrorCode.READ_FAILED)
            }

            val input = openedInput
            var streamRegistered = false
            synchronized(launchLock) {
                if (!opCancelFlag.get() && currentGeneration.get() == myGeneration) {
                    activeInputStream = input
                    activeStreamGeneration = myGeneration
                    streamRegistered = true
                }
            }
            if (!streamRegistered) {
                closeQuietly(input)
                throw CancelledException()
            }

            input.use { stream ->
                FileOutputStream(tempFile).use { output ->
                    val buffer = ByteArray(COPY_BUFFER_SIZE)
                    val headerWindow = ByteArray(NativePdfPolicy.HEADER_SNIFF_LIMIT_BYTES)
                    var headerLen = 0
                    var headerVerified = false
                    var totalBytesRead = 0L

                    while (true) {
                        if (isCancelledOrSuperseded(opCancelFlag, myGeneration)) {
                            throw CancelledException()
                        }
                        val readCount = stream.read(buffer)
                        if (readCount < 0) {
                            break
                        }
                        if (readCount == 0) {
                            continue
                        }
                        if (isCancelledOrSuperseded(opCancelFlag, myGeneration)) {
                            throw CancelledException()
                        }
                        if (readCount.toLong() > maxPdfBytes - totalBytesRead) {
                            throw TooLargeException()
                        }
                        totalBytesRead += readCount.toLong()

                        if (!headerVerified) {
                            val toCopy = minOf(readCount, headerWindow.size - headerLen)
                            if (toCopy > 0) {
                                System.arraycopy(buffer, 0, headerWindow, headerLen, toCopy)
                                headerLen += toCopy
                            }
                            if (NativePdfPolicy.hasValidPdfHeader(headerWindow, headerLen)) {
                                headerVerified = true
                            } else if (headerLen >= NativePdfPolicy.HEADER_SNIFF_LIMIT_BYTES) {
                                throw InvalidPdfException()
                            }
                        }

                        output.write(buffer, 0, readCount)
                    }

                    if (isCancelledOrSuperseded(opCancelFlag, myGeneration)) {
                        throw CancelledException()
                    }
                    if (!headerVerified && !NativePdfPolicy.hasValidPdfHeader(headerWindow, headerLen)) {
                        throw InvalidPdfException()
                    }
                    output.flush()
                }
            }

            synchronized(cacheFileLock) {
                if (isCancelledOrSuperseded(opCancelFlag, myGeneration)) {
                    throw CancelledException()
                }
                publishTempFile(tempFile, publishedFile)
                published = true
            }

            return NativePdfResolutionResult(
                success = true,
                displayName = displayName,
                resolvedFile = publishedFile,
            )
        } catch (_: CancelledException) {
            diagLogger("PDF stream copy cancelled")
            return failure(NativePdfErrorCode.CANCELLED)
        } catch (_: InterruptedIOException) {
            diagLogger("PDF stream copy interrupted")
            return failure(NativePdfErrorCode.CANCELLED)
        } catch (_: TooLargeException) {
            diagLogger("PDF stream exceeded Android byte limit during copy")
            return failure(NativePdfErrorCode.TOO_LARGE)
        } catch (_: InvalidPdfException) {
            diagLogger("Stream failed PDF header signature validation")
            return failure(NativePdfErrorCode.INVALID_PDF)
        } catch (ioEx: IOException) {
            if (isCancelledOrSuperseded(opCancelFlag, myGeneration)) {
                diagLogger("PDF stream closed during cancellation: ${ioEx.javaClass.simpleName}")
                return failure(NativePdfErrorCode.CANCELLED)
            }
            diagLogger("Failed to read PDF stream: ${ioEx.javaClass.simpleName}")
            return failure(NativePdfErrorCode.READ_FAILED)
        } catch (secEx: SecurityException) {
            diagLogger("Content provider access denied: ${secEx.javaClass.simpleName}")
            return failure(NativePdfErrorCode.PERMISSION_DENIED)
        } catch (ex: Exception) {
            if (isCancelledOrSuperseded(opCancelFlag, myGeneration)) {
                diagLogger("PDF resolution ended during cancellation: ${ex.javaClass.simpleName}")
                return failure(NativePdfErrorCode.CANCELLED)
            }
            diagLogger("Failed to read PDF stream: ${ex.javaClass.simpleName}")
            return failure(NativePdfErrorCode.READ_FAILED)
        } finally {
            if (!published) {
                tempFile.delete()
            }
            clearOperationTracking(opCancelFlag, openedInput, myGeneration)
        }
    }

    private fun isCancelledOrSuperseded(opCancelFlag: AtomicBoolean, myGeneration: Long): Boolean {
        return opCancelFlag.get() ||
            currentGeneration.get() != myGeneration ||
            Thread.currentThread().isInterrupted
    }

    private fun clearOperationTracking(
        opCancelFlag: AtomicBoolean,
        openedInput: InputStream?,
        myGeneration: Long,
    ) {
        synchronized(launchLock) {
            if (openedInput != null &&
                activeStreamGeneration == myGeneration &&
                activeInputStream === openedInput
            ) {
                activeInputStream = null
                activeStreamGeneration = -1L
            }
            if (currentCancelFlag === opCancelFlag) {
                currentCancelFlag = null
            }
        }
    }

    private fun closeQuietly(stream: InputStream?) {
        if (stream == null) return
        try {
            stream.close()
        } catch (_: IOException) {
            // Expected when cancelling an in-flight stream read.
        } catch (_: Exception) {
            // Best-effort stream closure during cancellation.
        }
    }

    private fun publishTempFile(tempFile: File, publishedFile: File) {
        try {
            Files.move(
                tempFile.toPath(),
                publishedFile.toPath(),
                StandardCopyOption.REPLACE_EXISTING,
                StandardCopyOption.ATOMIC_MOVE
            )
        } catch (_: IOException) {
            if (publishedFile.exists() && !publishedFile.delete()) {
                throw IOException("Could not replace existing cached launch PDF")
            }
            if (!tempFile.renameTo(publishedFile)) {
                Files.move(
                    tempFile.toPath(),
                    publishedFile.toPath(),
                    StandardCopyOption.REPLACE_EXISTING
                )
            }
        }
    }

    private fun failure(code: NativePdfErrorCode): NativePdfResolutionResult {
        return NativePdfResolutionResult(
            success = false,
            errorCode = code,
            errorMessage = code.userMessage,
        )
    }
}
