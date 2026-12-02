package org.intabtools.intabpdf.platform

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.intabtools.intabpdf.MainActivity
import java.io.InputStream

@CapacitorPlugin(name = "NativePdf")
class NativePdfPlugin : Plugin() {

    companion object {
        private const val TAG = "NativePdfPlugin"
    }

    private val requestManager = NativePdfRequestManager(
        onCancelActive = {
            MainActivity.getLaunchCoordinator().cancelActiveResolution()
        }
    )

    @PluginMethod
    fun resolvePdf(call: PluginCall) {
        val uriString = call.getString("uri")
        val appContext = context?.applicationContext
        if (appContext == null) {
            call.resolve(
                toJsResult(
                    NativePdfResolutionResult(
                        success = false,
                        errorCode = NativePdfErrorCode.READ_FAILED,
                        errorMessage = NativePdfErrorCode.READ_FAILED.userMessage,
                    )
                )
            )
            return
        }

        requestManager.submit(
            work = { cancelFlag ->
                val opener = ContentResolverPdfSourceOpener(appContext.contentResolver)
                MainActivity.getLaunchCoordinator().resolvePdf(
                    uriString = uriString,
                    ownPackageName = appContext.packageName,
                    cacheDir = appContext.cacheDir,
                    sourceOpener = opener,
                    externalCancelFlag = cancelFlag,
                )
            },
            deliverResult = { result ->
                try {
                    call.resolve(toJsResult(result))
                } catch (ex: Exception) {
                    Log.w(TAG, "Ignoring resolvePdf callback failure: ${ex.javaClass.simpleName}")
                }
            },
        )
    }

    @PluginMethod
    fun cancelResolve(call: PluginCall) {
        requestManager.cancelActive()
        val ret = JSObject()
        ret.put("cancelled", true)
        call.resolve(ret)
    }

    override fun handleOnDestroy() {
        requestManager.destroy()
        super.handleOnDestroy()
    }

    private fun toJsResult(result: NativePdfResolutionResult): JSObject {
        val ret = JSObject()
        ret.put("success", result.success)
        if (result.success && result.resolvedFile != null) {
            ret.put("name", result.displayName ?: "document.pdf")
            ret.put("fileUrl", Uri.fromFile(result.resolvedFile).toString())
        } else {
            val code = result.errorCode ?: NativePdfErrorCode.READ_FAILED
            ret.put("code", code.code)
            ret.put("error", result.errorMessage ?: code.userMessage)
            if (result.isCancelled) {
                ret.put("cancelled", true)
            }
        }
        return ret
    }

    class ContentResolverPdfSourceOpener(
        private val contentResolver: ContentResolver,
    ) : PdfSourceOpener {
        override fun queryMetadata(uriString: String): PdfSourceMetadata {
            val uri = Uri.parse(uriString)
            var displayName: String? = null
            var reportedSize: Long? = null
            try {
                contentResolver.query(
                    uri,
                    arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
                    null,
                    null,
                    null,
                )?.use { cursor ->
                    if (cursor.moveToFirst()) {
                        val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (nameIdx != -1 && !cursor.isNull(nameIdx)) {
                            displayName = cursor.getString(nameIdx)
                        }
                        val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                        if (sizeIdx != -1 && !cursor.isNull(sizeIdx)) {
                            val sizeVal = cursor.getLong(sizeIdx)
                            if (sizeVal >= 0L) {
                                reportedSize = sizeVal
                            }
                        }
                    }
                }
            } catch (secEx: SecurityException) {
                throw secEx
            } catch (_: Exception) {
                // Treat unreadable metadata as unknown; openInputStream and running byte counter still guard size.
            }
            return PdfSourceMetadata(displayName = displayName, reportedSizeBytes = reportedSize)
        }

        override fun openInputStream(uriString: String): InputStream? {
            return contentResolver.openInputStream(Uri.parse(uriString))
        }
    }
}
