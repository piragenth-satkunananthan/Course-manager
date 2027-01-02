package dev.piragenth.coursemanager.ui

import dev.piragenth.coursemanager.api.Deadline
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Test

/** The links the server sends in search results and answers (src/server/assistant/tools.ts, src/server/domain/search.ts). */
class LinksTest {
    private fun leads(vararg links: Pair<String, Place?>) = links.forEach { (href, place) -> assertEquals(href, place, placeOf(href)) }

    @Test
    fun `a page the app has opens there`() = leads(
        "/" to Place.OfTab(Tab.Home),
        "/timetable" to Place.OfTab(Tab.Timetable),
        "/timetable?date=2026-11-20" to Place.Day(LocalDate.of(2026, 11, 20)),
        "/assignments" to Place.OfTab(Tab.Deadlines),
        "/assignments?status=todo&course=$ID#assignment-$OTHER" to Place.Item(Deadline.ASSIGNMENT, OTHER),
        "/exams?course=$ID#exam-$OTHER" to Place.Item(Deadline.EXAM, OTHER),
        "/exams" to Place.OfTab(Tab.Deadlines),
        "/activity" to Place.OfTab(Tab.Activity),
        "/attendance?course=$ID" to Place.Screen(AttendanceRoute),
        "/courses" to Place.Screen(Courses),
        "/courses/$ID" to Place.Screen(CourseRoute(ID)),
        "/courses/$ID/notes" to Place.Screen(CourseRoute(ID)),
        "/courses/$ID/notes/$OTHER" to Place.Screen(NoteRoute(OTHER)),
        "/courses/$ID/notes/$OTHER?file=$ID#page=12" to Place.Screen(NoteRoute(OTHER)), // a lecture file's page (#261)
        "/search?q=lab%20report%20%26%20%E0%AE%AE" to Place.Words("lab report & ம"),
    )

    @Test
    fun `any other page opens on the website`() = leads(
        "/settings#semesters" to Place.Website,
        "/notes" to Place.Website,
        "/courses/new" to Place.Website,
        "/courses/$ID/x" to Place.Website,
        "/a page" to Place.Website,
    )

    @Test
    fun `what it can't read in a link is left out`() = leads(
        "/timetable?date=tomorrow" to Place.OfTab(Tab.Timetable),
        "/assignments#assignment-7" to Place.OfTab(Tab.Deadlines),
        "/exams#assignment-$ID" to Place.OfTab(Tab.Deadlines),
    )

    @Test
    fun `a link to anywhere else is none`() = leads("https://example.com/" to null, "//example.com/" to null, "@example.com" to null, "javascript:alert(1)" to null, "" to null)

    private companion object {
        const val ID = "00000000-0000-4000-8000-000000000101"
        const val OTHER = "00000000-0000-4000-8000-000000000303"
    }
}
