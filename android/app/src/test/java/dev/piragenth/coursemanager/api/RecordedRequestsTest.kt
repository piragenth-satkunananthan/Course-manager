package dev.piragenth.coursemanager.api

import android.os.Looper
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import dev.piragenth.coursemanager.BuildConfig
import dev.piragenth.coursemanager.EMAIL
import dev.piragenth.coursemanager.PASSWORD
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.SET_COOKIE
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.reminders.PhoneReminders
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.waitUntil
import java.io.File
import java.time.LocalDate
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.RecordedRequest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeFalse
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/**
 * Everything this version of the app sends, in tests/app-requests/<versionCode>.json. The server's tests send it again for
 * every released version (app-requests.test.ts). How to record is in android/README.md.
 */
@RunWith(RobolectricTestRunner::class)
class RecordedRequestsTest {
    @get:Rule
    val server = PretendServer()

    /** One request, with the reply the app was tested with. */
    @Serializable
    private data class Sent(val method: String, val path: String, val contentType: String?, val body: String?, val status: Int, val reply: JsonElement?) {
        val request get() = listOf(method, path, contentType, body)
    }

    private val recording = System.getenv("RECORD") == "1"
    private val file = File("../../tests/app-requests/${BuildConfig.VERSION_CODE}.json")
    private val recorded = if (!recording && file.exists()) Json.decodeFromString<List<Sent>>(file.readText()) else emptyList()
    private val requests = CopyOnWriteArrayList<RecordedRequest>()
    private val sent = CopyOnWriteArrayList<Sent>()

    /** The recorded reply. While recording, and for a request that isn't recorded, the server's example. */
    private val answers = object : Dispatcher() {
        override fun dispatch(request: RecordedRequest): MockResponse {
            val now = Sent(request.method, request.target, request.headers["Content-Type"], request.body?.utf8()?.ifEmpty { null }, 0, null)
            val answered = recorded.find { it.request == now.request } ?: now.answeredFromExamples()
            requests += request
            sent += answered
            val signsIn = request.target == SIGN_IN
            return server.page(answered.status, answered.reply?.toString().orEmpty()).newBuilder().apply { if (signsIn) addHeader("Set-Cookie", SET_COOKIE) }.build()
        }
    }

