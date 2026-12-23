package dev.piragenth.coursemanager.reminders

import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.Deadline
import dev.piragenth.coursemanager.session.SessionState
import dev.piragenth.coursemanager.session.Sessions
import dev.piragenth.coursemanager.session.Sessions.Companion.REMINDERS_OFF
import java.security.SecureRandom
import java.util.Base64
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable

/** This phone, as Google and Android see it. Tests make their own. */
interface Phone {
    /** Android shows this app's reminders. */
    val allowed: Boolean

    /** Google gives this phone an address, which comes to [PhoneReminders.registered]: also when it is the same one. */
    suspend fun register()

    suspend fun unregister()

    fun cancel(type: String, id: String)

    fun cancelAll()
}

/** [asked]: the Student has answered why the app wants to show reminders. */
data class ReminderState(val on: Boolean, val allowed: Boolean, val asked: Boolean)

/** The body of `PUT /phone`. */
@Serializable
class PhoneBody(val address: String, val key: String) {
    override fun toString() = "PhoneBody"
}

/** Its reply. [registerAgain]: Google had dropped this address, and only a new registration repairs that. */
@Serializable
class PhoneReply(val registerAgain: Boolean = false)

/**
 * The one place that decides whether the server may send this phone reminders. It may once the Student has agreed, while
 * the switch is on and Android shows them: Google slows down messages to an app that shows nothing.
 */
class PhoneReminders(private val sessions: Sessions, private val api: ApiClient, private val phone: Phone) {
    /** One thread, so two taps on the switch are saved in the order they came. */
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))
    private val oneByOne = Mutex()
    private val mayRegisterAgain = AtomicBoolean(true)

    private val current = MutableStateFlow<ReminderState?>(null)

    /** Null until it is read, and when signed out. */
    val state: StateFlow<ReminderState?> = current.asStateFlow()

    val allowed get() = phone.allowed

    /** The app is in front (again), after a sign-in too: this repairs whatever failed before. */
    fun opened() {
        mayRegisterAgain.set(true)
        scope.launch { refresh() }
    }

    fun switch(on: Boolean) = change { if (on) it - REMINDERS_OFF + (ASKED to YES) else it + (REMINDERS_OFF to YES) }

    /**
     * The Student answered the explanation. "Not now" switches reminders off where Android already allows them: nothing else
     * would keep them from coming.
     */
    fun answered(yes: Boolean) = change { it + (ASKED to YES) + if (yes || !phone.allowed) emptyMap() else mapOf(REMINDERS_OFF to YES) }

    private fun change(how: (Map<String, String>) -> Map<String, String>) {
        scope.launch {
            current.value = sessions.changePhone(how)?.let(::state)
            refresh()
        }
    }

    /** Brings Google and the server in line with what the Student chose and Android allows. */
    suspend fun refresh() = withContext(Dispatchers.IO) {
        oneByOne.withLock {
            sessions.load()
            val kept = sessions.phone()
            current.value = kept?.let(::state)
            when {
                kept == null -> Unit
                wanted(kept) -> phone.register()
                KEY in kept && takenOff() -> phone.unregister()
            }
        }
    }

    /** Google gave this phone [address]. It may have started the app to say so. */
    suspend fun registered(address: String): Unit = withContext(Dispatchers.IO) {
        sessions.load()
        if (sessions.phone()?.let(::wanted) != true) return@withContext
        val key = sessions.changePhone { if (KEY in it) it else it - SHOWN + (KEY to newKey()) }?.get(KEY) ?: return@withContext
        val reply = api.put<PhoneBody, PhoneReply>("/phone", PhoneBody(address, key))
        if (sessions.phone()?.let(::wanted) == false) {
            // Switched off meanwhile. With the key back in its place, this is tried until the server has taken the phone off.
            sessions.changePhone { it + (KEY to key) }
            scope.launch { refresh() }
        } else if (reply is ApiResult.Ok && reply.value.registerAgain && mayRegisterAgain.getAndSet(false)) {
            phone.unregister()
            phone.register()
        }
    }

    /** Before the session ends, because the server asks for it. Whatever comes back, the sign-out goes on. */
    suspend fun signingOut() = withContext(Dispatchers.IO) {
        if (sessions.phone().orEmpty().containsKey(KEY)) takenOff(signingOut = true)
    }

    private suspend fun takenOff(signingOut: Boolean = false): Boolean {
        val done = api.delete("/phone", signingOut) is ApiResult.Ok
        if (done) sessions.changePhone { it - KEY - SHOWN }
        return done
    }

    /** From the app's start on: when a sign-in ends, however it ends, its reminders go and Google forgets this phone. */
    fun follow() {
        scope.launch {
            sessions.state.collect { now ->
                if (now !is SessionState.SignedOut) return@collect
                current.value = null
                // Nobody signed out of a session that can't be read: a reminder that says so stays.
                if (!now.unreadable) phone.cancelAll()
                // Not waited for: Google can be slow, and the next sign-out would be missed.
                scope.launch { oneByOne.withLock { if (sessions.session == null) phone.unregister() } }
            }
        }
    }

    /** The server has this Assignment as Submitted, or no longer has it. */
    fun submitted(id: String) = phone.cancel(Deadline.ASSIGNMENT, id)

    private fun wanted(kept: Map<String, String>) = state(kept).run { on && allowed && asked }

    private fun state(kept: Map<String, String>) = ReminderState(on = REMINDERS_OFF !in kept, phone.allowed, asked = ASKED in kept)

    private fun newKey() = Base64.getEncoder().encodeToString(ByteArray(KEY_BYTES).also(SecureRandom()::nextBytes))

    /** What [Sessions.phone] keeps, besides [REMINDERS_OFF]. */
    companion object {
        /** The message key, in base64. It is there exactly while the server may have this phone. */
        const val KEY = "key"

        /** The reminders this phone has shown (ids and times only), as [ReminderNotifications] writes them. */
        const val SHOWN = "shown"
        const val ASKED = "asked"
        private const val YES = "yes"
        private const val KEY_BYTES = 32
    }
}
