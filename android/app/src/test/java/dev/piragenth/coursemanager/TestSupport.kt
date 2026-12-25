package dev.piragenth.coursemanager

import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.files.OpenedFiles
import dev.piragenth.coursemanager.files.StoredFiles
import dev.piragenth.coursemanager.reminders.Phone
import dev.piragenth.coursemanager.reminders.PhoneReminders
import dev.piragenth.coursemanager.session.SavedCopyStore
import dev.piragenth.coursemanager.session.SessionKey
import dev.piragenth.coursemanager.session.SessionState
import dev.piragenth.coursemanager.session.SessionStore
import dev.piragenth.coursemanager.session.Sessions
import dev.piragenth.coursemanager.updates.Updates
import java.io.File
import java.io.FileNotFoundException
import java.nio.charset.Charset
import java.time.Clock
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.temporal.TemporalAdjusters
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import kotlin.time.Duration
import kotlinx.coroutines.CompletableDeferred
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.QueueDispatcher
import mockwebserver3.RecordedRequest
import mockwebserver3.SocketEffect
import okhttp3.OkHttpClient
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import okio.Buffer
import org.junit.rules.ExternalResource
import org.junit.rules.TemporaryFolder

const val EMAIL = "student@example.com"
const val PASSWORD = "correct horse battery"

/** Made up, but shaped like the server's: a prefix, a dot and percent signs in the value. */
const val COOKIE = "__Secure-any-name.session_token=made-up-token.c2lnbmF0dXJl%3D"
const val SET_COOKIE = "$COOKIE; Max-Age=2592000; Path=/; HttpOnly; Secure; SameSite=Lax"

/** A key like Keystore's, held in memory: the JVM has no Android Keystore. */
class MemoryKey : SessionKey {
    private var key: SecretKey? = null
    var deleted = 0
        private set

    override fun get(): SecretKey = key ?: KeyGenerator.getInstance("AES").run { init(256); generateKey() }.also { key = it }

    override fun delete() {
        key = null
        deleted++
    }
}

/** "Now" in every example reply (tests/api-examples): 10:30 on Thursday 19 November in Colombo. */
val EXAMPLE_NOW: Instant = Instant.parse("2026-11-19T05:00:00Z")

/** A reply the server's own tests prove it sends. */
fun example(name: String) = exampleText("$name.json")

fun exampleText(file: String) = File("../../tests/api-examples/$file").readText()

class TestClock(var now: Instant = EXAMPLE_NOW) : Clock() {
    override fun instant() = now

    override fun getZone(): ZoneId = ZoneOffset.UTC

    override fun withZone(zone: ZoneId) = this
}

/**
 * This phone, without Google and Android. Until a test gives it an [address] it has none, so nothing about reminders reaches the
 * pretend server by itself.
 */
class FakePhone : Phone {
    lateinit var reminders: PhoneReminders
    override var allowed = true
    var address: String? = null
    var registered = 0
    var unregistered = 0

    /** A test that puts an unfinished one here makes Google slow. */
    var googleForgets: CompletableDeferred<Unit> = CompletableDeferred(Unit)
    val cancelled = CopyOnWriteArrayList<String>()

    /** The same for the next address. */
    var googleAnswers: CompletableDeferred<Unit> = CompletableDeferred(Unit)

    override suspend fun register() {
        registered++
        googleAnswers.await()
        address?.let { reminders.registered(it) }
    }

    override suspend fun unregister() {
        unregistered++
        googleForgets.await()
    }

    override fun cancel(type: String, id: String) {
        cancelled += "$type $id"
    }

    override fun cancelAll() {
        cancelled += "all"
    }
}

/** Stands in for the website's server, over real https, and for any other host. [opened]: where opened files are kept, if not with the rest. */
class PretendServer(private val opened: File? = null) : ExternalResource() {
    private val folder = TemporaryFolder()
    val ours = MockWebServer()
    val other = MockWebServer()
    val sessionFile get() = File(folder.root, "session")
    val copyFile get() = File(folder.root, "copy")
    val phoneFile get() = File(folder.root, "phone")
    val updateFile get() = File(folder.root, "update")
    /** What is on the disk, read at once. The app writes a new file and renames it, so one can go between the list and the reading: then all again. */
    val savedFiles: List<SavedFile>
        get() {
            repeat(100) {
                try {
                    return folder.root.walk().filter { it.isFile }.map { SavedFile(it.name, it.readBytes()) }.toList()
                } catch (_: FileNotFoundException) {
                    Thread.sleep(1)
                }
            }
            error("the app's files keep changing")
        }
    val key = MemoryKey()
    val phoneKey = MemoryKey()
    val phone = FakePhone()
    val clock = TestClock()

    /** Never, so that a slow test doesn't get the warning. A test that wants it sets this, then takes [newParts]. */
    var patience = Duration.INFINITE

    private val openedFolder get() = opened ?: File(folder.root, "opened")
    val openedFiles get() = openedFolder.listFiles().orEmpty().toList()

