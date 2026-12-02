package org.intabtools.intabpdf.platform

import java.io.ByteArrayOutputStream
import java.util.Locale

enum class NativePdfErrorCode(val code: String, val userMessage: String) {
    EMPTY_URI("EMPTY_URI", "No PDF location was provided."),
    UNSUPPORTED_URI(
        "UNSUPPORTED_URI",
        "Could not open this PDF because its file source is unsupported or not permitted."
    ),
    UNAUTHORIZED_URI(
        "UNAUTHORIZED_URI",
        "Could not open this PDF because the open request was not authorized or has expired."
    ),
    PERMISSION_DENIED("PERMISSION_DENIED", "Permission denied while trying to access this PDF."),
    TOO_LARGE("TOO_LARGE", "This PDF exceeds the maximum Android file size limit (100 MB)."),
    INVALID_PDF("INVALID_PDF", "Could not open this file because it is not a valid PDF document."),
    CANCELLED("CANCELLED", "Opening this PDF was cancelled."),
    READ_FAILED(
        "READ_FAILED",
        "Could not open this PDF. Check whether the file is damaged, unsupported, or accessible."
    ),
}

sealed class UriValidationResult {
    data class Valid(
        val originalUri: String,
        val canonicalMatchKey: String,
        val authority: String,
    ) : UriValidationResult()

    data class Invalid(
        val errorCode: NativePdfErrorCode,
        val diagnosticReason: String,
    ) : UriValidationResult()
}

object NativePdfPolicy {
    /**
     * Android PDF opening limit: 100 MiB.
     * Current WebView flow holds cache file on disk + JS ArrayBuffer/Uint8Array + PDF.js worker
     * clone (`bytes.slice()`) alongside parsed page structures in mobile RAM.
     */
    const val MAX_ANDROID_PDF_BYTES: Long = 100L * 1024L * 1024L

    /**
     * Maximum leading preamble window inspected for UTF-8 BOM / ASCII whitespace before `%PDF-`.
     */
    const val HEADER_SNIFF_LIMIT_BYTES: Int = 1024

    const val MAX_URI_LENGTH: Int = 8192

    const val PUBLISHED_LAUNCH_FILE_NAME: String = "external_launch.pdf"
    const val TEMP_LAUNCH_FILE_PREFIX: String = "external_launch_tmp_"
    const val TEMP_LAUNCH_FILE_SUFFIX: String = ".pdf"

    private val PDF_MAGIC = byteArrayOf(
        '%'.code.toByte(),
        'P'.code.toByte(),
        'D'.code.toByte(),
        'F'.code.toByte(),
        '-'.code.toByte(),
    )

