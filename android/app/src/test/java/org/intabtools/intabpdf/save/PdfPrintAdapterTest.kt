package org.intabtools.intabpdf.save

import java.io.ByteArrayOutputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class PdfPrintAdapterTest {
    @get:Rule val temp = TemporaryFolder()

    @Test
    fun printStreamRewindsAfterCancellationAndSurvivesPrivateFileRemoval() {
        val bytes = ByteArray(200000) { it.toByte() }
        val file = temp.newFile().also { it.writeBytes(bytes) }
        file.inputStream().use { input ->
            assertTrue(file.delete())
            val cancelled = ByteArrayOutputStream()
            copyPrintPdf(input, cancelled) { cancelled.size() > 0 }
            assertEquals(65536, cancelled.size())
            repeat(2) {
                val copy = ByteArrayOutputStream()
                copyPrintPdf(input, copy) { false }
                assertArrayEquals(bytes, copy.toByteArray())
            }
        }
    }
}
