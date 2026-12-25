package dev.piragenth.coursemanager.ui.timetable

import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isEnabled
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import dev.piragenth.coursemanager.PretendServer.Companion.calendar
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.ui.OpenedApp
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.RecordedRequest
import mockwebserver3.SocketEffect
import org.junit.Assert.assertEquals

/** What the tests of a changed class share. The bodies and replies are the ones the server's own tests use. */
abstract class ChangingClasses : OpenedApp() {
    protected fun count(text: String) = screen.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().size

    protected fun waitForNo(text: String) = screen.waitUntil("\"$text\" has gone", WAIT) { !there(text) }

    protected fun field(label: String) = screen.onNode(hasText(label) and hasSetTextAction())

    protected fun button(text: String) = screen.onNode(hasText(text) and hasClickAction())

    protected fun press(text: String) = button(text).performClick()

    protected fun openTimetable(change: (String) -> String = { it }) {
        openHome(change = change)
        tab("Timetable")
        waitForScreen(TIMETABLE_LIST)
    }

    /** The EX2010 Tutorial of tomorrow, which nothing has happened to. */
    protected fun openTomorrow() {
        openTimetable()
        screen.onNodeWithContentDescription("Next day").performClick()
        openClass("EX2010 Tutorial")
    }

    /** Once a change to it is done, its row can be tapped again at once, but its buttons wait for the new timetable. */
    protected fun openClass(name: String) {
        waitFor(name)
        press(name)
        waitFor("Edit on the website")
    }

    protected fun waitToTap(text: String) {
        screen.waitUntil("\"$text\" can be tapped", WAIT) {
            screen.onAllNodes(hasText(text) and hasClickAction() and isEnabled()).fetchSemanticsNodes().isNotEmpty()
        }
        button(text).performScrollTo().performClick()
    }

    protected fun json(name: String) = Json.parseToJsonElement(example(name)).jsonObject

    private fun primitive(value: Any?): JsonElement = when (value) {
        null -> JsonNull
        is Int -> JsonPrimitive(value)
        is Boolean -> JsonPrimitive(value)
        else -> JsonPrimitive(value.toString())
    }

    protected fun JsonObject.with(vararg fields: Pair<String, Any?>) = JsonObject(this + fields.associate { (name, value) -> name to primitive(value) })

    private fun JsonObject.text(name: String) = getValue(name).jsonPrimitive.content

    private val month get() = json("calendar-2026-11")

    private fun page(classes: List<JsonObject>) = server.page(
        200,
        JsonObject(
            month + ("days" to JsonArray(month.getValue("days").jsonArray.map { day ->
                JsonObject(day.jsonObject + ("occurrences" to JsonArray(classes.filter { it["date"] == day.jsonObject["date"] })))
            })),
        ).toString(),
    )

    private val classes get() = month.getValue("days").jsonArray.flatMap { it.jsonObject.getValue("occurrences").jsonArray }.map { it.jsonObject }

    /** The timetable from now on: [weekly] on [on] with these fields, on its new day if it has one. */
    protected fun nowIs(vararg fields: Pair<String, Any?>, weekly: String = TUTORIAL, on: String = "2026-11-20") {
        server.pages[calendar("2026-11")] = page(classes.map { if (it.text("classSessionId") == weekly && it.text("date") == on) it.with(*fields) else it })
    }

    /** The timetable from now on, with the extra class of class-extra-request.json and any [others] like it. */
    protected fun nowHasExtra(vararg others: String) {
        val like = classes.first { it.text("classSessionId") == TUTORIAL }
        val extras = others.map {
            like.with(
                "classSessionId" to null, "sessionChangeId" to it, "sessionChangeVersion" to 1, "status" to "extra", "kind" to "lab",
                "date" to "2026-11-21", "startTime" to "10:00", "endTime" to "12:00", "location" to "Lab 3",
            )
        }
        server.pages[calendar("2026-11")] = page(classes + extras)
    }

    protected fun RecordedRequest.isFor(what: String, body: JsonObject?) {
        assertEquals(what, "$method $target")
        assertEquals(body, this.body?.utf8()?.ifEmpty { null }?.let(Json::parseToJsonElement))
    }

    /** The next request arrives, and the connection breaks before the answer. */
    protected fun breakOff() = server.answer(server.page(201).newBuilder().onRequestBody(SocketEffect.CloseSocket()).build())

    /** The server's 409 when the class has a change already, which is now [current]. */
    protected fun taken(current: JsonObject): String {
        val error = json("class-already-changed").getValue("error").jsonObject
        return JsonObject(mapOf("error" to JsonObject(error + ("current" to current)))).toString()
    }

    protected fun gone() = json("error").getValue("404").toString()

    companion object {
        const val CHANGES = "/api/v1/session-changes"
        const val LINKS = "/api/v1/online-classes"
        const val TUTORIAL = "00000000-0000-4000-8000-000000000207"
        const val NEW = "00000000-0000-4000-8000-000000000399"
    }
}
