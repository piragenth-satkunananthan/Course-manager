package dev.piragenth.coursemanager.ui.ask

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.api.ApiJson
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.AssistantChat
import dev.piragenth.coursemanager.api.ChatChange
import dev.piragenth.coursemanager.api.ChatMessage
import dev.piragenth.coursemanager.api.ChatPiece
import dev.piragenth.coursemanager.api.Question
import java.time.Duration
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.time.delay
import kotlinx.serialization.SerializationException

/** A question whose answer isn't here yet. [text] is null for one from before the app was opened. */
data class Asking(val text: String?, val state: State) {
    sealed interface State {
        /** The server's words for what it does; null before the first ones. */
        data class Doing(val what: String?) : State

        /** The connection dropped: the server answers all the same, and the app looks for it. */
        data object Looking : State

        data object NoConnection : State
    }

    override fun toString() = "Asking"
}

/** Why there is no answer. */
sealed interface NoAnswer {
    /** The server's own sentence. */
    data class Said(val why: String) : NoAnswer

    /** The connection dropped, and the server has neither the question nor an answer. */
    data object NeverCame : NoAnswer

    data object SomethingWrong : NoAnswer
}

/**
 * The chat with the Assistant, in memory only (A9): nor is the typed text saved. A question can change things, so it is sent
 * once: when the connection drops, the app looks what the server made of it, and never asks again by itself.
 */
class Chat(private val api: ApiClient, private val scope: CoroutineScope, private val every: Duration, private val onChanged: () -> Unit) {
    /** Null until it has loaded. */
    var messages by mutableStateOf<List<ChatMessage>?>(null)
        private set
    var asking by mutableStateOf<Asking?>(null)
        private set
    var noAnswer by mutableStateOf<NoAnswer?>(null)
        private set

    /** Why the chat couldn't be loaded; null once it is. */
    var problem by mutableStateOf<ApiResult<Nothing>?>(null)
        private set
    val box = TextFieldState()

    /** A message is being read again: its result comes a minute or two later. */
    val waiting get() = messages.orEmpty().any { message -> message.actions.any { it.waiting } }

    private val inFront = MutableStateFlow(false)
    private var opened = false
    private var loading: Job? = null

    /** The screen is in front, or not: behind another app nothing is asked for. */
    fun front(now: Boolean) {
        inFront.value = now
        if (!now) return
        opened = true
        load()
    }

    /** Something may have changed. */
    fun again() {
        if (opened) load()
    }

    /** While an answer is on its way, what brings it loads the chat too. */
    fun load() {
        if (asking != null) return
        loading?.cancel()
        loading = scope.launch {
            val was = waiting
            when (val reply = api.get<AssistantChat>("/assistant/chat")) {
                is ApiResult.Ok -> {
                    messages = reply.value.messages
                    problem = null
                    if (reply.value.answering) {
                        asking = Asking(null, Asking.State.Looking)
                        scope.launch { look(null, emptySet()) }
                    } else if (was && !waiting) onChanged()
                }
                is ApiResult.Refused -> problem = reply
                ApiResult.NoConnection -> problem = ApiResult.NoConnection
                ApiResult.SignedOut -> Unit // Sign in is showing
            }
        }
    }

    /** What is in the box. */
    fun send() = ask(box.text.toString())

    fun ask(question: String) {
        val text = question.trim()
        val before = messages
        if (text.isEmpty() || asking != null || before == null) return
        loading?.cancel() // what it brings would be from before the question
        noAnswer = null
        asking = Asking(text, Asking.State.Doing(null))
        if (box.text.trim().toString() == text) box.clearText()
        scope.launch {
            var last: ChatPiece? = null
            val reply = api.stream("/assistant/messages", Question(text)) { piece ->
                val read = read(piece)
                if (read?.type == "doing") scope.launch { if (last == null) asking = Asking(text, Asking.State.Doing(read.text)) }
                else if (read?.type == "done" || read?.type == "failed") last = read
            }
            val end = last
            when {
                end?.type == "done" -> {
                    messages = before + end.messages
                    asking = null
                    if (end.messages.any { it.actions.isNotEmpty() }) onChanged()
                }
                end != null -> failed(text, end.message?.let(NoAnswer::Said) ?: NoAnswer.SomethingWrong)
                reply is ApiResult.Refused -> failed(text, reply.why())
                reply == ApiResult.SignedOut -> Unit
                else -> {
                    asking = Asking(text, Asking.State.Looking)
                    look(text, before.map { it.id }.toSet())
                }
            }
        }
    }

    private fun ApiResult.Refused.why() = error?.message?.let(NoAnswer::Said) ?: NoAnswer.SomethingWrong

    /** Until the server no longer answers: by then the answer is in the chat, or it never comes. */
    private suspend fun look(text: String?, known: Set<String>) {
        while (true) {
            delay(every)
            inFront.first { it }
            when (val reply = api.get<AssistantChat>("/assistant/chat")) {
                is ApiResult.Ok -> {
                    asking = Asking(text, Asking.State.Looking)
                    if (reply.value.answering) continue
                    messages = reply.value.messages
                    problem = null
                    val came = text == null || reply.value.messages.any { it.fromStudent && it.text == text && it.id !in known }
                    if (came) asking = null else failed(checkNotNull(text), NoAnswer.NeverCame)
                    onChanged() // even without an answer it may have changed something first
                    return
                }
                ApiResult.SignedOut -> return
                else -> asking = Asking(text, Asking.State.NoConnection)
            }
        }
    }

    /** The question goes back into the box, to send again, unless something else was typed there. */
    private fun failed(text: String, why: NoAnswer) {
        asking = null
        noAnswer = why
        if (box.text.isBlank()) box.setTextAndPlaceCursorAtEnd(text)
    }

    fun replace(message: ChatMessage) {
        messages = messages?.map { if (it.id == message.id) message else it }
    }

    fun replace(change: ChatChange) {
        messages = messages?.map { it.with(change) }
    }

    fun cleared() {
        loading?.cancel()
        messages = emptyList()
        noAnswer = null
    }

    /** Null for a piece that this version can't read, or that was cut off. */
    private fun read(piece: String): ChatPiece? = try {
        ApiJson.decodeFromString<ChatPiece>(piece)
    } catch (_: SerializationException) {
        null
    }
}
