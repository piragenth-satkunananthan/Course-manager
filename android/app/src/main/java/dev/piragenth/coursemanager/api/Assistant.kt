package dev.piragenth.coursemanager.api

import kotlinx.serialization.Serializable

/**
 * The chat with the Assistant (src/shared/schemas/assistant.ts). Shown, and never saved or logged (A9), so nothing here
 * prints it.
 *
 * [answering]: an answer is still on its way. Once it isn't, the answer is in [messages], or it never comes.
 */
@Serializable
class AssistantChat(val answering: Boolean, val messages: List<ChatMessage>)

/** [choices]: the answers to a question back to the Student, each sent as their next message. */
@Serializable
class ChatMessage(
    val id: String,
    val role: String,
    val text: String,
    val links: List<ChatLink>,
    val choices: List<String>,
    val actions: List<ChatChange>,
    val proposal: Proposal?,
) {
    val fromStudent get() = role == "student"

    fun with(change: ChatChange) = ChatMessage(id, role, text, links, choices, actions.map { if (it.id == change.id) change else it }, proposal)
}

@Serializable
class ChatLink(val label: String, val href: String)

/** Changes that wait for Apply. [changes] says exactly what will happen. */
@Serializable
class Proposal(val id: String, val status: String, val changes: List<String>)

/** What Apply and Cancel answer. [problem]: what stopped it halfway. */
@Serializable
class Decided(val message: ChatMessage?, val problem: String?)

@Serializable
class Question(val text: String)

/** One piece of the answer: "doing" with [text], then "done" with [messages], or "failed" with [message]. */
@Serializable
class ChatPiece(val type: String, val text: String? = null, val messages: List<ChatMessage> = emptyList(), val message: String? = null)
