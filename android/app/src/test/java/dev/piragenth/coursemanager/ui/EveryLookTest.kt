package dev.piragenth.coursemanager.ui

import android.Manifest
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModelProvider
import dev.piragenth.coursemanager.BuildConfig
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.openAppSettings
import dev.piragenth.coursemanager.openFromMore
import dev.piragenth.coursemanager.reminders.PhoneReminders
import dev.piragenth.coursemanager.reminders.ReminderTap
import dev.piragenth.coursemanager.reminders.Taps
import dev.piragenth.coursemanager.ui.activity.ACTIVITY_LIST
import dev.piragenth.coursemanager.ui.ask.CHAT_LIST
import dev.piragenth.coursemanager.ui.attendance.ATTENDANCE_LIST
import dev.piragenth.coursemanager.ui.courses.COURSE
import dev.piragenth.coursemanager.ui.courses.COURSES_LIST
import dev.piragenth.coursemanager.ui.deadlines.DEADLINES_LIST
import dev.piragenth.coursemanager.ui.home.HOME_LIST
import dev.piragenth.coursemanager.ui.notes.FilesApp
import dev.piragenth.coursemanager.ui.notes.NOTE
import dev.piragenth.coursemanager.ui.notes.choose
import dev.piragenth.coursemanager.ui.notes.edit.WRITING
import dev.piragenth.coursemanager.ui.search.SEARCH_LIST
import dev.piragenth.coursemanager.ui.theme.AppTheme
import dev.piragenth.coursemanager.ui.theme.Colour
import dev.piragenth.coursemanager.ui.timetable.TIMETABLE_LIST
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.time.Duration.Companion.milliseconds
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Each screen and state, light and dark, at normal and 200% text, on a screen as small as the phone's. */
@RunWith(ParameterizedRobolectricTestRunner::class)
class EveryLookTest(private val dark: Boolean, private val textSize: Float) {
    @get:Rule(order = 0)
    val look = object : ExternalResource() {
        override fun before() {
            RuntimeEnvironment.setQualifiers(if (dark) "+night" else "+notnight")
            RuntimeEnvironment.setFontScale(textSize)
        }
    }

    @get:Rule(order = 1)
    val server = PretendServer(opened = File(RuntimeEnvironment.getApplication().cacheDir, "files"))

    @get:Rule(order = 2)
    val screen = createAndroidComposeRule<ComponentActivity>()

    private fun open() = screen.setContent { AppTheme { App(server.parts) } }

    private fun waitFor(text: String) = screen.waitUntil(10_000) { screen.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }

    /** The dialog on top of another one. */
    private fun checkDialog(name: String, vararg texts: String) {
        screen.waitForIdle()
        System.getenv("LOOKS")?.let { folder ->
            val dialogs = screen.onAllNodes(isDialog())
            val bitmap = dialogs[dialogs.fetchSemanticsNodes().size - 1].captureToImage().asAndroidBitmap()
            val look = "$name-${if (dark) "dark" else "light"}-${(textSize * 100).toInt()}-sdk${android.os.Build.VERSION.SDK_INT}"
            File(folder, "$look.png").outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
        }
        for (text in texts) screen.onNodeWithText(text).assertIsDisplayed()
    }

    /** Everything can be reached and read, no text is cut off, and everything tappable is at least 48 dp. */
    private fun check(name: String, vararg texts: String) {
        screen.waitForIdle()
        picture(name)
        for (text in texts) {
            val node = screen.onNodeWithText(text, useUnmergedTree = true)
            if (node.fetchSemanticsNode().canScroll()) node.performScrollTo()
            node.assertIsDisplayed()
            val visible = node.fetchSemanticsNode().let { it.boundsInRoot.height >= it.size.height - 1 && it.boundsInRoot.width >= it.size.width - 1 }
            assertTrue("$name: \"$text\" is partly hidden", visible)
            val layouts = mutableListOf<TextLayoutResult>()
            assertEquals(true, node.fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action?.invoke(layouts))
            val shown = layouts.single()
            val whole = !shown.didOverflowHeight &&
                (0 until shown.lineCount).all { !shown.isLineEllipsized(it) && shown.getLineRight(it) <= shown.size.width + 1 }
            assertTrue("$name: \"$text\" is cut off", whole)
        }
        val tappable = screen.onAllNodes(hasClickAction())
        repeat(tappable.fetchSemanticsNodes().size) {
            val node = tappable[it].fetchSemanticsNode()
            // Half scrolled away, it has half a touch area. It is measured in the picture that shows all of it.
            if (node.boundsInRoot.height < node.size.height || node.boundsInRoot.width < node.size.width) return@repeat
            val (width, height) = node.touchBoundsInRoot.size
            with(screen.density) {
                assertTrue("$name: ${node.config} is $width x $height", height.toDp() >= 47.9.dp && width.toDp() >= 47.9.dp)
            }
        }
    }

    /** Inside something that scrolls. A dialog's text that scrolls by itself is all there already. */
    private fun SemanticsNode.canScroll() = generateSequence(parent) { it.parent }.any { SemanticsActions.ScrollBy in it.config }