    fun validateExternalLaunchUri(
        rawUri: String?,
        ownPackageName: String?,
    ): UriValidationResult {
        if (rawUri == null || rawUri.trim().isEmpty()) {
            return UriValidationResult.Invalid(
                NativePdfErrorCode.EMPTY_URI,
                "URI string was null or empty"
            )
        }
        if (rawUri != rawUri.trim()) {
            return UriValidationResult.Invalid(
                NativePdfErrorCode.UNSUPPORTED_URI,
                "URI contains leading or trailing whitespace"
            )
        }
        if (rawUri.length > MAX_URI_LENGTH) {
            return UriValidationResult.Invalid(
                NativePdfErrorCode.UNSUPPORTED_URI,
                "URI exceeds maximum length"
            )
        }
        for (i in rawUri.indices) {
            val ch = rawUri[i]
            val code = ch.code
            if (code <= 0x1F || code == 0x7F) {
                return UriValidationResult.Invalid(
                    NativePdfErrorCode.UNSUPPORTED_URI,
                    "URI contains control character"
                )
            }
        }
        if (rawUri.contains("%00", ignoreCase = true)) {
            return UriValidationResult.Invalid(
                NativePdfErrorCode.UNSUPPORTED_URI,
                "URI contains null-byte escape"
            )
        }

        val colonIndex = rawUri.indexOf(':')
        if (colonIndex <= 0) {
            return UriValidationResult.Invalid(
                NativePdfErrorCode.UNSUPPORTED_URI,
                "URI missing scheme"
            )
        }

        val scheme = rawUri.substring(0, colonIndex)
        if (!scheme.equals("content", ignoreCase = true)) {
            return UriValidationResult.Invalid(
                NativePdfErrorCode.UNSUPPORTED_URI,
                "Unsupported URI scheme"
            )
        }

        if (rawUri.length < colonIndex + 3 || rawUri.substring(colonIndex, colonIndex + 3) != "://") {
            return UriValidationResult.Invalid(
                NativePdfErrorCode.UNSUPPORTED_URI,
                "Opaque or non-hierarchical content URI"
            )
        }

        val afterScheme = rawUri.substring(colonIndex + 3)
        var authorityEnd = afterScheme.length
        for (i in afterScheme.indices) {
            val ch = afterScheme[i]
            if (ch == '/' || ch == '?' || ch == '#') {
                authorityEnd = i
                break
            }
            if (ch == '\\' || ch.isWhitespace()) {
                return UriValidationResult.Invalid(
                    NativePdfErrorCode.UNSUPPORTED_URI,
                    "Malformed character in URI authority"
                )
            }
        }

        val rawAuthority = afterScheme.substring(0, authorityEnd)
        if (rawAuthority.isEmpty()) {
            return UriValidationResult.Invalid(
                NativePdfErrorCode.UNSUPPORTED_URI,
                "Missing content provider authority"
            )
        }

        val decodedAuthority = decodePercentStrict(rawAuthority)
            ?: return UriValidationResult.Invalid(
                NativePdfErrorCode.UNSUPPORTED_URI,
                "Malformed percent-encoding in URI authority"
            )

        if (decodedAuthority.isEmpty() || decodedAuthority.contains('%')) {
            return UriValidationResult.Invalid(
                NativePdfErrorCode.UNSUPPORTED_URI,
                "Invalid encoded authority"
            )
        }

        for (ch in decodedAuthority) {
            if (ch.code <= 0x1F || ch.code == 0x7F || ch.isWhitespace() ||
                ch == '/' || ch == '\\' || ch == '?' || ch == '#' || ch == ';'
            ) {
                return UriValidationResult.Invalid(
                    NativePdfErrorCode.UNSUPPORTED_URI,
                    "Unsafe character in decoded authority"
                )
            }
        }

        val atIndex = decodedAuthority.indexOf('@')
        val hostPart: String
        if (atIndex >= 0) {
            if (decodedAuthority.indexOf('@', atIndex + 1) >= 0) {
                return UriValidationResult.Invalid(
                    NativePdfErrorCode.UNSUPPORTED_URI,
                    "Multiple userinfo separators in authority"
                )
            }
            val userPart = decodedAuthority.substring(0, atIndex)
            if (userPart.isEmpty() || !userPart.all { it in '0'..'9' }) {
                return UriValidationResult.Invalid(
                    NativePdfErrorCode.UNSUPPORTED_URI,
                    "Non-numeric userinfo in authority is not permitted"
                )
            }
            hostPart = decodedAuthority.substring(atIndex + 1)
        } else {
            hostPart = decodedAuthority
        }

        if (hostPart.isEmpty() || hostPart.contains(':')) {
            return UriValidationResult.Invalid(
                NativePdfErrorCode.UNSUPPORTED_URI,
                "Invalid host portion in content provider authority"
            )
        }

        val normalizedHost = hostPart.trimEnd('.').lowercase(Locale.ROOT)
        if (normalizedHost.isEmpty()) {
            return UriValidationResult.Invalid(
                NativePdfErrorCode.UNSUPPORTED_URI,
                "Empty content provider host"
            )
        }

        val trimmedPkg = ownPackageName?.trim()?.takeIf { it.isNotEmpty() }?.lowercase(Locale.ROOT)
        if (trimmedPkg != null) {
            val ownFileProvider = "$trimmedPkg.fileprovider"
            if (normalizedHost == ownFileProvider || normalizedHost == trimmedPkg) {
                return UriValidationResult.Invalid(
                    NativePdfErrorCode.UNSUPPORTED_URI,
                    "App-owned provider authority is not permitted"
                )
            }
        }

        val canonicalMatchKey = "content://$afterScheme"
        return UriValidationResult.Valid(
            originalUri = rawUri,
            canonicalMatchKey = canonicalMatchKey,
            authority = decodedAuthority,
        )
    }