    /** How much the phone still has room for. */
    var free = Long.MAX_VALUE

    /** What the screens read by themselves, whenever they like: a new Student's. Everything else is answered in the order of [answer]. */
    val pages = ConcurrentHashMap(
        mapOf(DASHBOARD to page(200, example("dashboard-empty")), SETTINGS to page(200, example("settings-resumed"))) +
            LISTS.map { it to page(200, "[]") } +
            FILTERS.map { activity(it) to page(200, """{"items":[],"nextCursor":null}""") } +
            (ATTENDANCE to page(200, """{"courses":[],"occurrences":[]}""")) +
            (CHAT to page(200, NO_CHAT)),
    )

    /** An account with every kind of thing in it. */
    fun fullAccount(change: (String) -> String = { it }) {
        pages[DASHBOARD] = page(200, change(example("dashboard")))
        for (list in LISTS) pages[list] = page(200, change(example(list.substringAfterLast("/"))))
        for (filter in FILTERS) pages[activity(filter)] = page(200, change(example(if (filter == "all") "activity" else "activity-$filter")))
        pages[OLDER] = page(200, change(example("activity-older")))
        pages[ATTENDANCE] = page(200, change(example("attendance-all")))
        pages[classes(PRACTICAL)] = page(200, change(example("course-classes")))
        pages[notes(PRACTICAL)] = page(200, change(example("course-notes")))
        pages[note(NOTE)] = page(200, change(example("note")))
        pages[CHAT] = page(200, change(example("chat")))
        pages[search("se")] = page(200, change(example("search")))
        for (month in listOf("2026-11", "2026-12")) pages[calendar(month)] = page(200, change(example("calendar-$month")))
    }

    val pagesRead = CopyOnWriteArrayList<String>()
    private val queue = object : QueueDispatcher() {
        /** The next answer, if a test has given one already. */
        fun ready(): MockResponse? = responseQueue.poll()
    }
    private val requests = LinkedBlockingQueue<RecordedRequest>()

    /** Trusts the pretend servers' certificate, and is otherwise the app's own client. */
    lateinit var http: OkHttpClient
        private set
    lateinit var parts: AppParts
        private set

    override fun before() {
        folder.create()
        val certificate = HeldCertificate.Builder().addSubjectAlternativeName("localhost").addSubjectAlternativeName("127.0.0.1").build()
        val server = HandshakeCertificates.Builder().heldCertificate(certificate).build()
        val phone = HandshakeCertificates.Builder().addTrustedCertificate(certificate.certificate).build()
        ours.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val page = (pages[request.target] ?: emptyMonth(request.target) ?: emptyList(request.target)).takeIf { request.method == "GET" }
                if (page != null) return page.also { pagesRead += request.target }
                val reply = queue.ready() // before [request] tells the test: the test's next request may not take it
                requests += request
                return reply ?: queue.dispatch(request)
            }

            override fun peek() = queue.peek()