    /** The page has the scheme's background. With LOOKS set to a folder, the pictures are kept there to look at. */
    private fun picture(name: String) {
        val dialog = screen.onAllNodes(isDialog()).fetchSemanticsNodes().isNotEmpty()
        val bitmap = screen.onAllNodes(if (dialog) isDialog() else isRoot())[0].captureToImage().asAndroidBitmap()
        if (!dialog) assertEquals(Colour.Background.of(dark).toArgb(), bitmap.getPixel(2, 2))
        System.getenv("LOOKS")?.let { folder ->
            val look = "$name-${if (dark) "dark" else "light"}-${(textSize * 100).toInt()}-sdk${android.os.Build.VERSION.SDK_INT}"
            File(folder, "$look.png").outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    @Test
    fun `sign in`() {
        server.parts.sessions.load()
        open()
        check("sign-in", screen.activity.getString(R.string.app_name), "Sign in to see what's due.", "Email (required)", "Password (required)", "Sign in", "Forgot password?")
    }

    @Test
    fun `sign in with every message`() {
        server.parts.sessions.load()
        open()
        screen.onNodeWithText("Sign in").performScrollTo().performClick()
        check("sign-in-empty-fields", "Enter your email", "Enter your password")
    }

    @Test
    fun `sign in after the server ended the session`() {
        server.signedIn()
        server.parts.sessions.ended(checkNotNull(server.parts.sessions.session))
        open()
        check("sign-in-ended", "You were signed out. Sign in again.", "Sign in", "Forgot password?")
    }

    private fun checkHome(name: String, vararg texts: String) = checkList(HOME_LIST, name, *texts)

    /** Every text on the way down a list: nothing is cut off, whatever the size. */
    private fun checkList(list: String, name: String, vararg texts: String) {
        screen.waitUntil(10_000) { screen.onAllNodes(hasTestTag(list)).fetchSemanticsNodes().isNotEmpty() }
        for ((n, text) in texts.withIndex()) {
            screen.onNodeWithTag(list).performScrollToNode(hasText(text))
            check("$name-$n", text)
        }
    }

    @Test
    fun home() {
        server.signedIn()
        server.fullAccount()
        open()
        checkHome(
            "home",
            "WhatsApp disconnected since 09:45. New announcements aren't being read.", "Resume", "Today · Thu 19 Nov", "EX2050 Lecture",
            "EX2030 attendance: 44% (min 80%). You can't reach 80% even if you attend every class left.", "Overdue (2)", "Reading summary",
            "Lab sheet 4", "Check these (4)", "Group report: due Wed 18 Nov → Thu 19 Nov, 16:30", "Exams with date TBA (1)",
            "Recent changes (48 h)",
        )
    }

    @Test
    fun `an empty home, and one that couldn't load`() {
        server.signedIn()
        server.pages[PretendServer.DASHBOARD] = server.page(500)
        open()
        waitFor("Try again")
        check("home-failed", "Something went wrong. Try again.", "Try again", "Open the website")
        server.pages[PretendServer.DASHBOARD] = server.page(200, example("dashboard-empty"))
        screen.onNodeWithText("Try again").performClick()
        waitFor("No classes today.")
        checkHome("home-empty", "No classes today.", "Nothing due in the next 14 days.")
    }

    @Test
    fun `offline, from the saved copy`() {
        server.signedIn()
        server.fullAccount()
        open()
        waitFor("WhatsApp disconnected since 09:45. New announcements aren't being read.")
        server.disconnect()
        screen.onNodeWithContentDescription("Refresh").performClick()
        val offline = "Offline. Last updated 10:30. Changes are off until you're connected."
        waitFor(offline)
        check("offline", offline, "Try again")
    }

    @Test
    fun `deadlines, their details, and an empty list`() {
        server.signedIn()
        server.fullAccount()
        open()
        waitFor("WhatsApp disconnected since 09:45. New announcements aren't being read.")
        check("tabs", "Deadlines")
        screen.onNodeWithText("Deadlines").performClick()
        checkList(DEADLINES_LIST, "deadlines", "Assignments", "All Courses", "Overdue (2)", "Reading summary", "This week (2)", "Lab sheet 4")
        screen.onNodeWithTag(DEADLINES_LIST).performScrollToNode(hasText("Lab sheet 3"))
        screen.onNodeWithText("Lab sheet 3").performClick()
        waitFor("Questions 1 to 4")
        check("details", "Where to submit", "The course page", "Questions 1 to 4", "In progress", "Edit", "Delete")
        screen.onNodeWithText("Delete").performScrollTo().performClick()
        waitFor("Delete Lab sheet 3?")
        checkDialog("delete", "Delete Lab sheet 3?", "Its reminders stop. This can't be undone.", "Cancel", "Delete Assignment")
    }

    private fun openTimetable() {
        screen.onNodeWithText("Timetable").performClick()
        screen.waitUntil(10_000) { screen.onAllNodes(hasTestTag(TIMETABLE_LIST)).fetchSemanticsNodes().isNotEmpty() && screen.onAllNodes(hasTestTag(HOME_LIST)).fetchSemanticsNodes().isEmpty() }
    }

    @Test
    fun `timetable, a day with nothing, one that failed, and offline`() {
        server.signedIn()
        server.fullAccount()
        open()
        waitFor("WhatsApp disconnected since 09:45. New announcements aren't being read.")
        openTimetable()
        for (tab in listOf("Home", "Deadlines")) check("timetable-tabs", tab)
        checkList(TIMETABLE_LIST, "timetable", "EX2060 Lab", "EX2070 Tutorial", "EX2050 Lecture", "Example Holiday (Holiday). No other classes.", "Due", "Group report")
        repeat(2) { screen.onNodeWithContentDescription("Next day").performClick() }
        check("timetable-empty", "Sat 21 Nov", "Today", "No classes on Sat 21 Nov.")
        server.pages[PretendServer.calendar("2026-12")] = server.page(500)
        repeat(16) { screen.onNodeWithContentDescription("Next day").performClick() }
        waitFor("This day couldn't be loaded. Try again.")
        check("timetable-failed", "Mon 7 Dec", "This day couldn't be loaded. Try again.", "Try again")
        server.disconnect()
        screen.onNodeWithText("Try again").performClick()
        waitFor("Connect to see this day.")
        check("timetable-offline", "Connect to see this day.", "Offline. Last updated 10:30. Changes are off until you're connected.")
    }

    private fun openFull() {
        server.signedIn()
        server.fullAccount()
        open()
        waitFor("WhatsApp disconnected since 09:45. New announcements aren't being read.")
    }

    @Test
    fun `the month, one that failed, and offline`() {
        openFull()
        openTimetable()
        screen.onNodeWithText("Month").performClick()
        screen.waitUntil(10_000) { screen.onAllNodes(hasContentDescription("Thu 19 Nov", substring = true)).fetchSemanticsNodes().isNotEmpty() }
        check("month", "Day", "Month", "November 2026")
        screen.onNode(hasContentDescription("Sun 6 Dec", substring = true)).performScrollTo()
        check("month-end")
        server.pages[PretendServer.calendar("2026-12")] = server.page(500)
        screen.onNodeWithContentDescription("Next month").performClick()
        waitFor("This month couldn't be loaded. Try again.")
        check("month-failed", "December 2026", "This month", "This month couldn't be loaded. Try again.")
        server.disconnect()
        screen.onNodeWithText("Try again").performClick()
        waitFor("Connect to see this month.")
        check("month-offline", "Connect to see this month.")
    }

    @Test
    fun `the More menu`() {
        openFull()
        screen.onNodeWithContentDescription("More").performClick()
        screen.waitForIdle()
        for (item in listOf("Courses", "Attendance", "App settings")) {
            val node = screen.onNode(hasText(item) and hasAnyAncestor(isPopup())).assertIsDisplayed().fetchSemanticsNode()
            with(screen.density) { assertTrue(item, node.size.height.toDp() >= 47.9.dp) }
        }
    }

    @Test
    fun `attendance to mark, its question, and all`() {
        openFull()
        screen.openFromMore("Attendance")
        checkList(
            ATTENDANCE_LIST, "attendance", "To mark", "Attendance: 100% · min 80% · You can miss 4 more",
            "Pick your Session Group on the website so only your classes count.", "Attendance: 44% · min 80% · The minimum can't be reached",
            "Below the minimum", "This assumes you attend every class left.", "Mark all shown as Present", "Mon 9 Nov",
        )
        screen.onNodeWithTag(ATTENDANCE_LIST).performScrollToNode(hasText("Mark all shown as Present"))
        screen.onNodeWithText("Mark all shown as Present").performClick()
        waitFor("Mark 3 classes in all Courses as Present?")
        checkDialog("attendance-question", "Mark 3 classes in all Courses as Present?", "Mark as Present", "Cancel")
        screen.onNodeWithText("Cancel").performClick()
        screen.onNodeWithTag(ATTENDANCE_LIST).performScrollToNode(hasText("All"))
        screen.onNodeWithText("All").performClick()
        checkList(ATTENDANCE_LIST, "attendance-all", "Mon 2 Nov", "Tue 15 Sept")
    }

    @Test
    fun `attendance that failed, and offline`() {
        openFull()
        server.pages[PretendServer.ATTENDANCE] = server.page(500)
        screen.openFromMore("Attendance")
        waitFor("Your Attendance couldn't be loaded. Try again.")
        check("attendance-failed", "Your Attendance couldn't be loaded. Try again.", "Try again")
        server.disconnect()
        screen.onNodeWithText("Try again").performClick()
        waitFor("Connect to see your Attendance.")
        check("attendance-offline", "Connect to see your Attendance.")
    }

    /** Once its classes and Notes are there: they come after the rest. */
    private fun openCourse(name: String) {
        screen.onNodeWithText(name).performClick()
        screen.waitUntil(10_000) {
            screen.waitForIdle()
            screen.onAllNodes(hasTestTag(COURSE)).fetchSemanticsNodes().isNotEmpty() &&
                screen.onAllNodes(hasContentDescription("Refresh") and isEnabled()).fetchSemanticsNodes().isNotEmpty()
        }
    }

    @Test
    fun `courses with Archived open, an archived Course, and one with everything`() {
        openFull()
        screen.openFromMore("Courses")
        checkList(COURSES_LIST, "courses", "Semester 1", "EX2011 Example Course 1 Practical", "Dr Example", "Short course", "Archived (2)")
        screen.onNodeWithText("Archived (2)").performClick()
        checkList(COURSES_LIST, "courses-archived", "EX1090 Example Course 9", "Last Semester")
        screen.onNodeWithTag(COURSES_LIST).performScrollToNode(hasText("EX1090 Example Course 9"))
        openCourse("EX1090 Example Course 9")
        checkList(COURSE, "course-archived", "Archived", "No weekly classes yet.", "Exam of an archived Semester", "No Notes yet.")
        screen.onNodeWithContentDescription("Back").performClick()
        screen.waitUntil(10_000) { screen.onAllNodes(hasTestTag(COURSE)).fetchSemanticsNodes().isEmpty() }
        screen.onNodeWithTag(COURSES_LIST).performScrollToNode(hasText("EX2011 Example Course 1 Practical"))
        openCourse("EX2011 Example Course 1 Practical")
        checkList(
            COURSE, "course", "EX2011 Example Course 1 Practical", "example lab, practical 1", "Practical of EX2010", "Edit on the website",
            "Tuesday 13:00 to 15:00 Lab", "Every 2 weeks from week 2 · from 14 Sept until 2 Oct · Lab 3 · Group A", "Other Session Group",
            "No Deadlines for EX2011.", "Week 5: Trees", "Open Notes on the website",
        )
        screen.onNodeWithTag(COURSE).performScrollToNode(hasText("Practical of EX2010"))
        openCourse("Practical of EX2010")
        checkList(COURSE, "course-theory", "Practical Course: EX2011", "Lab sheet 3", "CA test 1")
    }

    private fun openNote() {
        screen.openFromMore("Courses")
        screen.waitUntil(10_000) { screen.onAllNodes(hasTestTag(COURSES_LIST)).fetchSemanticsNodes().isNotEmpty() }
        screen.onNodeWithTag(COURSES_LIST).performScrollToNode(hasText("EX2011 Example Course 1 Practical"))
        openCourse("EX2011 Example Course 1 Practical")
        screen.onNodeWithTag(COURSE).performScrollToNode(hasText("Week 5: Trees"))
        screen.onNodeWithText("Week 5: Trees").performClick()
    }

    /** With other blocks in the example's Note. */
    private fun noteWith(blocks: String) {
        val reply = example("note")
        val from = reply.indexOf("\"body\": {")
        val changed = reply.replaceRange(from, reply.indexOf("\"version\"", from), "\"body\": {\"type\":\"doc\",\"content\":[$blocks]},\n  ")
        server.pages[PretendServer.note(PretendServer.NOTE)] = server.page(200, changed)
    }

    @Test
    fun `a Note with everything in it`() {
        openFull()
        openNote()
        for ((n, text) in listOf(
            "Week 5: Trees", "What a tree is", "A tree has nodes", "Read the chapter", "Kinds", "Complete", "Filled from the left", "Used by most databases.",
            "Remember:", "def depth(node):", "Exam: old rule", "Edit on the website", "Trees, part 1.pdf", "மரங்கள்", "Whiteboard.PNG",
        ).withIndex()) {
            screen.waitUntil(10_000) { screen.onAllNodes(hasTestTag(NOTE)).fetchSemanticsNodes().isNotEmpty() }
            screen.onNodeWithTag(NOTE).performScrollToNode(hasText(text, substring = true))
            check("note-$n")
        }
    }

    @Test
    fun `lists nine deep, a long word and a part it can't show`() {
        openFull()
        fun list(depth: Int): String = """{"type":"${if (depth % 2 == 0) "orderedList" else "bulletList"}","content":[{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"Depth $depth of the lists"}]}${if (depth < 9) "," + list(depth + 1) else ""}]}]}"""
        noteWith(list(1) + """,{"type":"image"},{"type":"paragraph","content":[{"type":"text","text":"${"unbreakable".repeat(12)}"}]}""")
        openNote()
        checkList(NOTE, "note-deep", "Depth 1 of the lists", "Depth 9 of the lists", "The app can't show something here. Open this Note on the website to see it.")
        screen.onNodeWithTag(NOTE).performScrollToNode(hasText("unbreakable", substring = true))
        check("note-deep-word")
    }

    @Test
    fun `a Note that is gone, and offline`() {
        openFull()
        server.pages[PretendServer.note(PretendServer.NOTE)] = server.page(404, """{"error":{"code":"NOT_FOUND","message":"x"}}""")
        openNote()
        waitFor("This Note isn't there any more.")
        check("note-gone", "This Note isn't there any more.")
        server.disconnect()
        screen.onNodeWithContentDescription("Refresh").performClick()
        waitFor("Notes aren't kept on this phone. Connect to read them.")
        check("note-offline", "Notes aren't kept on this phone. Connect to read them.", "Try again")
    }

    @Test
    fun `writing a Note`() {
        openFull()
        openNote()
        screen.waitUntil(10_000) { screen.onAllNodes(hasTestTag(NOTE)).fetchSemanticsNodes().isNotEmpty() }
        check("note-with-edit")
        screen.onNodeWithContentDescription("Edit").performClick()
        screen.waitUntil(10_000) { screen.onAllNodes(hasTestTag(WRITING)).fetchSemanticsNodes().isNotEmpty() }
        check("writing-top")
        screen.onNodeWithTag(WRITING).performScrollToNode(hasText("def depth", substring = true))
        check("writing-code")
        screen.onNodeWithTag(WRITING).performScrollToNode(hasText("What a tree is", substring = true))
        screen.onNodeWithText("What a tree is", substring = true).performClick()
        server.answer(409, example("note-changed"))
        screen.onNodeWithContentDescription("Heading").performClick()
        screen.activityRule.scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED) // saves at once
        screen.activityRule.scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED)
        waitFor("This Note was changed on another device.")
        check("writing-changed", "This Note was changed on another device.", "Keep mine", "Load the other version", "Not saved")
        screen.onNodeWithText("Load the other version").performClick()
        checkDialog("writing-load", "Replace your text with the other version?", "Your unsaved text will be lost.", "Replace")
        screen.onNodeWithText("Cancel").performClick()
        screen.onNodeWithContentDescription("Link").performClick()
        checkDialog("writing-link", "Leave the address empty to remove the link.", "Save link")
        screen.onNodeWithText("Cancel").performClick()
        screen.onNodeWithContentDescription("Back").performClick()
        checkDialog("writing-leaving", "Discard what isn't saved?", "Your last changes to this Note aren't on the server yet.", "Keep editing", "Discard")
    }

