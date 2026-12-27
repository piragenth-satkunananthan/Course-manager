package dev.piragenth.coursemanager.api

import android.os.Looper
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.lifecycle.viewModelScope
import dev.piragenth.coursemanager.BuildConfig
import dev.piragenth.coursemanager.EMAIL
import dev.piragenth.coursemanager.PASSWORD
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.SET_COOKIE
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.exampleText
import dev.piragenth.coursemanager.files.Fetched
import dev.piragenth.coursemanager.files.FileKind
import dev.piragenth.coursemanager.files.PickedFile
import dev.piragenth.coursemanager.files.StoredFile
import dev.piragenth.coursemanager.reminders.PhoneReminders
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.activity.ActivityFilter
import dev.piragenth.coursemanager.ui.deadlines.Drafts
import dev.piragenth.coursemanager.ui.notes.NoteViewModel
import dev.piragenth.coursemanager.ui.notes.edit.NoteWriting
import dev.piragenth.coursemanager.ui.settings.RecordingSettingsViewModel
import dev.piragenth.coursemanager.ui.settings.ReminderTimesViewModel
import dev.piragenth.coursemanager.ui.timetable.LinkDraft
import dev.piragenth.coursemanager.ui.timetable.TimesDraft
import dev.piragenth.coursemanager.waitUntil
import java.io.File
import java.time.LocalDate
import java.time.LocalTime
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonArray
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
            if (request.target == ASK && answered.status == 200) return server.pieces(checkNotNull(answered.reply).jsonArray.joinToString("") { "data: $it\n\n" })
            val storage = server.other.url("/upload").newBuilder().host("localhost").build().toString()
            return server.page(answered.status, answered.reply?.toString().orEmpty().replace("https://storage.example/upload", storage)).newBuilder().apply {
                if (signsIn) addHeader("Set-Cookie", SET_COOKIE)
                if (answered.status == 302) addHeader("Location", checkNotNull(server.link().headers["Location"])) // it isn't recorded: it is new every time
            }.build()
        }
    }

    private fun Sent.answeredFromExamples(): Sent {
        val (status, reply) = when {
            path == SIGN_IN -> 200 to example("sign-in")
            path == "/api/auth/sign-out" -> 200 to """{"success":true}"""
            path.startsWith("/api/v1/calendar?month=") -> 200 to example("calendar-${path.substringAfter("=")}")
            path == PretendServer.SETTINGS && body.orEmpty().contains("\"digestOn\":true") -> 200 to example("settings-reminders")
            path == PretendServer.SETTINGS && body.orEmpty().contains("\"name\"") -> 200 to example("settings-recorder-name")
            path == PretendServer.SETTINGS && body.orEmpty().contains("\"recording\"") -> 200 to example("settings-recording")
            path == PretendServer.SETTINGS -> 200 to example("settings-resumed")
            path == PretendServer.OLDER -> 200 to example("activity-older")
            path == PretendServer.activity("all") -> 200 to example("activity")
            path.startsWith(PretendServer.activity("")) -> 200 to example("activity-${path.substringAfter("=")}")
            path == ASK && method == "POST" -> 200 to exampleText("chat-events.txt").trim().split("\n\n").joinToString(prefix = "[", postfix = "]") { it.removePrefix("data: ") }
            path == PretendServer.search("se") -> 200 to example("search")
            path.startsWith("/api/v1/ai-batches/") -> 200 to example("batch-undone")
            path.startsWith("/api/v1/assistant/actions/") -> 200 to example("chat-undone")
            path.endsWith("/apply") -> 200 to example("chat-applied")
            path.endsWith("/cancel") -> 200 to example("chat-cancelled")
            path.endsWith("/resolve") -> 200 to example(if (field(body, "action") == "ignore") "unknown-ignore" else "unknown-nickname")
            path == PretendServer.ATTENDANCE -> 200 to example("attendance-all")
            path == PretendServer.classes(PretendServer.PRACTICAL) -> 200 to example("course-classes")
            method == "POST" && path == PretendServer.notes(PretendServer.PRACTICAL) -> 201 to example("note-new")
            path == PretendServer.notes(PretendServer.PRACTICAL) -> 200 to example("course-notes")
            method == "GET" && path == PretendServer.note(WITHOUT_FILES) -> 200 to example("note-new").replace(PretendServer.NOTE, WITHOUT_FILES)
            method == "GET" && path == PretendServer.note(PretendServer.NOTE) -> 200 to example("note")
            path.endsWith("/file") -> 302 to null
            method == "GET" -> 200 to example(path.substringAfterLast("/"))
            path == "/api/v1/online-classes" -> 204 to null
            path == "/api/v1/session-changes" && field(body, "kind") == "cancel" -> 201 to example("class-cancel")
            path == "/api/v1/session-changes" -> 201 to example(if (field(body, "kind") == "extra") "class-extra" else "class-move")
            method == "PATCH" && path.startsWith("/api/v1/session-changes/") -> 200 to example("class-move-edit")
            method == "PATCH" && path == PretendServer.note(PretendServer.NOTE) -> 200 to example("note-edit")
            path == "/api/v1/notes/${PretendServer.NOTE}/attachments" -> 201 to example("attachment-ticket")
            path.startsWith("/api/v1/attachments/") && path.endsWith("/complete") -> 200 to example("attachment")
            path == "/api/v1/attachments/$NO_ATTACHMENT" -> 404 to example("attachment-gone") // the replay has no storage to delete from
            method == "DELETE" || path == "/api/v1/phone" || path.endsWith("/dismiss") -> 204 to null
            path.endsWith("/status") -> 200 to when (val asked = field(body, "status")) {
                DeadlineItem.SUBMITTED -> example("assignment-status")
                else -> example("assignment-status")
                    .replace("\"submitted\"", if (asked == DeadlineItem.UNSUBMITTED) "\"todo\"" else "\"$asked\"")
                    .replace(Regex(""""submittedAt": "[^"]*""""), "\"submittedAt\": null")
            }
            path.endsWith("/undo") -> 200 to example("auto-change-undone")
            path == "/api/v1/attendance/bulk" -> 200 to if (body == "{}") """{"marked":3}""" else example("attendance-bulk")
            method == "POST" && path == "/api/v1/exams" -> 201 to example("exam-new")
            method == "POST" -> 201 to example(if (field(body, "possiblyMissedId") == null) "assignment-new" else "assignment-from-message")
            method == "PATCH" -> 200 to example(if (path.startsWith("/api/v1/exams/")) "exam-edit" else "assignment-edit")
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

    private fun StudentViewModel.exam() = Deadline(Deadline.EXAM, checkNotNull(loaded).exams.single { it.id == CA_TEST })

    /** Every list and page of the Activity Log. Returns the first. */
    private fun readActivity(): List<ActivityItem> {
        val log = StudentViewModel(server.parts).activity
        log.open()
        wait("Activity") { log.items != null }
        val first = checkNotNull(log.items)
        log.older()
        wait("older entries") { !log.hasOlder }
        for (filter in listOf(ActivityFilter.Changes, ActivityFilter.Attention)) {
            log.choose(filter)
            wait(filter.name) { log.items != null }
        }
        return first
    }

    /** What only an open screen reads. */
    private fun openScreens() {
        val model = StudentViewModel(server.parts)
        model.openAttendance()
        model.openCourse(PretendServer.PRACTICAL)
        wait("Attendance and a Course") { model.loaded?.run { attendance != null && course != null } == true }
        val drafts = Drafts()
        val adding = StudentViewModel(server.parts, drafts)
        adding.load()
        wait("the Courses") { adding.canChange && !adding.loading }
        adding.addNote(checkNotNull(adding.loaded).everyCourse.single { it.id == PretendServer.PRACTICAL })
        checkNotNull(adding.newNote).title.setTextAndPlaceCursorAtEnd("Week 7: Graphs")
        adding.saveNewNote()
        wait("a new Note") { drafts.note != null }
        val gone = NoteViewModel(server.parts.api, server.parts.files, WITHOUT_FILES, server.clock)
        gone.load()
        wait("the Note to delete") { gone.shown != null }
        gone.deleteNote()
        wait("a Note is deleted") { gone.noteDeleted }
    }

    /** A Note, an Attachment and a Class File. */
    private fun openFiles() {
        val note = NoteViewModel(server.parts.api, server.parts.files, PretendServer.NOTE, server.clock)
        note.load()
        wait("a Note") { note.shown != null }
        val files = listOf(StoredFile(FileKind.Attachment, PretendServer.PDF, "Trees, part 1.pdf"), StoredFile(FileKind.ClassFile, "00000000-0000-4000-8000-000000000801", "Example dates.pdf"))
        note.uploader.add(listOf(PickedFile("Trees, part 2.pdf", 5) { "%PDF-".byteInputStream() }))
        server.other.enqueue(server.page(201, ""))
        wait("an Attachment is added") { note.uploader.all.isEmpty() }
        val writing = NoteWriting(checkNotNull(note.shown).note, EMAIL, server.parts.api, note.viewModelScope, server.clock)
        val new = ApiJson.decodeFromString<NoteChange>(example("note-edit-request"))
        writing.saver.change(new.title, new.body)
        writing.saver.now()
        wait("a Note is written") { !writing.saver.unsaved }
        note.delete(Attachment(NO_ATTACHMENT, "Gone.pdf", "application/pdf", 1, null, server.clock.instant()))
        wait("an Attachment is deleted") { note.deleted != null }
        for (file in files) {
            server.sendFile(byteArrayOf(1))
            assertTrue(file.kind.name, runBlocking { server.parts.files.fetch(file) {} } is Fetched.Ready)
        }
    }

    /** The chat with every button on its cards, Search, and what Activity does with an Unknown Course and a whole batch. */
    private fun askAndSearch(activity: List<ActivityItem>) {
        val model = StudentViewModel(server.parts)
        model.load()
        model.chat.front(true)
        fun press(what: String, action: StudentViewModel.() -> Unit) {
            wait("ready for $what") { model.canChange && !model.loading && model.chat.asking == null && !model.chat.messages.isNullOrEmpty() }
            val before = writes()
            model.action()
            wait(what) { writes() > before }
        }
        press("ask") { chat.ask(checkNotNull(field(example("chat-request"), "text"))) }
        val cards = ApiJson.decodeFromString<AssistantChat>(example("chat")).messages
        press("undo in the chat") { undo(cards.flatMap { it.actions }.first { it.canUndo }) }
        val (cancelled, applied) = cards.mapNotNull { it.proposal }.filter { it.status == "open" }
        press("cancel") { cancel(cancelled) }
        press("apply") { apply(applied) }
        val unknown = activity.filterIsInstance<UnknownCourse>().single { it.status == "open" }
        press("nickname") { nicknameOf(unknown, checkNotNull(loaded).courses.single { it.id == field(example("unknown-nickname-request"), "courseId") }) }
        wait("nickname is done") { !model.isPressed(unknown.id) } // until then its buttons are off
        press("ignore") { ignore(unknown) }
        press("undo a batch") { undoBatch(activity.filterIsInstance<ClassFile>().first { it.changes.isNotEmpty() }.changes.first().batchId) }
        press("clear the chat") { clearChat() }
        model.search.look("se")
        model.search.again()
        wait("results") { model.search.found != null }
    }

    /** The five fields with a value, then what can be off turned off: null has to be accepted too. */
    private fun changeReminders(api: ApiClient) {
        val model = ReminderTimesViewModel(api)
        fun save(change: (ReminderTimes) -> ReminderTimes) {
            for (field in ReminderField.entries) model.choose(field) { it.with(change(it), setOf(field)) }
            model.save()
            wait("saved") { model.saved }
            model.shown()
        }
        model.load()
        wait("the reminder settings") { model.settings != null }
        save { it.copy(digestTime = LocalTime.parse("06:30"), reminderHours = 8, secondReminderHours = 48, quietStart = LocalTime.parse("22:30"), quietEnd = LocalTime.parse("06:00")) }
        save { it.copy(digestOn = false, secondReminderHours = null, quietStart = null, quietEnd = null) }
    }

    /** Each choice on its own, as the app sends them. */
    private fun changeRecording(api: ApiClient) {
        val model = RecordingSettingsViewModel(api)
        fun save(change: RecordingChange.Part) {
            model.save(change)
            wait("saved") { model.saved }
            model.shown()
        }
        model.load()
        wait("the recording settings") { model.picture != null }
        for (fps in listOf(25, 15)) save(RecordingChange.Part(fps = fps))
        for (quality in listOf("small", "high", "standard")) save(RecordingChange.Part(quality = quality))
        save(RecordingChange.Part(name = "Kavin (recorder)"))
    }

    /** Every change to one class, each on a class that no other one of them changes. */
    private fun changeClasses() {
        fun move(what: String, open: StudentViewModel.() -> Unit, fill: TimesDraft.() -> Unit) = act(what) {
            open()
            save((classDraft as TimesDraft).apply(fill))
        }
        fun link(what: String, link: String, every: Boolean) = act(what) {
            editLink(classWith(WITH_LINK))
            save((classDraft as LinkDraft).apply {
                this.link.setTextAndPlaceCursorAtEnd(link)
                this.every = every
            })
        }
        act("cancel a class") { cancelClass(classWith(MARKED_PRESENT)) }
        act("restore a class") { restoreClass(classWith(CANCELLED)) }
        val saturday = LocalDate.parse("2026-11-21")
        move("move a class", { reschedule(classWith(MARKED_ABSENT)) }) {
            date = saturday
            start = LocalTime.parse("14:00")
            end = LocalTime.parse("15:00")
            location.setTextAndPlaceCursorAtEnd("Hall 5")
        }
        move("move it again", { reschedule(classWith(MOVED)) }) { location.setTextAndPlaceCursorAtEnd("") }
        move("add an extra class", { addExtraClass() }) {
            courseId = "00000000-0000-4000-8000-000000000101"
            kind = "lab"
            date = saturday
            start = LocalTime.parse("10:00")
            end = LocalTime.parse("12:00")
            location.setTextAndPlaceCursorAtEnd("Lab 3")
        }
        link("a link for one class", "https://zoom.us/j/1234567890", every = false)
        link("a link for every week", "https://zoom.us/j/1234567891", every = true)
        act("remove a link") { removeLink(classWith(WITH_LINK), every = false) }
    }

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
            add(Deadline.ASSIGNMENT)
            val new = checkNotNull(draft)
            new.courseId = checkNotNull(loaded).courses.first().id
            new.title.setTextAndPlaceCursorAtEnd("Lab sheet 5")
            new.date = LocalDate.parse("2026-11-27")
            new.submitWhere.setTextAndPlaceCursorAtEnd("The lab office")
            new.isGroupWork = true
            new.description.setTextAndPlaceCursorAtEnd("Questions 5 to 8")
            save(new)
        }
        act("edit") {
            edit(Deadline(Deadline.ASSIGNMENT, report()))
            val changed = checkNotNull(draft)
            changed.title.setTextAndPlaceCursorAtEnd("Group report, final")
            save(changed)
        }
        act("delete") { delete(Deadline(Deadline.ASSIGNMENT, report())) }
        act("add an Exam") {
            add(Deadline.EXAM)
            val new = checkNotNull(draft)
            new.courseId = checkNotNull(loaded).courses.single { it.code == "EX2020" }.id
            new.title.setTextAndPlaceCursorAtEnd("CA test 2")
            new.kindLabel.setTextAndPlaceCursorAtEnd("Quiz")
            new.date = LocalDate.parse("2026-11-27")
            new.time = LocalTime.parse("14:00")
            new.location.setTextAndPlaceCursorAtEnd("Hall 4")
            new.topics.setTextAndPlaceCursorAtEnd("Weeks 7 to 10")
            save(new)
        }
        act("edit an Exam") {
            edit(exam())
            val changed = checkNotNull(draft)
            changed.date = null
            changed.time = null
            save(changed)
        }
        act("delete an Exam") { delete(exam()) }
        val activity = readActivity()
        val (missed, other) = activity.filterIsInstance<PossiblyMissed>()
        act("add from a message") {
            addFrom(missed, Deadline.ASSIGNMENT)
            val new = checkNotNull(draft)
            new.title.setTextAndPlaceCursorAtEnd("Lab sheet 5")
            new.date = LocalDate.parse("2026-11-27")
            save(new)
        }
        act("dismiss") { dismiss(other) }
        act("undo") { undo(activity.filterIsInstance<AutoChange>().first { it.canUndo }) }
        act("resume") { resumeAutoChanges() }
        for (mark in listOf("present", "excused")) act(mark) { mark(classWith(MARKED_ABSENT), mark) }
        act("absent") { mark(classWith(MARKED_PRESENT), "absent") }
        act("clear") { mark(classWith(MARKED_PRESENT), "present") }
        act("extra class") { mark(classWith(EXTRA_EXCUSED), "absent") }
        act("clear extra class") { mark(classWith(EXTRA_EXCUSED), "excused") }
        openScreens()
        openFiles()
        askAndSearch(activity)
        changeClasses()
        changeReminders(server.parts.api)
        changeRecording(server.parts.api)
        act("mark all") { markAllPresent(null) }
        act("mark all of a Course") { markAllPresent(checkNotNull(loaded).courses.single { it.code == "EX2030" }.id) }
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
        val calls = Regex("""\bapi\s*\.(get|link|put|patch|post|stream|delete)\b(?:<[^(]*>)?\(\s*"(/[^"]*)"""").findAll(code)
            .map { it.groupValues[1].uppercase().replace("LINK", "GET").replace("STREAM", "POST") to "/api/v1${it.groupValues[2]}" }.toList()
        assertEquals("a path isn't written in its call", Regex("""\bapi\s*\.(get|link|put|patch|post|stream|delete)\b""").findAll(code).count(), calls.size)
        val signInAndOut = Regex("""\bsend\("([A-Z]+)", "(/[^"]*)"""").findAll(code).map { it.groupValues[1] to it.groupValues[2] }.toList()
        assertEquals(2, signInAndOut.size)
        for ((method, path) in calls + signInAndOut) {
            val pattern = Regex(path.split(Regex("""\$\{[^}]*\}|\$\w+""")).joinToString("[^/?]+", transform = Regex::escape))
            assertTrue("$method $path. $AGAIN", recorded.any { it.method == method && pattern.matches(it.path) })
        }
    }

    private companion object {
        const val SIGN_IN = "/api/auth/sign-in/email"
        const val ASK = "/api/v1/assistant/messages"
        const val WITHOUT_FILES = "00000000-0000-4000-8000-000000000611"
        const val NO_ATTACHMENT = "00000000-0000-4000-8000-000000000699"
        const val REPORT = "00000000-0000-4000-8000-000000000303"
        const val CA_TEST = "00000000-0000-4000-8000-000000000311"
        const val MARKED_ABSENT = "00000000-0000-4000-8000-000000000201"
        const val MARKED_PRESENT = "00000000-0000-4000-8000-000000000202"
        const val WITH_LINK = "00000000-0000-4000-8000-000000000203"
        const val CANCELLED = "00000000-0000-4000-8000-000000000204"
        const val MOVED = "00000000-0000-4000-8000-000000000205"
        const val EXTRA_EXCUSED = "00000000-0000-4000-8000-000000000223"
        const val AGAIN = "Record again with RECORD=1. If this version is released, raise versionCode first."
        val PRETTY = Json { prettyPrint = true }
    }
}
