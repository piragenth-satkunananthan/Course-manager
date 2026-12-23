package dev.piragenth.coursemanager.ui.deadlines

import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.api.DeadlineItem
import java.io.File
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The same cases as the website's tests/unit/deadline-groups.test.ts. */
class DeadlineGroupsTest {
    @Serializable
    private class Case(
        val name: String,
        val now: String,
        val weekStart: String,
        val deadlines: List<Item>,
        val groups: Map<String, List<String>>,
        val badges: Map<String, String>,
    )

    @Serializable
    private class Item(val type: String, val id: String, val date: String?, val dueAt: String?, val status: String? = null) {
        fun deadline(): Deadline {
            val day = date?.let(LocalDate::parse)
            val exam = type == Deadline.EXAM
            val item = DeadlineItem(
                id, "course", "EX1010", "blue", id,
                dueDate = day.takeIf { !exam }, date = day.takeIf { exam }, dueAt = dueAt?.let(Instant::parse), status = status,
            )
            return Deadline(type, item)
        }
    }

    private val cases = Json.decodeFromString<List<Case>>(File("../../tests/deadline-cases.json").readText())

    /** The file's names are the website's: "thisWeek", "dueToday". */
    private fun Enum<*>.inFile() = name.replaceFirstChar { it.lowercase() }

    @Test
    fun `groups and badges are the website's`() {
        assertTrue(cases.size >= 10)
        for (case in cases) {
            val now = Instant.parse(case.now)
            val deadlines = case.deadlines.map { it.deadline() }
            val groups = groupDeadlines(deadlines, now, DayOfWeek.valueOf(case.weekStart.uppercase()))
            assertEquals(case.name, case.groups.filterValues { it.isNotEmpty() }, groups.entries.associate { (group, all) -> group.inFile() to all.map { it.item.id } })
            val badges = deadlines.mapNotNull { d -> d.badge(now)?.let { d.item.id to it.inFile() } }.toMap()
            assertEquals(case.name, case.badges, badges)
        }
    }
}