    private fun Sent.answeredFromExamples(): Sent {
        val (status, reply) = when {
            path == SIGN_IN -> 200 to example("sign-in")
            path == "/api/auth/sign-out" -> 200 to """{"success":true}"""
            path.startsWith("/api/v1/calendar?month=") -> 200 to example("calendar-${path.substringAfter("=")}")
            path == PretendServer.SETTINGS -> 200 to example("settings-resumed")
            method == "GET" -> 200 to example(path.substringAfterLast("/"))
            method == "DELETE" || path == "/api/v1/phone" -> 204 to null
            path.endsWith("/status") -> 200 to when (val asked = field(body, "status")) {
                DeadlineItem.SUBMITTED -> example("assignment-status")
                else -> example("assignment-status")
                    .replace("\"submitted\"", if (asked == DeadlineItem.UNSUBMITTED) "\"todo\"" else "\"$asked\"")
                    .replace(Regex(""""submittedAt": "[^"]*""""), "\"submittedAt\": null")
            }
            method == "POST" -> 201 to example("assignment-new")
            method == "PATCH" -> 200 to example("assignment-edit")
            else -> 200 to example(if (field(body, "sessionChangeId") == null) "attendance-weekly" else "attendance-extra")
        }
        return copy(status = status, reply = reply?.let(Json::parseToJsonElement))
    }

    private fun field(body: String?, name: String) = Json.parseToJsonElement(checkNotNull(body)).jsonObject[name]?.jsonPrimitive?.content

    private fun wait(what: String, done: () -> Boolean) = waitUntil(what) {
        shadowOf(Looper.getMainLooper()).idle()
        done()
    }

    private fun writes() = sent.count { it.method != "GET" }

    /** On a screen that has just loaded, so a change carries the version from the examples. */
    private fun act(what: String, action: StudentViewModel.() -> Unit) {
        val model = StudentViewModel(server.parts)
        model.load()
        wait("loaded for $what") { model.canChange && !model.loading }
        val before = writes()
        model.action()
        wait(what) { writes() > before }
    }

    private fun StudentViewModel.report() = checkNotNull(loaded).assignments.single { it.id == REPORT }

    /** One of today's classes that have begun, because the server takes no mark before that. */
    private fun StudentViewModel.classWith(id: String) =
        checkNotNull(loaded).days.getValue(today).classes.single { it.classSessionId == id || it.sessionChangeId == id }

    /** Everything the Student can do, through the app's own code. */
    private fun useEverything() {
        val sessions = server.parts.sessions
        val api = server.parts.api
        val reminders = server.parts.reminders
        sessions.load()
        runBlocking { assertEquals(SignInResult.SignedIn, api.signIn(EMAIL, PASSWORD)) }
        for (status in listOf(DeadlineItem.SUBMITTED, "in_progress", DeadlineItem.UNSUBMITTED)) act(status) { setStatus(report(), status) }
        act("add") {
            addAssignment()
            val new = checkNotNull(draft)
            new.courseId = checkNotNull(loaded).courses.first().id
            new.title.setTextAndPlaceCursorAtEnd("Lab sheet 5")
            new.dueDate = LocalDate.parse("2026-11-27")
            new.submitWhere.setTextAndPlaceCursorAtEnd("The lab office")
            new.isGroupWork = true
            new.description.setTextAndPlaceCursorAtEnd("Questions 5 to 8")
            save(new)
        }
        act("edit") {
            editAssignment(report())
            val changed = checkNotNull(draft)
            changed.title.setTextAndPlaceCursorAtEnd("Group report, final")
            save(changed)
        }
        act("delete") { delete(report()) }
        act("resume") { resumeAutoChanges() }
        for (mark in listOf("present", "excused")) act(mark) { mark(classWith(MARKED_ABSENT), mark) }
        act("absent") { mark(classWith(MARKED_PRESENT), "absent") }
        act("clear") { mark(classWith(MARKED_PRESENT), "present") }
        act("extra class") { mark(classWith(EXTRA_EXCUSED), "absent") }
        act("clear extra class") { mark(classWith(EXTRA_EXCUSED), "excused") }
        val phone = example("phone-request")
        sessions.changePhone { it + mapOf(PhoneReminders.ASKED to "yes", PhoneReminders.KEY to checkNotNull(field(phone, "key"))) }
        runBlocking {
            reminders.registered(checkNotNull(field(phone, "address")))
            reminders.signingOut()
            assertTrue(api.signOut())
        }
    }

    @Test
    fun `the app sends what is recorded for this version`() {
        server.ours.dispatcher = answers
        useEverything()
        for (request in requests) {
            assertNotNull(request.target, request.headers["Origin"])
            assertEquals(request.target, request.target != SIGN_IN, request.headers["Cookie"] != null)
        }
        val all = sent.distinctBy { it.request }.sortedBy { "${it.path} ${it.method} ${it.body}" }
        if (recording) {
            file.parentFile?.mkdirs()
            file.writeText(PRETTY.encodeToString(all) + "\n")
        } else {
            assertEquals(AGAIN, recorded.joinToString("\n") { "${it.request}" }, all.joinToString("\n") { "${it.request}" })
        }
    }

    @Test
    fun `every request in the app's code is recorded`() {
        assumeFalse(recording)
        val code = File("src/main/java").walk().filter { it.isFile }.joinToString("\n") { it.readText() }
        val calls = Regex("""\bapi\s*\.(get|put|patch|post|delete)\b(?:<[^(]*>)?\(\s*"(/[^"]*)"""").findAll(code)
            .map { it.groupValues[1].uppercase() to "/api/v1${it.groupValues[2]}" }.toList()
        assertEquals("a path isn't written in its call", Regex("""\bapi\s*\.(get|put|patch|post|delete)\b""").findAll(code).count(), calls.size)
        val signInAndOut = Regex("""\bsend\("([A-Z]+)", "(/[^"]*)"""").findAll(code).map { it.groupValues[1] to it.groupValues[2] }.toList()
        assertEquals(2, signInAndOut.size)
        for ((method, path) in calls + signInAndOut) {
            val pattern = Regex(path.split(Regex("""\$\{[^}]*\}|\$\w+""")).joinToString("[^/?]+", transform = Regex::escape))
            assertTrue("$method $path. $AGAIN", recorded.any { it.method == method && pattern.matches(it.path) })
        }
    }

    private companion object {
        const val SIGN_IN = "/api/auth/sign-in/email"
        const val REPORT = "00000000-0000-4000-8000-000000000303"
        const val MARKED_ABSENT = "00000000-0000-4000-8000-000000000201"
        const val MARKED_PRESENT = "00000000-0000-4000-8000-000000000202"
        const val EXTRA_EXCUSED = "00000000-0000-4000-8000-000000000223"
        const val AGAIN = "Record again with RECORD=1. If this version is released, raise versionCode first."
        val PRETTY = Json { prettyPrint = true }
    }
}