    @Test
    fun `adding and deleting a Note`() {
        openFull()
        openNote()
        screen.waitUntil(10_000) { screen.onAllNodes(hasTestTag(NOTE)).fetchSemanticsNodes().isNotEmpty() }
        check("note-bar")
        screen.onNodeWithContentDescription("Actions for this Note").performClick()
        screen.onNodeWithText("Delete Note").performClick()
        checkDialog("note-delete", "Delete Week 5: Trees?", "The Note and its 5 Attachments are deleted. It can't be undone.", "Cancel", "Delete")
        screen.onNodeWithText("Cancel").performClick()
        screen.onNodeWithContentDescription("Back").performClick()
        checkList(COURSE, "note-add", "Add Note")
        screen.onNodeWithText("Add Note").performClick()
        checkDialog("note-new", "Add a Note to EX2011", "Cancel")
        server.answer(server.lostConnection())
        screen.onNode(hasText("Note title") and hasSetTextAction()).performTextInput("Graphs")
        screen.onNode(hasText("Add Note") and hasAnyAncestor(isDialog())).performClick()
        waitFor("No answer from the server, so the Note may have been added all the same. Look at the list before you add it again.")
        checkDialog("note-unsure", "Cancel")
    }

    @Test
    fun `adding and deleting Attachments`() {
        openFull()
        openNote()
        screen.waitUntil(10_000) { screen.onAllNodes(hasTestTag(NOTE)).fetchSemanticsNodes().isNotEmpty() }
        screen.onNodeWithTag(NOTE).performScrollToNode(hasText("Add Attachment"))
        check("attachments", "Add Attachment")
        server.answer(server.ticket())
        server.other.enqueue(server.page(201, "", delayMs = 60_000))
        screen.onNodeWithText("Add Attachment").performClick()
        fun file(name: String) = FilesApp.file(name, 3) { ByteArrayInputStream(ByteArray(3)) }
        screen.activity.choose(file("மரங்கள் Notes.zip"), FilesApp.file("Locked.pdf", 3) { throw IOException("no") }, file("Trees, part 2.pdf"))
        screen.waitUntil(10_000) { screen.waitForIdle(); server.other.requestCount == 1 }
        val refused = "Only PDF, Word, Excel, PowerPoint and photo (PNG or JPG) Attachments can be added"
        checkList(NOTE, "attachment-refused", refused)
        checkList(NOTE, "attachment-unreadable", "The phone couldn't read this file. Try again, or choose it again.")
        screen.onNodeWithTag(NOTE).performScrollToNode(hasContentDescription("Adding Trees, part 2.pdf"))
        check("attachment-adding")
        screen.onNodeWithContentDescription("Back").performClick()
        checkDialog("attachment-leaving", "Stop adding Attachments?", "Keep adding", "Stop")
        screen.onNodeWithText("Keep adding").performClick()
        screen.onNodeWithTag(NOTE).performScrollToNode(hasContentDescription("Actions for Lab answers.docx"))
        screen.onNodeWithContentDescription("Actions for Lab answers.docx").performClick()
        screen.onNodeWithText("Delete").performClick()
        checkDialog("attachment-delete", "Delete Lab answers.docx?", "The Attachment is deleted. It can't be undone.", "Cancel", "Delete")
    }

