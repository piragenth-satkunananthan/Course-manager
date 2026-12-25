package dev.piragenth.coursemanager.ui.search

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.maxLength
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.DeadlineItem
import dev.piragenth.coursemanager.ui.Card
import dev.piragenth.coursemanager.ui.CourseRoute
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.Frame
import dev.piragenth.coursemanager.ui.MainScaffold
import dev.piragenth.coursemanager.ui.NoteRoute
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.courseColour
import dev.piragenth.coursemanager.ui.deadlines.Details
import dev.piragenth.coursemanager.ui.inColombo
import dev.piragenth.coursemanager.ui.rememberLinks
import dev.piragenth.coursemanager.ui.theme.Colour

/** The scrolling part of Search, for tests. */
const val SEARCH_LIST = "search"

/** Courses, Assignments, Exams and Notes of every Semester. */
@Composable
fun SearchScreen(model: StudentViewModel, frame: Frame, details: Details) {
    val search = model.search
    LaunchedEffect(search) { snapshotFlow { search.box.text.toString() }.collect(search::typed) }
    MainScaffold(stringResource(R.string.search), model, frame) { loaded ->
        val words = DateWords(LocalResources.current, loaded.twelveHour)
        val onLink = rememberLinks(model, frame, details)
        Column(Modifier.fillMaxSize().imePadding()) {
            Field(search)
            Found(search, words, onLink, frame.onOpen)
        }
    }
}

@Composable
private fun Field(search: Search) {
    val focus = remember { FocusRequester() }
    // Back from a result shows the results, not the keyboard.
    LaunchedEffect(focus) { if (search.box.text.isEmpty()) focus.requestFocus() }
    val name = stringResource(R.string.search)
    OutlinedTextField(
        state = search.box,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).focusRequester(focus).semantics { contentDescription = name },
        placeholder = { Text(stringResource(R.string.search_placeholder)) },
        leadingIcon = { Icon(painterResource(R.drawable.ic_search), null, Modifier.size(20.dp)) },
        trailingIcon = {
            if (search.box.text.isNotEmpty()) IconButton({ search.box.clearText() }) { Icon(painterResource(R.drawable.ic_x), stringResource(R.string.clear)) }
        },
        inputTransformation = InputTransformation.maxLength(Search.MAX),
        lineLimits = TextFieldLineLimits.SingleLine,
        shape = MaterialTheme.shapes.small,
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
    )
}

@Composable
private fun Found(search: Search, words: DateWords, onLink: (String) -> Unit, onOpen: (Any) -> Unit) {
    val typed = search.box.text.trim()
    val found = search.found
    val problem = search.problem
    LazyColumn(
        Modifier.fillMaxSize().testTag(SEARCH_LIST),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        when {
            typed.length < Search.MIN -> if (typed.isNotEmpty()) item("short") { Small(stringResource(R.string.search_short)) }
            problem != null -> item("problem") {
                Column {
                    val offline = problem == ApiResult.NoConnection
                    Text(stringResource(if (offline) R.string.search_needs_connection else R.string.something_wrong), color = Colour.MutedForeground.value)
                    TextButton(search::again, Modifier.heightIn(min = 48.dp)) { Text(stringResource(R.string.try_again)) }
                }
            }
            found == null -> item("searching") { Small(stringResource(R.string.searching)) }
            found.results.none -> item("none") { Text(stringResource(R.string.search_none, found.words), color = Colour.MutedForeground.value) }
            else -> results(found, words, onLink, onOpen)
        }
    }
}

private fun LazyListScope.results(found: Search.Found, words: DateWords, onLink: (String) -> Unit, onOpen: (Any) -> Unit) {
    val bold = matches(found.words)
    group(R.string.courses, found.results.courses.size)
    items(found.results.courses, { "course ${it.id}" }) {
        val about = listOfNotNull(stringResource(R.string.course), it.semesterName, if (it.archived) stringResource(R.string.archived) else null)
        ResultRow(it.colour, R.drawable.ic_book_open, about, bold("${it.code} ${it.name}")) { onOpen(CourseRoute(it.id)) }
    }
    group(R.string.assignments, found.results.assignments.size)
    items(found.results.assignments, { "assignment ${it.id}" }) {
        val submitted = if (it.status == DeadlineItem.SUBMITTED) stringResource(R.string.submitted) else null
        val about = listOfNotNull(stringResource(R.string.assignment), it.courseCode, stringResource(R.string.due_on, words.day(it.dueDate)), submitted, it.semesterName)
        ResultRow(it.colour, R.drawable.ic_file_text, about, bold(it.title)) { onLink(it.href) }
    }
    group(R.string.exams, found.results.exams.size)
    items(found.results.exams, { "exam ${it.id}" }) {
        val about = listOfNotNull(stringResource(R.string.exam), it.courseCode, it.date?.let(words::day) ?: stringResource(R.string.date_tba), it.semesterName)
        ResultRow(it.colour, R.drawable.ic_graduation_cap, about, bold(it.title)) { onLink(it.href) }
    }
    group(R.string.notes, found.results.notes.size)
    items(found.results.notes, { "note ${it.id}" }) {
        val about = listOfNotNull(stringResource(R.string.note), it.courseCode, words.dayOfMonth(it.updatedAt.inColombo().toLocalDate()), it.semesterName)
        ResultRow(it.colour, R.drawable.ic_file_text, about, bold(it.title), bold(it.snippet)) { onOpen(NoteRoute(it.id)) }
    }
}

private fun LazyListScope.group(@StringRes name: Int, count: Int) {
    if (count > 0) item("group $name") {
        Text(
            stringResource(R.string.group_count, stringResource(name), count),
            Modifier.padding(top = 12.dp).semantics { heading() },
            style = MaterialTheme.typography.titleLarge,
        )
    }
}

@Composable
private fun ResultRow(colour: String, @DrawableRes icon: Int, about: List<String>, title: AnnotatedString, snippet: AnnotatedString? = null, onClick: () -> Unit) = Card {
    Row(Modifier.height(IntrinsicSize.Min).clickable(onClickLabel = stringResource(R.string.see_details), role = Role.Button, onClick = onClick)) {
        Box(Modifier.width(4.dp).fillMaxHeight().background(courseColour(colour).value))
        Column(Modifier.weight(1f).heightIn(min = 56.dp).padding(12.dp, 8.dp), verticalArrangement = Arrangement.Center) {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(painterResource(icon), null, Modifier.size(16.dp), tint = Colour.MutedForeground.value)
                Small(about.joinToString(" · "))
            }
            Text(title, style = MaterialTheme.typography.bodyLarge)
            if (snippet != null) Text(snippet, color = Colour.MutedForeground.value, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

/** Makes the words that were looked for bold: the server's first five, wherever they stand (src/server/domain/search.ts). */
internal fun matches(words: String): (String) -> AnnotatedString {
    val any = words.split(Regex("\\s+")).filter { it.isNotEmpty() }.take(5).sortedByDescending { it.length }.joinToString("|") { Regex.escape(it) }
    val form = Regex(any, RegexOption.IGNORE_CASE)
    return { text ->
        buildAnnotatedString {
            append(text)
            for (match in form.findAll(text)) addStyle(SpanStyle(fontWeight = FontWeight.Bold), match.range.first, match.range.last + 1)
        }
    }
}
