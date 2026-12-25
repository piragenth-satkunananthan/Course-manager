package dev.piragenth.coursemanager.ui.ask

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.maxLength
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.ChatChange
import dev.piragenth.coursemanager.api.ChatMessage
import dev.piragenth.coursemanager.api.Proposal
import dev.piragenth.coursemanager.ui.Badge
import dev.piragenth.coursemanager.ui.Card
import dev.piragenth.coursemanager.ui.DateWords
import dev.piragenth.coursemanager.ui.Frame
import dev.piragenth.coursemanager.ui.Headline
import dev.piragenth.coursemanager.ui.MainScaffold
import dev.piragenth.coursemanager.ui.Notice
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.StudentViewModel
import dev.piragenth.coursemanager.ui.Tab
import dev.piragenth.coursemanager.ui.deadlines.Details
import dev.piragenth.coursemanager.ui.home.UndoButton
import dev.piragenth.coursemanager.ui.placeOf
import dev.piragenth.coursemanager.ui.rememberLinks
import dev.piragenth.coursemanager.ui.theme.Colour
import kotlinx.coroutines.delay

/** The scrolling part of the chat, for tests. */
const val CHAT_LIST = "chat"
private const val MAX_CHARACTERS = 1000
private const val READ_AGAIN = 10_000L

/** The website's Assistant: it answers from the Student's own data, and changes what they ask it to. */
@Composable
fun AskScreen(model: StudentViewModel, frame: Frame, details: Details) {
    val chat = model.chat
    LifecycleStartEffect(chat) {
        chat.front(true)
        onStopOrDispose { chat.front(false) }
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(chat, chat.waiting) {
        if (chat.waiting) lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                delay(READ_AGAIN)
                chat.load()
            }
        }
    }
    MainScaffold(stringResource(R.string.ask), model, frame) { loaded ->
        Column(Modifier.fillMaxSize().imePadding()) {
            val words = DateWords(LocalResources.current, loaded.twelveHour)
            Messages(chat, model, words, rememberLinks(model, frame, details), { frame.onTab(Tab.Activity) }, Modifier.weight(1f))
            HorizontalDivider()
            QuestionBox(chat, model)
        }
    }
}

@Composable
private fun Messages(chat: Chat, model: StudentViewModel, words: DateWords, onLink: (String) -> Unit, onActivity: () -> Unit, modifier: Modifier) {
    val messages = chat.messages
    val asking = chat.asking
    val list = rememberLazyListState()
    // The newest at the bottom, in sight.
    LaunchedEffect(messages?.lastOrNull()?.id, asking, chat.noAnswer) {
        val last = list.layoutInfo.totalItemsCount - 1
        if (last >= 0) list.scrollToItem(last)
    }
    LazyColumn(
        modifier.fillMaxWidth().testTag(CHAT_LIST),
        state = list,
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (messages == null) {
            if (asking == null) item("not loaded") {
                val why = when (chat.problem) {
                    null -> R.string.loading
                    ApiResult.NoConnection -> R.string.ask_needs_connection
                    else -> R.string.chat_not_loaded
                }
                Column {
                    Text(stringResource(why), color = Colour.MutedForeground.value)
                    if (chat.problem != null) TextButton(chat::load, Modifier.heightIn(min = 48.dp)) { Text(stringResource(R.string.try_again)) }
                }
            }
        } else if (messages.isEmpty() && asking == null) item("examples") { Examples(chat, model) }
        items(messages.orEmpty(), { it.id }) { message ->
            if (message.fromStudent) Mine(message.text)
            else Answer(message, model, words, onLink, onActivity, choose = if (message === messages?.last() && asking == null) chat::ask else null)
        }
        if (asking != null) {
            if (asking.text != null) item("question") { Mine(asking.text) }
            item("asking") { Status(asking.state) }
        }
        chat.noAnswer?.let { why -> item("no answer") { Notice(text(why), Colour.Destructive, Colour.DestructiveSubtle) } }
    }
}

@Composable
private fun text(why: NoAnswer) = when (why) {
    is NoAnswer.Said -> why.why
    NoAnswer.NeverCame -> stringResource(R.string.answer_never_came)
    NoAnswer.SomethingWrong -> stringResource(R.string.something_wrong)
}

@Composable
private fun Status(state: Asking.State) {
    val text = when (state) {
        is Asking.State.Doing -> state.what ?: stringResource(R.string.thinking)
        Asking.State.Looking -> stringResource(R.string.still_answering)
        Asking.State.NoConnection -> stringResource(R.string.answer_no_connection)
    }
    Row(
        Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
        Small(text)
    }
}

@Composable
private fun Examples(chat: Chat, model: StudentViewModel) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Text(stringResource(R.string.ask_about), color = Colour.MutedForeground.value)
    Text(stringResource(R.string.ask_examples), color = Colour.MutedForeground.value)
    for (example in listOf(R.string.ask_example_due, R.string.ask_example_miss, R.string.ask_example_mark)) {
        val question = stringResource(example)
        LongButton(question, model.canChange) { chat.ask(question) }
    }
}

/** Its text may need several lines. */
@Composable
private fun LongButton(text: String, enabled: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) =
    OutlinedButton(onClick, modifier.heightIn(min = 48.dp), enabled, shape = MaterialTheme.shapes.small) { Text(text) }

@Composable
private fun Mine(text: String) {
    val said = stringResource(R.string.you_said, text)
    Text(
        text,
        Modifier
            .fillMaxWidth()
            .padding(start = 32.dp)
            .background(Colour.PrimarySubtle.value, MaterialTheme.shapes.medium)
            .padding(12.dp)
            .semantics { contentDescription = said },
        color = Colour.Foreground.value,
    )
}