    @Test
    fun `a file on its way, and each way one doesn't open`() {
        val name = "மரங்கள் \"Trees\".pptx"
        val file = PretendServer.attachment("00000000-0000-4000-8000-000000000624")
        openFull()
        openNote()
        screen.waitUntil(10_000) { screen.onAllNodes(hasTestTag(NOTE)).fetchSemanticsNodes().isNotEmpty() }
        fun tapFile() {
            screen.onNodeWithTag(NOTE).performScrollToNode(hasText(name))
            screen.onNodeWithText(name).performClick()
        }
        server.pages[file] = server.link()
        server.sendFile(ByteArray(1_000_000)) { throttleBody(100_000, 1, TimeUnit.SECONDS) }
        tapFile()
        screen.waitUntil(10_000) { screen.waitForIdle(); server.openedFiles.any { it.length() > 0 } }
        screen.onNodeWithTag(NOTE).performScrollToNode(hasContentDescription("Opening…"))
        check("file-opening")
        server.pages[file] = server.page(404, """{"error":{"code":"NOT_FOUND","message":"x"}}""")
        screen.onNodeWithTag(NOTE).performScrollToNode(hasText("Marks.xlsx"))
        server.pages[PretendServer.attachment("00000000-0000-4000-8000-000000000623")] = server.page(500)
        screen.onNodeWithText("Marks.xlsx").performClick() // stops the first
        waitFor("Couldn't open Marks.xlsx. Try again.")
        tapFile()
        waitFor("$name isn't there any more.")
        checkList(NOTE, "file-gone", "$name isn't there any more.")
        server.free = 0
        server.pages[file] = server.link()
        server.sendFile(ByteArray(10))
        tapFile()
        waitFor("There isn't enough space on this phone for $name. Free some space and try again.")
        checkList(NOTE, "file-no-space", "There isn't enough space on this phone for $name. Free some space and try again.")
    }

