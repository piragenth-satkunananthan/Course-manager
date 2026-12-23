package dev.piragenth.coursemanager.ui.deadlines

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.api.DeadlineItem
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.Loaded
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.WebsiteLink
import dev.piragenth.coursemanager.ui.openWebsite

/** Which Deadline's details are open: its kind and id, never its text, because Android saves this to disk. */
class Details(private val shown: MutableState<List<String>>) {
    fun open(deadline: Deadline) {
        shown.value = listOf(deadline.type, deadline.item.id)
    }

    fun close() {
        shown.value = emptyList()
    }

    /** As it is now; null when closed, or when it has gone. */
    fun deadline(loaded: Loaded): Deadline? {
        val (type, id) = shown.value.takeIf { it.size == 2 } ?: return null
        return loaded.find(type, id)?.let { Deadline(type, it) }
    }
}

@Composable
fun rememberDetails() = Details(rememberSaveable { mutableStateOf(emptyList()) })

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DeadlineDetails(details: Details, loaded: Loaded, model: StudentViewModel, words: DateWords) {
    val deadline = details.deadline(loaded) ?: return
    ModalBottomSheet(details::close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        val item = deadline.item
        Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(start = 16.dp, end = 16.dp, bottom = 16.dp)) {
            Text(item.title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
            Small("${item.courseCode} · ${kind(deadline)}")
            Part(R.string.`when`, whenLine(deadline, model.now, words))
            Part(R.string.where_to_submit, item.submitWhere)
            if (item.isGroupWork) Part(R.string.group_work, stringResource(R.string.yes))
            Part(R.string.kind, item.kindLabel)
            Part(R.string.location, item.location)
            Part(R.string.topics, item.topics)
            Part(R.string.description, item.description)
            if (loaded.saved) Small(stringResource(R.string.details_not_saved), Modifier.padding(top = 12.dp))
            if (deadline.isAssignment) Status(item, model)
            EditOnWebsite(deadline)
        }
    }
}

@Composable
private fun Part(label: Int, value: String?) {
    if (value.isNullOrBlank()) return
    Column(Modifier.padding(top = 12.dp).semantics(mergeDescendants = true) {}) {
        Small(stringResource(label))
        Text(value, style = MaterialTheme.typography.bodyLarge)
    }
}

@Composable
private fun Status(item: DeadlineItem, model: StudentViewModel) {
    Text(stringResource(R.string.status), Modifier.padding(top = 16.dp).semantics { heading() }, style = MaterialTheme.typography.titleSmall)
    val statuses = listOf(
        DeadlineItem.TODO to R.string.to_do,
        DeadlineItem.IN_PROGRESS to R.string.status_in_progress,
        DeadlineItem.SUBMITTED to R.string.submitted,
    )
    val enabled = model.canChange && !model.isChanging(item)
    Column(Modifier.selectableGroup()) {
        for ((status, label) in statuses) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .selectable(item.status == status, enabled, Role.RadioButton) { if (item.status != status) model.setStatus(item, status) }
                    .heightIn(min = 48.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                RadioButton(item.status == status, onClick = null, enabled = enabled)
                Text(stringResource(label), Modifier.padding(start = 12.dp))
            }
        }
    }
    if (!model.canChange) Small(stringResource(R.string.changes_need_connection))
}

@Composable
private fun EditOnWebsite(deadline: Deadline) {
    val context = LocalContext.current
    val id = deadline.item.id
    val page = when {
        !deadline.isAssignment -> "/exams#exam-$id"
        deadline.item.submitted -> "/assignments?status=submitted#assignment-$id"
        else -> "/assignments#assignment-$id"
    }
    WebsiteLink(stringResource(R.string.edit_on_website)) { context.openWebsite(page) }
}