/** [choose] is null once something was said after it: then its question has been answered. */
@Composable
private fun Answer(message: ChatMessage, model: StudentViewModel, words: DateWords, onLink: (String) -> Unit, onActivity: () -> Unit, choose: ((String) -> Unit)?) =
    Card(Modifier.padding(end = 32.dp)) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val said = stringResource(R.string.answer_said, message.text)
            Text(message.text, Modifier.semantics { contentDescription = said })
            for (change in message.actions) ChatChangeCard(change, words, model, inChat = true, onActivity)
            if (message.proposal != null) ProposalCard(message.proposal, model)
            if (choose != null) for (choice in message.choices) LongButton(choice, model.canChange, Modifier.fillMaxWidth()) { choose(choice) }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (link in message.links) if (placeOf(link.href) != null) LongButton(link.label, enabled = true) { onLink(link.href) }
            }
        }
    }

/** One change the Assistant made, as the server did it, with Undo or why not: in the chat, and in Activity. */
@Composable
internal fun ChatChangeCard(change: ChatChange, words: DateWords, model: StudentViewModel, inChat: Boolean = false, onActivity: () -> Unit = {}) = Card {
    val undone = change.undoneAt != null
    Column(Modifier.padding(12.dp)) {
        Headline(if (inChat) R.drawable.ic_circle_check else R.drawable.ic_message_circle_question_mark, Colour.Primary, change.summary, undone) {
            if (!inChat) Small(stringResource(R.string.you_in_chat, words.moment(change.createdAt)), Modifier.padding(top = 4.dp))
            if (change.result != null) Small(change.result, Modifier.padding(top = 4.dp).semantics { liveRegion = LiveRegionMode.Polite })
            else if (undone) Badge(R.drawable.ic_circle_check, stringResource(R.string.undone), Colour.MutedForeground, Colour.Muted)
        }
        if (change.result == null) {
            if (!undone) UndoButton(change.id, change.summary, change.canUndo, change.undoBlockedReason, model) { model.undo(change) }
        } else if (inChat && !change.waiting) TextButton(onActivity, Modifier.heightIn(min = 48.dp)) { Text(stringResource(R.string.see_activity)) }
    }
}

/** Changes that wait for the Student: exactly what will happen, then Apply or Cancel. Once applied, they are listed instead. */
@Composable
private fun ProposalCard(proposal: Proposal, model: StudentViewModel) {
    if (proposal.status == "applied") return
    val open = proposal.status == "open"
    Card(border = Colour.Warning) {
        Column(Modifier.background(Colour.WarningSubtle.value).padding(12.dp)) {
            val title = when (proposal.status) {
                "open" -> R.string.apply_this
                "cancelled" -> R.string.nothing_changed
                else -> R.string.not_applied
            }
            Text(stringResource(title), style = MaterialTheme.typography.titleSmall)
            for (change in proposal.changes) {
                Text(stringResource(R.string.list_item, change), Modifier.padding(top = 4.dp), color = (if (open) Colour.Foreground else Colour.MutedForeground).value)
            }
            if (open) ProposalButtons(proposal, model)
        }
    }
}

@Composable
private fun ColumnScope.ProposalButtons(proposal: Proposal, model: StudentViewModel) {
    val enabled = model.canChange && !model.isPressed(proposal.id)
    val readable = ButtonDefaults.outlinedButtonColors(contentColor = Colour.Foreground.value) // the usual grey is too weak on this background
    FlowRow(Modifier.align(Alignment.End).padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedButton({ model.cancel(proposal) }, Modifier.heightIn(min = 48.dp), enabled, colors = readable) { Text(stringResource(R.string.cancel)) }
        Button({ model.apply(proposal) }, Modifier.heightIn(min = 48.dp), enabled) { Text(stringResource(R.string.apply)) }
    }
}

@Composable
private fun QuestionBox(chat: Chat, model: StudentViewModel) {
    var clearing by remember { mutableStateOf(false) }
    val ready = model.canChange && chat.messages != null
    Column(Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            val name = stringResource(R.string.your_message)
            OutlinedTextField(
                state = chat.box,
                modifier = Modifier.weight(1f).semantics { contentDescription = name },
                enabled = ready,
                placeholder = { Text(stringResource(R.string.ask_placeholder)) },
                inputTransformation = InputTransformation.maxLength(MAX_CHARACTERS),
                lineLimits = TextFieldLineLimits.MultiLine(1, 4),
                shape = MaterialTheme.shapes.small,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            )
            IconButton(chat::send, Modifier.padding(start = 4.dp), enabled = ready && chat.asking == null && chat.box.text.isNotBlank()) {
                Icon(painterResource(R.drawable.ic_send_horizontal), stringResource(R.string.send))
            }
        }
        FlowRow(verticalArrangement = Arrangement.Center, itemVerticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Small(stringResource(R.string.sent_to_nvidia))
            if (!chat.messages.isNullOrEmpty()) {
                TextButton({ clearing = true }, Modifier.heightIn(min = 48.dp), ready && chat.asking == null && !model.isPressed(StudentViewModel.CHAT)) {
                    Text(stringResource(R.string.clear_chat))
                }
            }
        }
    }
    if (clearing) AlertDialog(
        onDismissRequest = { clearing = false },
        title = { Text(stringResource(R.string.clear_chat_title)) },
        text = { Text(stringResource(R.string.clear_chat_text)) },
        dismissButton = { TextButton({ clearing = false }) { Text(stringResource(R.string.cancel)) } },
        confirmButton = {
            TextButton({
                clearing = false
                model.clearChat()
            }) { Text(stringResource(R.string.clear_chat)) }
        },
    )
}
