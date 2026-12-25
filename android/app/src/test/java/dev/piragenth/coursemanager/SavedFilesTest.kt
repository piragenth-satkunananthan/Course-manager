package dev.piragenth.coursemanager

import java.io.File
import kotlin.concurrent.thread
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The tests that look for private text on the disk must see every file, even while the app is saving one. */
@RunWith(RobolectricTestRunner::class)
class SavedFilesTest {
    @get:Rule
    val server = PretendServer()

    @Test
    fun `a file that is being replaced is read all the same`() {
        val folder = checkNotNull(server.copyFile.parentFile)
        server.copyFile.writeText("saved")
        val until = System.nanoTime() + 1_000_000_000
        val app = thread {
            while (System.nanoTime() < until) File(folder, "copy.new").apply { writeText("saved") }.renameTo(server.copyFile)
        }
        while (app.isAlive) {
            val read = server.savedFiles.associate { it.name to it.readText() } // the new file too, which goes when it is renamed
            assertEquals("saved", read["copy"])
        }
        app.join()
    }
}