    /**
     * Checks that the leading stream bytes begin with `%PDF-` within [HEADER_SNIFF_LIMIT_BYTES],
     * tolerating at most an optional UTF-8 BOM at offset 0 and ASCII whitespace preamble.
     */
    fun hasValidPdfHeader(bytes: ByteArray, length: Int): Boolean {
        if (length < PDF_MAGIC.size) {
            return false
        }
        val windowEnd = minOf(length, HEADER_SNIFF_LIMIT_BYTES)
        var offset = 0
        if (windowEnd >= 3 &&
            bytes[0] == 0xEF.toByte() &&
            bytes[1] == 0xBB.toByte() &&
            bytes[2] == 0xBF.toByte()
        ) {
            offset = 3
        }
        while (offset <= windowEnd - PDF_MAGIC.size) {
            if (matchesPdfMagic(bytes, offset)) {
                return true
            }
            val b = bytes[offset].toInt() and 0xFF
            if (b != 0x20 && b != 0x09 && b != 0x0D && b != 0x0A) {
                return false
            }
            offset += 1
        }
        return false
    }

    fun sanitizeDisplayName(rawName: String?, fallbackPath: String?): String {
        var name = extractLeafName(rawName)
        if (name.isEmpty()) {
            name = extractLeafName(fallbackPath)
        }
        if (name.isEmpty() || name == "." || name == "..") {
            name = "document.pdf"
        }
        if (!name.lowercase(Locale.ROOT).endsWith(".pdf")) {
            name = "$name.pdf"
        }
        return name
    }

    fun isLaunchCacheArtifactName(fileName: String?): Boolean {
        if (fileName == null) return false
        return fileName == PUBLISHED_LAUNCH_FILE_NAME ||
            (fileName.startsWith(TEMP_LAUNCH_FILE_PREFIX) && fileName.endsWith(TEMP_LAUNCH_FILE_SUFFIX))
    }

    private fun extractLeafName(candidate: String?): String {
        if (candidate.isNullOrBlank()) return ""
        val sanitized = buildString(candidate.length) {
            for (ch in candidate) {
                if (ch.code > 0x1F && ch.code != 0x7F) {
                    append(ch)
                }
            }
        }.trim()
        if (sanitized.isEmpty()) return ""
        val lastForward = sanitized.lastIndexOf('/')
        val lastBack = sanitized.lastIndexOf('\\')
        val cut = maxOf(lastForward, lastBack)
        val leaf = if (cut >= 0 && cut < sanitized.length - 1) {
            sanitized.substring(cut + 1).trim()
        } else if (cut == sanitized.length - 1) {
            ""
        } else {
            sanitized
        }
        return leaf
    }

    private fun matchesPdfMagic(bytes: ByteArray, offset: Int): Boolean {
        for (i in PDF_MAGIC.indices) {
            if (bytes[offset + i] != PDF_MAGIC[i]) {
                return false
            }
        }
        return true
    }

    private fun decodePercentStrict(input: String): String? {
        if (!input.contains('%')) {
            return input
        }
        val out = ByteArrayOutputStream(input.length)
        var i = 0
        while (i < input.length) {
            val ch = input[i]
            if (ch == '%') {
                if (i + 2 >= input.length) {
                    return null
                }
                val hi = Character.digit(input[i + 1], 16)
                val lo = Character.digit(input[i + 2], 16)
                if (hi < 0 || lo < 0) {
                    return null
                }
                val value = (hi shl 4) or lo
                if (value == 0) {
                    return null
                }
                out.write(value)
                i += 3
            } else {
                val utf8 = ch.toString().toByteArray(Charsets.UTF_8)
                out.write(utf8)
                i += 1
            }
        }
        return out.toByteArray().toString(Charsets.UTF_8)
    }
}
