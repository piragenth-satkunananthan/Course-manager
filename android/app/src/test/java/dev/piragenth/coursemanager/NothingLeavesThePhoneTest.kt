package dev.piragenth.coursemanager

import android.content.ComponentName
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import androidx.core.content.FileProvider
import dev.piragenth.coursemanager.files.StoredFileProvider
import dev.piragenth.coursemanager.reminders.ReminderService
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.xmlpull.v1.XmlPullParser

@RunWith(RobolectricTestRunner::class)
class NothingLeavesThePhoneTest {
    private val app = RuntimeEnvironment.getApplication()

    @Test
    fun `cloud backup is off, and both backup and transfer leave out every folder an app can have`() {
        assertEquals(0, app.applicationInfo.flags and ApplicationInfo.FLAG_ALLOW_BACKUP)
        val left = mutableMapOf<String, MutableSet<String>>()
        val xml = app.resources.getXml(R.xml.data_extraction_rules)
        var section = ""
        while (xml.next() != XmlPullParser.END_DOCUMENT) {
            if (xml.eventType != XmlPullParser.START_TAG) continue
            when (xml.name) {
                "data-extraction-rules" -> Unit
                "exclude" -> {
                    assertEquals(".", xml.getAttributeValue(null, "path"))
                    left.getValue(section) += xml.getAttributeValue(null, "domain")
                }
                "include" -> error("nothing may be included")
                else -> {
                    section = xml.name
                    left[section] = mutableSetOf()
                }
            }
        }
        val everything = setOf(
            "root", "file", "database", "sharedpref", "external",
            "device_root", "device_file", "device_database", "device_sharedpref",
        )
        assertEquals(mapOf("cloud-backup" to everything, "device-transfer" to everything), left)
        // The rules count only if the manifest names them, which the running app can't be asked.
        assertTrue(File("src/main/AndroidManifest.xml").readText().contains("""android:dataExtractionRules="@xml/data_extraction_rules""""))
    }

    @Test
    fun `plain http is not allowed`() {
        assertEquals(0, app.applicationInfo.flags and ApplicationInfo.FLAG_USES_CLEARTEXT_TRAFFIC)
        assertTrue(BuildConfig.SERVER.startsWith("https://"))
        assertFalse(BuildConfig.SERVER.endsWith("/"))
    }

    @Test
    fun `Google hears nothing before the Student agrees, and shows nothing for the app`() {
        val info = app.packageManager.getApplicationInfo(app.packageName, PackageManager.GET_META_DATA).metaData
        val flags = listOf(
            "firebase_messaging_installation_id_enabled", "firebase_messaging_auto_init_enabled",
            "firebase_analytics_collection_enabled", "firebase_messaging_notification_delegation_enabled",
        )
        assertEquals(listOf(true, false, false, false), flags.map { info.getBoolean(it, it != flags.first()) })
        val service = app.packageManager.getServiceInfo(ComponentName(app, ReminderService::class.java), 0)
        assertFalse(service.exported)
    }

    @Test
    fun `the test build doesn't use the final name`() {
        assertEquals("dev.piragenth.coursemanager.test", app.packageName)
    }

    @Test
    fun `nothing is written to the phone's log`() {
        val logs = Regex("""\bLog\.|\bprint(ln)?\(|printStackTrace|HttpLoggingInterceptor|java\.util\.logging""")
        val sources = File("src/main/java").walk().filter { it.isFile }.toList()
        assertTrue(sources.isNotEmpty())
        assertEquals(emptyList<String>(), sources.filter { logs.containsMatchIn(it.readText()) }.map { it.name })
    }

    @Test
    fun `only opened files can be given to another app, one at a time, and they are in the cache`() {
        val provider = app.packageManager.getProviderInfo(ComponentName(app, StoredFileProvider::class.java), 0)
        assertFalse(provider.exported)
        assertTrue(provider.grantUriPermissions)
        assertEquals("${app.packageName}.files", provider.authority) // the test build and the app can be on one phone
        fun share(file: File) = FileProvider.getUriForFile(app, provider.authority, file)
        val opened = CourseManager.openedFiles(app).new()
        assertTrue(opened.path.startsWith("${app.cacheDir.path}/files/"))
        assertEquals("content", share(opened).scheme)
        for (own in listOf(File(app.noBackupFilesDir, "session"), File(app.filesDir, "x"), File(app.cacheDir, "x"), File(app.cacheDir, "files/../x"))) {
            assertThrows(own.path, IllegalArgumentException::class.java) { share(own) }
        }
    }

    @Test
    fun `the session, the offline copy and the reminders' key are kept in the no-backup folder`() {
        val files = listOf("session", "copy", "phone").map { File(app.noBackupFilesDir, it) }
        files.forEach { it.writeText("damaged") } // unreadable ones are deleted, which shows where the app looks
        CourseManager.sessions(app).load()
        files.forEach { assertFalse(it.name, it.exists()) }
    }
}
