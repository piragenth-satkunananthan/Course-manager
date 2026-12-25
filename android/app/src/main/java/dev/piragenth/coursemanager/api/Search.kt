package dev.piragenth.coursemanager.api

import java.time.Instant
import java.time.LocalDate
import kotlinx.serialization.Serializable

/** `GET /search` (src/shared/schemas/search.ts): every Semester, at most 20 of each. [Found.semesterName] is null for the current one. */
@Serializable
class SearchResults(val courses: List<FoundCourse>, val assignments: List<FoundAssignment>, val exams: List<FoundExam>, val notes: List<FoundNote>) {
    val none get() = courses.isEmpty() && assignments.isEmpty() && exams.isEmpty() && notes.isEmpty()
}

@Serializable
class FoundCourse(val id: String, val code: String, val name: String, val colour: String, val archived: Boolean, val semesterName: String?)

/** [href]: its place on the website, as in an answer's links. */
@Serializable
class FoundAssignment(
    val id: String,
    val courseCode: String,
    val colour: String,
    val title: String,
    @Serializable(DateText::class) val dueDate: LocalDate,
    val status: String,
    val href: String,
    val semesterName: String?,
)

@Serializable
class FoundExam(
    val id: String,
    val courseCode: String,
    val colour: String,
    val title: String,
    @Serializable(DateText::class) val date: LocalDate?,
    val href: String,
    val semesterName: String?,
)

@Serializable
class FoundNote(
    val id: String,
    val courseCode: String,
    val colour: String,
    val title: String,
    val snippet: String,
    @Serializable(InstantText::class) val updatedAt: Instant,
    val semesterName: String?,
)
