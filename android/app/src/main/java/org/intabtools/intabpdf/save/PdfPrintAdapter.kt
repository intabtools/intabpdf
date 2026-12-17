package org.intabtools.intabpdf.save

import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import java.io.FileInputStream
import java.io.OutputStream
import java.util.concurrent.ExecutorService
import java.util.concurrent.RejectedExecutionException

// The system can request the document repeatedly while the user changes options.
internal fun copyPrintPdf(source: FileInputStream, target: OutputStream, cancelled: () -> Boolean) {
    source.channel.position(0)
    val buffer = ByteArray(64 * 1024)
    while (!cancelled()) {
        val count = source.read(buffer)
        if (count < 0) break
        target.write(buffer, 0, count)
    }
}

internal class PdfPrintAdapter(
    private val source: FileInputStream,
    private val pageCount: Int,
    private val executor: ExecutorService,
) : PrintDocumentAdapter() {
    override fun onLayout(
        oldAttributes: PrintAttributes?,
        newAttributes: PrintAttributes,
        signal: CancellationSignal,
        callback: LayoutResultCallback,
        extras: Bundle?,
    ) {
        if (signal.isCanceled) return callback.onLayoutCancelled()
        val info = PrintDocumentInfo.Builder("document.pdf")
            .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
            .setPageCount(pageCount)
            .build()
        callback.onLayoutFinished(info, false)
    }

    override fun onWrite(
        pages: Array<out PageRange>,
        destination: ParcelFileDescriptor,
        signal: CancellationSignal,
        callback: WriteResultCallback,
    ) {
        // A pre-paginated PDF is copied intact. Report the actual full range
        // so the spooler can select the pages requested by the user.
        try {
            executor.execute {
                val written = runCatching {
                    ParcelFileDescriptor.AutoCloseOutputStream(destination).use { output ->
                        copyPrintPdf(source, output) { signal.isCanceled }
                    }
                }
                when {
                    signal.isCanceled -> callback.onWriteCancelled()
                    written.isFailure -> callback.onWriteFailed("Could not send PDF to the print service.")
                    else -> callback.onWriteFinished(arrayOf(PageRange.ALL_PAGES))
                }
            }
        } catch (_: RejectedExecutionException) {
            runCatching { destination.close() }
            callback.onWriteCancelled()
        }
    }

    override fun onFinish() {
        runCatching { source.close() }
    }
}
