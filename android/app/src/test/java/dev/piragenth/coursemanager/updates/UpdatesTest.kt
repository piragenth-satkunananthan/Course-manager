package dev.piragenth.coursemanager.updates

import dev.piragenth.coursemanager.EXAMPLE_NOW
import dev.piragenth.coursemanager.PretendServer
import java.io.File
import java.time.Duration
import java.time.Instant
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** [PretendServer.other] is GitHub here. */
@RunWith(RobolectricTestRunner::class)
class UpdatesTest {
    @get:Rule
    val server = PretendServer()

    @get:Rule
    val folder = TemporaryFolder()

    private val clock get() = server.clock

    /** The app as it starts, with whatever is on the disk. */
    private fun updates(installed: Int = 1) =
        Updates(server.other.url("/repos/student/app/releases/latest"), File(folder.root, "update"), clock, server.http, installed)

    private fun release(tag: String, more: String = "") = """{"url":"https://github.example","tag_name":"$tag"$more}"""

    private fun gitHub(status: Int, body: String) = server.other.enqueue(server.page(status, body))

    private fun Updates.asked(): Int? = runBlocking {
        refresh()
        newer.value
    }

    private val questions get() = server.other.requestCount

    private fun nextDay() {
        clock.now += Duration.ofDays(1)
    }

    @Test
    fun `a higher version is available, and the same or a lower one isn't`() {
        gitHub(200, release("android-10"))
        assertEquals(10, updates(installed = 9).asked())
        for (tag in listOf("android-9", "android-8")) {
            nextDay()
            gitHub(200, release(tag))
            assertNull(tag, updates(installed = 9).asked())
        }
        assertEquals(3, questions)
    }

    @Test
    fun `it asks once a day - not again the same day, also after a restart, and again the next day`() {
        clock.now = Instant.parse("2026-11-19T18:29:00Z") // 23:59 in Colombo
        gitHub(200, release("android-2"))
        val updates = updates()
        assertEquals(2, updates.asked())
        assertEquals(2, updates.asked())
        assertEquals(2, updates().asked())
        assertEquals(1, questions)
        clock.now = Instant.parse("2026-11-19T18:31:00Z") // 00:01
        gitHub(200, release("android-3"))
        assertEquals(3, updates().asked())
        assertEquals(2, questions)
    }

    @Test
    fun `a clock that was a year ahead doesn't stop it`() {
        clock.now = EXAMPLE_NOW + Duration.ofDays(365)
        gitHub(200, release("android-1"))
        assertNull(updates().asked())
        clock.now = EXAMPLE_NOW
        gitHub(200, release("android-2"))
        assertEquals(2, updates().asked())
    }

    @Test
    fun `no answer changes nothing, and the next opening asks again`() {
        gitHub(200, release("android-2"))
        val updates = updates()
        assertEquals(2, updates.asked())
        nextDay()
        server.other.enqueue(server.lostConnection())
        assertEquals(2, updates.asked())
        gitHub(200, release("android-3"))
        assertEquals(3, updates.asked())
        nextDay()
        server.other.close()
        assertEquals(3, updates.asked())
        assertEquals(3, updates().asked())
    }

    @Test
    fun `a full rate limit, a 404, a 500, broken JSON and an endless answer change nothing, and count as today's question`() {
        gitHub(200, release("android-2"))
        assertEquals(2, updates().asked())
        val endless = """{"more":"${"x".repeat(2 shl 20)}","tag_name":"android-3"}"""
        val answers = listOf(403, 429, 404, 500).map { it to release("android-3") } + listOf(200 to "<html>", 200 to "[]", 200 to "{}", 200 to endless)
        for ((n, answer) in answers.withIndex()) {
            nextDay()
            gitHub(answer.first, answer.second)
            val what = "${answer.first} ${answer.second.take(20)}"
            assertEquals(what, 2, updates().asked())
            assertEquals(what, 2, updates().asked())
            assertEquals(what, n + 2, questions)
        }
    }

    @Test
    fun `a draft, a pre-release and a tag that isn't ours are not a version`() {
        val answers = listOf(release("android-5", ""","draft":true"""), release("android-5", ""","prerelease":true""")) +
            listOf("v5", "android-", "android-05", "android-0", "android--5", "android-5-rc1", "my-android-5", "android-5\\n", "android-99999999999").map(::release)
        for (answer in answers) {
            nextDay()
            gitHub(200, answer)
            assertNull(answer, updates().asked())
        }
        assertEquals(answers.size, questions)
    }

    @Test
    fun `what was found shows offline the next time, and goes away once that version is installed`() {
        gitHub(200, release("android-2"))
        assertEquals(2, updates().asked())
        server.other.close()
        nextDay()
        assertEquals(2, updates().asked())
        assertNull(updates(installed = 2).asked())
    }

    @Test
    fun `a damaged file counts as none`() {
        File(folder.root, "update").writeText("damaged")
        gitHub(200, release("android-2"))
        assertEquals(2, updates().asked())
        assertEquals("""{"asked":"2026-11-19","version":2}""", File(folder.root, "update").readText())
    }

    @Test
    fun `GitHub is told nothing about the Student`() {
        server.signedIn()
        gitHub(200, release("android-2"))
        updates().asked()
        val request = server.other.takeRequest()
        assertEquals("GET /repos/student/app/releases/latest", "${request.method} ${request.target}")
        assertEquals(0L, request.bodySize)
        val headers = request.headers.names().filterNot { it.startsWith(":") }.toSet()
        assertEquals(emptySet<String>(), headers - setOf("Host", "Connection", "Accept", "Accept-Encoding", "User-Agent").flatMap { listOf(it, it.lowercase()) }.toSet())
        assertEquals("application/vnd.github+json", request.headers["Accept"])
        assertTrue(checkNotNull(request.headers["User-Agent"]).startsWith("okhttp/"))
    }

    @Test
    fun `the download's address comes from the number alone`() {
        gitHub(200, release("android-5", ""","html_url":"https://evil.example","assets":[{"browser_download_url":"https://evil.example/a.apk"}]"""))
        val address = Updates.download(checkNotNull(updates().asked())).toString()
        assertEquals("https://github.com/piragenth-satkunananthan/Course-manager/releases/download/android-5/course-manager-5.apk", address)
        val workflow = File("../../.github/workflows/android-release.yml").readText()
        assertTrue(workflow.contains("""apk="course-manager-${'$'}VERSION.apk""""))
        assertTrue(workflow.contains("""gh release create "android-${'$'}VERSION" "${'$'}apk""""))
    }
}