    private fun openAsk(chat: String? = null) {
        openFull()
        if (chat != null) server.pages[PretendServer.CHAT] = server.page(200, chat)
        screen.openFromMore("Ask")
        screen.waitUntil(10_000) { screen.onAllNodes(hasTestTag(CHAT_LIST)).fetchSemanticsNodes().isNotEmpty() }
    }

    @Test
    fun `the chat with every card`() {
        openAsk()
        waitFor("Nothing has changed yet. Apply this?")
        checkList(
            CHAT_LIST, "chat", "Move Lab sheet 4 to Friday, delete EX2090 and mark today's lecture", "Lab sheet 4: due Thu 19 Nov → Fri 20 Nov", "This can't be undone",
            "What's due this week?", "Week 5: Trees", "Which one?", "Cancelled: nothing was changed", "• EX2010 Group report: submitted",
        )
        screen.onNodeWithText("Clear chat").performClick()
        checkDialog("chat-clear", "Clear this chat?")
    }

    @Test
    fun `a new chat, an answer on its way, and none`() {
        openAsk(PretendServer.NO_CHAT)
        waitFor("What's due this week?")
        check("chat-new", "What's due this week?", "How many more classes can I miss?", "Sent to NVIDIA's AI. Check important dates.")
        server.pages[PretendServer.CHAT] = server.page(200, """{"answering":true,"messages":[]}""")
        server.answer(server.lostConnection())
        screen.onNodeWithText("What's due this week?").performClick()
        val waiting = "Still answering. The connection dropped for a moment, so the answer comes all at once."
        waitFor(waiting)
        check("chat-waiting", waiting)
        server.pages[PretendServer.CHAT] = server.page(200, PretendServer.NO_CHAT)
        waitFor("No answer came. Send it again if you still need it.")
        check("chat-no-answer", "No answer came. Send it again if you still need it.")
    }

    private fun search(words: String) {
        openFull()
        screen.openFromMore("Search")
        screen.waitUntil(10_000) { screen.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().isNotEmpty() }
        screen.onNode(hasSetTextAction()).performTextInput(words)
    }

    @Test
    fun `what Search finds`() {
        search("se")
        waitFor("Courses (10)")
        checkList(SEARCH_LIST, "search", "Courses (10)", "Assignments (2)", "Exams (2)", "Notes (1)", "Week 5: Trees")
    }

    @Test
    fun `Search finds nothing, and fails`() {
        server.pages[PretendServer.search("zz")] = server.page(200, example("search-none"))
        search("zz")
        val none = "No results for “zz”. Search looks at titles and Note text, not inside Attachments."
        waitFor(none)
        check("search-none", none)
        server.disconnect()
        screen.onNode(hasSetTextAction()).performTextInput("z")
        waitFor("Search needs a connection.")
        check("search-offline", "Search needs a connection.", "Try again")
    }

