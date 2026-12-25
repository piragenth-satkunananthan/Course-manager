package dev.piragenth.coursemanager.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.ui.deadlines.Details
import java.net.URI
import java.net.URISyntaxException
import java.net.URLDecoder
import java.time.LocalDate
import java.time.format.DateTimeParseException
import kotlinx.coroutines.launch

/** Where a link of the server's leads: a page of the website that the app may have too. */
internal sealed interface Place {
    data class OfTab(val tab: Tab) : Place

    data class Screen(val route: Any) : Place

    data class Day(val date: LocalDate) : Place

    data class Item(val type: String, val id: String) : Place

    data class Words(val words: String) : Place

    data object Website : Place
}

private const val ID = "([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})"
private val COURSE = Regex("/courses/$ID(?:/notes)?")
private val NOTE = Regex("/courses/$ID/notes/$ID")
private val ASSIGNMENT = Regex("assignment-$ID")
private val EXAM = Regex("exam-$ID")

/** Null for what isn't a page of ours: put behind our address, "@example.com" would be another server. */
internal fun placeOf(href: String): Place? {
    if (!href.startsWith("/") || href.startsWith("//")) return null
    val page = try {
        URI(href)
    } catch (_: URISyntaxException) {
        return Place.Website
    }
    fun asked(name: String) = page.rawQuery?.split("&")?.find { it.startsWith("$name=") }?.substringAfter("=")?.let { URLDecoder.decode(it, Charsets.UTF_8) }
    fun item(form: Regex, type: String) = form.matchEntire(page.fragment.orEmpty())?.let { Place.Item(type, it.groupValues[1]) } ?: Place.OfTab(Tab.Deadlines)
    val path = page.path
    return when (path) {
        "/" -> Place.OfTab(Tab.Home)
        "/timetable" -> asked("date")?.let(::date)?.let(Place::Day) ?: Place.OfTab(Tab.Timetable)
        "/assignments" -> item(ASSIGNMENT, Deadline.ASSIGNMENT)
        "/exams" -> item(EXAM, Deadline.EXAM)
        "/activity" -> Place.OfTab(Tab.Activity)
        "/attendance" -> Place.Screen(AttendanceRoute)
        "/courses" -> Place.Screen(Courses)
        "/search" -> Place.Words(asked("q").orEmpty())
        else -> NOTE.matchEntire(path)?.let { Place.Screen(NoteRoute(it.groupValues[2])) }
            ?: COURSE.matchEntire(path)?.let { Place.Screen(CourseRoute(it.groupValues[1])) }
            ?: Place.Website
    }
}

private fun date(text: String) = try {
    LocalDate.parse(text)
} catch (_: DateTimeParseException) {
    null
}

/** Opens a link of the server's: in the app when it has that page, otherwise on the website. */
@Composable
internal fun rememberLinks(model: StudentViewModel, frame: Frame, details: Details): (String) -> Unit {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    fun website(href: String) {
        model.toWebsite()
        context.openWebsite(href)
    }
    return { href ->
        when (val place = placeOf(href)) {
            is Place.OfTab -> frame.onTab(place.tab)
            is Place.Screen -> frame.onOpen(place.route)
            is Place.Day -> {
                model.goTo(place.date)
                frame.onTab(Tab.Timetable)
            }
            // One that was added a moment ago may not be loaded yet.
            is Place.Item -> scope.launch { if (model.has(place.type, place.id)) details.open(place.type, place.id) else website(href) }
            is Place.Words -> {
                model.search.look(place.words)
                frame.onOpen(SearchRoute)
            }
            Place.Website -> website(href)
            null -> Unit
        }
    }
}