            override fun close() = queue.close()
        }
        listOf(ours, other).forEach {
            it.useHttps(server.sslSocketFactory())
            it.start()
        }
        http = OkHttpClient.Builder().sslSocketFactory(phone.sslSocketFactory(), phone.trustManager).build()
        parts = newParts()
    }

    /** A month no test has put in [pages], as the server sends it to a new Student. */
    private fun emptyMonth(target: String): MockResponse? {
        val month = target.substringAfter(calendar(""), "").ifEmpty { return null }
        val first = LocalDate.parse("$month-01").with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
        val days = (0L..41).joinToString { """{"date":"${first.plusDays(it)}","occurrences":[],"deadlines":[],"offDay":null}""" }
        return page(200, """{"month":"$month","days":[$days]}""")
    }

    /** Of a Course no test has put in [pages]. */
    private fun emptyList(target: String) = if (Regex("/api/v1/courses/[^/]+/(class-sessions|notes)").matches(target)) page(200, "[]") else null

    /** The app as it starts, with whatever is on the disk. */
    fun newParts(): AppParts {
        val opened = OpenedFiles(openedFolder)
        val sessions = Sessions(SessionStore(sessionFile, key), SavedCopyStore(copyFile), SessionStore(phoneFile, phoneKey), opened)
        val api = ApiClient(ours.url("/").newBuilder().host("localhost").build(), sessions, http)
        return AppParts(sessions, api, PhoneReminders(sessions, api, phone, patience).also { phone.reminders = it }, StoredFiles(api, sessions, opened, http) { free }, clock, lookEvery = java.time.Duration.ofMillis(50))
    }

    /** The released app, version 1, with [other] as GitHub. */
    fun withUpdates() = with(parts) { AppParts(sessions, api, reminders, files, clock, Updates(other.url("/releases/latest"), updateFile, clock, http, installed = 1)) }

    /** The app of a Student who is already signed in, and has answered whether to get reminders. */
    fun signedIn() {
        parts.sessions.load()
        parts.sessions.signedIn(mapOf(COOKIE.substringBefore("=") to COOKIE.substringAfter("=")))
        parts.sessions.changePhone { it + (PhoneReminders.ASKED to "yes") }
    }

    fun page(status: Int, body: String = "{}", delayMs: Long = 0) = MockResponse.Builder().code(status).body(body).headersDelay(delayMs, TimeUnit.MILLISECONDS).build()

    /** Our server's answer for a file: where it can be read, which is at [other]. */
    fun link(): MockResponse = page(302, "").newBuilder().addHeader("Location", other.url("/files/1?sp=r&sig=a%2Bb%3D").newBuilder().host("localhost").build()).build()

    /** Our server's answer to a file that is to be added: it goes to [other]. */
    fun ticket(): MockResponse = page(201, example("attachment-ticket").replace("https://storage.example/upload", other.url("/upload?sp=c&sig=a%2Bb%3D").newBuilder().host("localhost").build().toString()))

    /** The file itself, from [other]. */
    fun sendFile(bytes: ByteArray, change: MockResponse.Builder.() -> Unit = {}) =
        other.enqueue(MockResponse.Builder().code(200).body(Buffer().write(bytes)).apply(change).build())

    /** An answer in the chat, piece by piece. */
    fun pieces(text: String = exampleText("chat-events.txt")): MockResponse = MockResponse.Builder().addHeader("Content-Type", "text/event-stream").body(text).throttleBody(200, 1, TimeUnit.MILLISECONDS).build()

    /** The request arrives, and the connection breaks halfway through the answer. */
    fun lostConnection() = page(200).newBuilder().onResponseBody(SocketEffect.CloseSocket()).build()

    fun answer(status: Int, body: String = "{}", vararg headers: Pair<String, String>, delayMs: Long = 0) =
        answer(page(status, body, delayMs).newBuilder().apply { headers.forEach { (n, v) -> addHeader(n, v) } }.build())

    fun answer(reply: MockResponse) = queue.enqueue(reply)

    /** From now on there is no server to reach. */
    fun disconnect() = ours.close()

    /** The next request that wasn't one of [pages]. */
    fun request(): RecordedRequest = checkNotNull(requests.poll(5, TimeUnit.SECONDS)) { "no request came" }

    fun noMoreRequests() = requests.isEmpty()

    override fun after() {
        ours.close()
        other.close()
        http.dispatcher.executorService.shutdown()
        http.connectionPool.evictAll()
        folder.delete()
    }

    companion object {
        const val DASHBOARD = "/api/v1/dashboard"
        const val SETTINGS = "/api/v1/settings"
        const val ATTENDANCE = "/api/v1/attendance?show=all"

        /** The Course whose page has an example, a Practical Course. */
        const val PRACTICAL = "00000000-0000-4000-8000-000000000110"

        fun classes(courseId: String) = "/api/v1/courses/$courseId/class-sessions"

        fun notes(courseId: String) = "/api/v1/courses/$courseId/notes"

        /** The Note that has an example, and its first Attachment. */
        const val NOTE = "00000000-0000-4000-8000-000000000612"
        const val PDF = "00000000-0000-4000-8000-000000000621"

        fun note(id: String) = "/api/v1/notes/$id"

        fun attachment(id: String) = "/api/v1/attachments/$id/file"

        const val CLASS_FILE = "/api/v1/class-files/00000000-0000-4000-8000-000000000801/file"

        const val CHAT = "/api/v1/assistant/chat"
        const val NO_CHAT = """{"answering":false,"messages":[]}"""

        fun search(words: String) = "/api/v1/search?q=$words"

        fun calendar(month: String) = "/api/v1/calendar?month=$month"

        fun activity(filter: String) = "/api/v1/activity?filter=$filter"

        /** The page after the example, asked for with its cursor. */
        val OLDER = activity("all") + "&cursor=2026-11-16T04%3A42%3A00.000Z%7C00000000-0000-4000-8000-000000000569"
        val FILTERS = listOf("all", "changes", "attention")
        val LISTS = listOf("assignments", "exams", "courses", "semesters").map { "/api/v1/$it" }
    }
}

class SavedFile(val name: String, private val bytes: ByteArray) {
    fun readBytes() = bytes

    fun readText(charset: Charset = Charsets.UTF_8) = bytes.toString(charset)
}

val Sessions.isSignedIn get() = state.value is SessionState.SignedIn

/** What the menu in the top bar opens. */
fun ComposeTestRule.openFromMore(name: String) {
    onNodeWithContentDescription("More").performClick()
    onNode(hasText(name) and hasAnyAncestor(isPopup())).performClick()
}

fun ComposeTestRule.openAppSettings() = openFromMore("App settings")

/** For what happens on another thread. */
fun waitUntil(what: String, done: () -> Boolean) {
    val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
    while (!done()) {
        check(System.nanoTime() < end) { "not yet: $what" }
        Thread.sleep(10)
    }
}