    @Test
    fun `the questions of Activity`() {
        openFull()
        screen.onNode(hasText("Activity") and hasClickAction()).performClick()
        screen.waitUntil(10_000) { screen.onAllNodes(hasTestTag(ACTIVITY_LIST)).fetchSemanticsNodes().isNotEmpty() }
        screen.waitUntil(10_000) { screen.onAllNodesWithText("This might be a deadline").fetchSemanticsNodes().isNotEmpty() || screen.onAllNodes(hasText("Undo:", substring = true) or hasText("Undo")).fetchSemanticsNodes().isNotEmpty() }
        checkList(ACTIVITY_LIST, "activity-unknown", "Nickname of…")
        screen.onNodeWithText("Nickname of…").performClick()
        checkDialog("activity-which-course", "Which Course is “EXTRA”?", "Save", "Cancel")
        screen.onNode(hasText("Cancel") and hasAnyAncestor(isDialog())).performClick()
        screen.onNodeWithTag(ACTIVITY_LIST).performScrollToNode(hasText("Undo all (2)"))
        screen.onNodeWithText("Undo all (2)").performClick()
        checkDialog("activity-undo-all", "Undo all 2 changes from this file?", "Undo 2 changes")
    }

    @Test
    fun `courses without any`() {
        server.signedIn()
        open()
        waitFor("No classes today.")
        screen.openFromMore("Courses")
        waitFor("Add a Course on the website")
        check("courses-empty", "No Courses yet. Assignments and Exams belong to a Course, so add one first.", "Add a Course on the website")
    }

    @Test
    fun `a class's details, with a mark that was refused`() {
        server.signedIn()
        server.fullAccount()
        open()
        waitFor("WhatsApp disconnected since 09:45. New announcements aren't being read.")
        openTimetable()
        screen.onNodeWithTag(TIMETABLE_LIST).performScrollToNode(hasText("EX2020 Tutorial"))
        screen.onNodeWithText("EX2020 Tutorial").performClick()
        waitFor("Open Zoom")
        check("class", "Thu 19 Nov, 10:00 to 11:00", "Session Group", "Open Zoom", "Edit on the website")
        server.answer(400, example("attendance-not-started"))
        screen.onNode(hasContentDescription("Mark EX2020 Tutorial Present") and hasAnyAncestor(isDialog())).performScrollTo().performClick()
        screen.waitUntil(10_000) { screen.onAllNodes(hasText("This class hasn't started yet") and hasAnyAncestor(isDialog())).fetchSemanticsNodes().isNotEmpty() }
        screen.onNode(hasText("This class hasn't started yet") and hasAnyAncestor(isDialog())).performScrollTo()
        picture("class-refused")
    }

    @Test
    fun `the details of a class that was recorded in part`() {
        server.signedIn()
        server.fullAccount { it.replace(Regex("null(,\\s+\"recordingError\": \"not recorded)"), "\"https://drive.example/part\"$1") }
        open()
        waitFor("WhatsApp disconnected since 09:45. New announcements aren't being read.")
        openTimetable()
        screen.onNodeWithTag(TIMETABLE_LIST).performScrollToNode(hasText("EX2060 Lab"))
        screen.onNodeWithText("EX2060 Lab").performClick()
        waitFor("Open the Recording")
        check("class-recorded", "Open the Recording", "Not all recorded: overlapped", "Edit on the website")
    }

    private fun openClass(name: String) {
        server.signedIn()
        server.fullAccount()
        open()
        waitFor("WhatsApp disconnected since 09:45. New announcements aren't being read.")
        openTimetable()
        screen.onNodeWithTag(TIMETABLE_LIST).performScrollToNode(hasText(name))
        screen.onNodeWithText(name).performClick()
        waitFor("Edit on the website")
    }

    private fun press(button: String) = screen.onNode(hasText(button) and hasClickAction() and hasAnyAncestor(isDialog())).performScrollTo().performClick()

    @Test
    fun `what can be changed about a class, and from which weeks a link goes`() {
        openClass("EX2020 Tutorial")
        check("class-change", "Every week", "Change link", "Remove link", "Cancel this class", "Reschedule")
        press("Remove link")
        waitFor("Remove Zoom link")
        checkDialog("class-remove-link", "Remove Zoom link", "This class only", "Every EX2020 Tutorial", "Cancel")
    }

    @Test
    fun `a class that was moved, without a link`() {
        openClass("EX2050 Lecture")
        check("class-moved", "No online class link", "Add link", "Restore usual time", "Change new time")
    }

    @Test
    fun `the form that moves a class, when it changed meanwhile`() {
        openClass("EX2050 Lecture")
        press("Change new time")
        waitFor("Reschedule EX2050 Lecture")
        check("form-move", "Reschedule EX2050 Lecture", "Date (required)", "Start (required)", "End (required)", "Save")
        server.answer(409, example("class-already-changed"))
        press("Save")
        val changed = "This class already has a change. Edit that one instead."
        waitFor(changed)
        check("form-move-changed", changed)
    }

    @Test
    fun `the form for an extra class, and its messages`() {
        openFull()
        openTimetable()
        screen.onNodeWithTag(TIMETABLE_LIST).performScrollToNode(hasText("Add extra class"))
        check("timetable-extra", "Add extra class")
        screen.onNodeWithText("Add extra class").performClick()
        waitFor("Kind (required)")
        check("form-extra", "Course (required)", "Kind (required)", "Date (required)")
        press("Kind (required)")
        waitFor("Lecture")
        screen.onNodeWithText("Lab").performClick()
        server.answer(400, example("class-extra-empty"))
        press("Add extra class")
        waitFor("Check the highlighted fields")
        check("form-extra-messages", "Check the highlighted fields", "Choose a Course", "Choose Lecture, Tutorial or Lab")
    }

    @Test
    fun `the form for a Zoom link, refused`() {
        openClass("EX2020 Tutorial")
        press("Change link")
        waitFor("Zoom link (required)")
        server.answer(400, example("class-link-refused"))
        press("Save link")
        waitFor("Check the highlighted fields")
        check("form-link", "Change Zoom link", "Paste a Zoom meeting link, like https://zoom.us/j/1234567890", "Every EX2020 Tutorial", "Save link")
    }

    /** From the add menu. */
    private fun openForm(name: String) {
        screen.onNodeWithContentDescription("Add").performClick()
        screen.onNodeWithText(name).performClick()
    }

    @Test
    fun `the Assignment form, its messages and its pickers`() {
        server.signedIn()
        server.fullAccount()
        open()
        waitFor("WhatsApp disconnected since 09:45. New announcements aren't being read.")
        openForm("Add Assignment")
        waitFor("Course (required)")
        check(
            "form", "Add Assignment", "Course (required)", "Title (required)", "Due date (required)", "Due time",
            "Leave empty if no time was announced (treated as 23:59)", "Where to submit", "Group work", "Save Assignment", "Description",
        )
        server.answer(400, example("assignment-empty"))
        screen.onNodeWithText("Save Assignment").performScrollTo().performClick()
        waitFor("Check the highlighted fields")
        check("form-messages", "Check the highlighted fields", "Choose a Course", "Enter a title", "Use the format YYYY-MM-DD")
        screen.onNodeWithText("Due date (required)").performScrollTo().performClick()
        waitFor("Cancel")
        checkDialog("form-date", "Cancel", "OK")
        screen.onNodeWithText("Cancel").performClick()
        screen.onNodeWithText("Due time").performScrollTo().performClick()
        waitFor("Cancel")
        checkDialog("form-time", "Cancel", "OK")
    }

    @Test
    fun `the add menu`() {
        server.signedIn()
        server.fullAccount()
        open()
        waitFor("WhatsApp disconnected since 09:45. New announcements aren't being read.")
        screen.onNodeWithContentDescription("Add").performClick()
        for (text in listOf("Add Assignment", "Add Exam")) screen.onNodeWithText(text).assertIsDisplayed()
        System.getenv("LOOKS")?.let { folder ->
            val bitmap = screen.onNode(isPopup()).captureToImage().asAndroidBitmap()
            File(folder, "add-menu-${if (dark) "dark" else "light"}-${(textSize * 100).toInt()}-sdk${android.os.Build.VERSION.SDK_INT}.png")
                .outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    @Test
    fun `the Exam form, its messages and its pickers`() {
        server.signedIn()
        server.fullAccount()
        open()
        waitFor("WhatsApp disconnected since 09:45. New announcements aren't being read.")
        openForm("Add Exam")
        waitFor("Course (required)")
        check(
            "exam-form", "Add Exam", "Course (required)", "Title (required)", "Kind", "Quiz, mid-term, viva, presentation…", "Date",
            "Leave empty if TBA", "Start time", "Location", "Save Exam", "Topics",
        )
        for (field in listOf("Date", "Start time")) {
            screen.onNodeWithText(field).performScrollTo().performClick()
            waitFor("Cancel")
            checkDialog("exam-form-$field", "Cancel", "OK")
            screen.onNodeWithText("OK").performClick()
        }
        check("exam-form-filled", "Thu 19 Nov 2026", "Remove the date", "12:00", "Remove the time")
        screen.onNodeWithText("Remove the date").performScrollTo().performClick()
        server.answer(400, example("exam-no-date"))
        screen.onNodeWithText("Save Exam").performScrollTo().performClick()
        waitFor("Check the highlighted fields")
        check("exam-form-messages", "Check the highlighted fields", "Add the date too, or leave the time empty while it's TBA")
    }

    private fun openActivity() {
        screen.onNodeWithText("Activity").performClick()
        screen.waitUntil(10_000) { screen.onAllNodes(hasTestTag(ACTIVITY_LIST)).fetchSemanticsNodes().isNotEmpty() && screen.onAllNodes(hasTestTag(HOME_LIST)).fetchSemanticsNodes().isEmpty() }
    }

    /** The first entry of each kind is found by a text only that kind has. */
    @Test
    fun `activity, with every kind of entry`() {
        server.signedIn()
        server.fullAccount()
        open()
        waitFor("WhatsApp disconnected since 09:45. New announcements aren't being read.")
        openActivity()
        waitFor("The month isn't written")
        checkList(
            ACTIVITY_LIST, "activity", "Needs attention", "EX2040 Lab on Thu 19 Nov cancelled", "The month isn't written",
            "Message mentions EXTRA, which isn't one of your Courses", "1 change waiting", "Added as a Course",
            "Read Example dates.pdf: 2 changes, 2 rows for other Courses", "Undo all (2)", "Viva: date TBA",
            "Lab sheet 4: due Thu 19 Nov → Fri 20 Nov", "This can't be undone",
            "2 messages waited too long for the AI. They're retried, and flagged if they can't be read.",
            "Recorded EX2010 lecture (55 min) to Drive", "You edited this after the change", "Show older",
        )
    }

    @Test
    fun `an empty Activity, one that failed, and offline`() {
        server.signedIn()
        open()
        waitFor("No classes today.")
        openActivity()
        val none = "Changes the AI makes from your WhatsApp groups will show here, each with Undo."
        waitFor(none)
        check("activity-empty", none, "All", "Changes", "Needs attention")
        server.pages[PretendServer.activity("changes")] = server.page(500)
        screen.onNodeWithText("Changes").performClick()
        val failed = "The Activity Log couldn't be loaded. Try again."
        waitFor(failed)
        check("activity-failed", failed, "Try again")
        server.disconnect()
        screen.onNodeWithText("Needs attention").performClick()
        val offline = "The Activity Log isn't kept on this phone. Connect to see it."
        waitFor(offline)
        check("activity-offline", offline, "Try again")
    }

    /** All four on one line, on the phone and on the smallest screen Android phones have. */
    @Test
    fun `the four tabs are whole`() {
        server.signedIn()
        open()
        waitFor("No classes today.")
        tabsAreWhole("tabs-360")
    }

    @Test
    @Config(qualifiers = "w320dp-h640dp-xhdpi")
    fun `the four tabs are whole on a narrow screen`() {
        server.signedIn()
        open()
        waitFor("No classes today.")
        tabsAreWhole("tabs-320")
    }

    private fun tabsAreWhole(name: String) {
        for (tab in listOf("Timetable", "Deadlines", "Activity", "Home")) {
            screen.onNodeWithText(tab).performClick()
            screen.waitForIdle()
            // The open tab's name is the screen's title too.
            for (label in Tab.entries.map { screen.activity.getString(it.label) }) {
                val node = screen.onNode(hasText(label) and hasAnyAncestor(isSelectable()), useUnmergedTree = true).assertIsDisplayed()
                val layouts = mutableListOf<TextLayoutResult>()
                assertEquals(true, node.fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action?.invoke(layouts))
                val shown = layouts.single()
                assertTrue("$name: \"$label\" is cut off", shown.lineCount == 1 && !shown.didOverflowHeight && !shown.isLineEllipsized(0) && shown.getLineRight(0) <= shown.size.width + 1)
            }
            picture("$name-$tab")
        }
    }

    @Test
    fun `deadlines with nothing in it`() {
        server.signedIn()
        open()
        waitFor("No classes today.")
        screen.onNodeWithText("Deadlines").performClick()
        val none = "No Courses yet. Assignments and Exams belong to a Course, so add one first."
        waitFor(none)
        check("deadlines-empty", none, "Add a Course on the website")
    }

    @Test
    fun `reminder settings, a refusal, and one that couldn't be read`() {
        server.signedIn()
        server.pages[PretendServer.SETTINGS] = server.page(200, example("settings-reminders"))
        open()
        screen.openAppSettings()
        waitFor("Reminder settings")
        screen.onNodeWithText("Reminder settings").performClick()
        waitFor("Quiet hours end")
        val name = "reminder-settings"
        check(
            name, "Reminder settings", "These settings hold for both the emails and your phone reminders. The Daily Digest comes only by email.",
            "Daily Digest", "Final Reminder", "Second reminder", "Quiet hours start", "Quiet hours end",
            "A reminder that would fall in quiet hours comes just before they start. Alerts that need action now are sent even in quiet hours.", "Save reminder settings",
        )
        screen.onNode(hasText("Final Reminder") and hasClickAction()).performScrollTo().performClick()
        waitFor("1 hour before")
        picture("$name-list")
        screen.onNodeWithText("1 hour before").performClick()
        server.answer(400, example("settings-reminders-refused"))
        screen.onNodeWithText("Save reminder settings").performScrollTo().performClick()
        waitFor("The digest can't be sent during quiet hours")
        check("$name-refused", "Daily Digest", "Save reminder settings")
        screen.onNodeWithContentDescription("Back").performClick()
        waitFor("Discard your changes?")
        checkDialog("$name-leave", "Discard your changes?", "Keep editing", "Discard")
        screen.onNode(hasText("Discard") and hasClickAction() and hasAnyAncestor(isDialog())).performClick()
        server.pages[PretendServer.SETTINGS] = server.page(500)
        waitFor("Phone reminders")
        screen.onNodeWithText("Reminder settings").performScrollTo().performClick()
        waitFor("Something went wrong. Try again.")
        check("$name-failed", "Something went wrong. Try again.", "Try again")
    }

    @Test
    fun `app settings, and sign out without a connection`() {
        server.signedIn()
        open()
        screen.openAppSettings()
        waitFor("Sign out")
        waitFor("Phone reminders")
        check(
            "app-settings", "App settings", "Phone reminders", "Before each Deadline and when something needs you, as well as the email", "Reminder settings",
            "Open the website", "Sign out", "Version ${BuildConfig.VERSION_NAME}",
        )
        server.disconnect()
        screen.onNodeWithText("Sign out").performScrollTo().performClick()
        waitFor("Couldn't sign out")
        check("sign-out-failed", "Couldn't sign out", "Try again", "Sign out on this phone only")
    }

    @Test
    fun `why it asks for reminders, and what to do when Android blocks them`() {
        server.signedIn()
        server.parts.sessions.changePhone { it - PhoneReminders.ASKED }
        server.phone.allowed = false
        open()
        waitFor("Get reminders on this phone?")
        check(
            "reminders-ask", "Get reminders on this phone?",
            "Course-manager can remind you before a Deadline, even when the app is closed. Android will ask whether it may send notifications. " +
                "The emails come either way.",
            "Continue", "Not now",
        )
        screen.onNodeWithText("Not now").performClick()
        screen.openAppSettings()
        waitFor("Phone reminders")
        // Android has already been asked, so it answers by itself that the app has the permission. The reminders are still blocked.
        shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        screen.onNodeWithText("Phone reminders").performClick()
        val blocked = "Android blocks this app's notifications. Allow them in the phone's settings."
        waitFor(blocked)
        check("reminders-blocked", "Phone reminders", blocked, "Open the phone's settings")
    }

    @Test
    fun `home when reminders are off, blocked or not set up`() {
        server.signedIn()
        server.patience = 100.milliseconds
        val parts = server.newParts()
        parts.sessions.load()
        parts.reminders.switch(false)
        screen.setContent { AppTheme { App(parts) } }
        checkHome("home-reminders-off", "Phone reminders are off. Reminders come only by email.", "Turn on")

        parts.reminders.switch(true)
        val unreachable = "This phone isn't getting reminders. They still come by email."
        waitFor(unreachable)
        checkHome("home-reminders-unreachable", unreachable, "Set up again")

        server.phone.allowed = false
        parts.reminders.opened()
        val blocked = "Android blocks this app's notifications. Allow them in the phone's settings."
        waitFor(blocked)
        checkHome("home-reminders-blocked", blocked, "Open the phone's settings")
    }

    @Test
    fun `home when there is a newer version`() {
        server.signedIn()
        server.parts.reminders.switch(false)
        server.other.enqueue(server.page(200, """{"tag_name":"android-5"}"""))
        screen.setContent { AppTheme { App(server.withUpdates()) } }
        waitFor("Version 5 is available")
        checkHome("home-update", "Version 5 is available", "Download", "Phone reminders are off. Reminders come only by email.")
    }

    @Test
    fun `a reminder of something that is gone`() {
        server.signedIn()
        open()
        waitFor("No classes today.")
        val tap = ReminderTap(Deadline.EXAM, "00000000-0000-4000-8000-000000000409", submit = false)
        screen.runOnUiThread { ViewModelProvider(screen.activity)[Taps::class.java].add(tap) }
        val gone = "That Assignment or Exam isn't there any more."
        waitFor(gone)
        check("reminder-gone", gone)
    }

    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "dark {0}, text x{1}")
        fun looks() = listOf(arrayOf<Any>(false, 1f), arrayOf<Any>(true, 1f), arrayOf<Any>(false, 2f), arrayOf<Any>(true, 2f))
    }
}
