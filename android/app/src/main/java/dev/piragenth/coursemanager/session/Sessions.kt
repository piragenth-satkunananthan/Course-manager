package dev.piragenth.coursemanager.session

import dev.piragenth.coursemanager.files.OpenedFiles
import java.io.File
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

sealed interface SessionState {
    /** The saved session is still being read. */
    data object Loading : SessionState

    /**
     * [ended]: the server ended it, so Sign in says why it is showing. [unreadable]: there was one, and this phone can't read
     * it any more, so nobody chose to sign out.
     */
    data class SignedOut(val ended: Boolean = false, val unreadable: Boolean = false) : SessionState

    data class SignedIn(val session: Session) : SessionState
}

/**
 * The one place that knows whether the Student is signed in. The screens follow [state]. Everything else touches the
 * disk, so call it off the main thread.
 */
class Sessions(
    private val store: SessionStore,
    private val copies: SavedCopyStore,
    private val phone: SessionStore,
    private val files: OpenedFiles,
) {
    private val current = MutableStateFlow<SessionState>(SessionState.Loading)
    val state: StateFlow<SessionState> = current.asStateFlow()

    val session: Session? get() = (current.value as? SessionState.SignedIn)?.session

    /** Reads the saved session, once, when the app starts. */
    @Synchronized
    fun load() {
        if (current.value != SessionState.Loading) return
        val saved = store.exists
        val cookies = store.read()
        if (cookies == null) forget() // whose it is can't be known any more
        current.value = if (cookies != null) SessionState.SignedIn(Session(cookies)) else SessionState.SignedOut(unreadable = saved)
    }

    @Synchronized
    fun signedIn(cookies: Map<String, String>) {
        forget() // it may be another account's
        store.write(cookies)
        current.value = SessionState.SignedIn(Session(cookies))
    }

    /** The server sent [cookies] again with a reply to [used]. */
    @Synchronized
    fun renewed(used: Session, cookies: Map<String, String>) {
        val now = session?.takeIf { it.id === used.id } ?: return
        val renewed = now.renewed(cookies)
        if (renewed.cookies == now.cookies) return
        store.write(renewed.cookies)
        current.value = SessionState.SignedIn(renewed)
    }

    /** The server answered 401 to a request that carried [used]. */
    fun ended(used: Session) = erase(used, SessionState.SignedOut(ended = true))

    /** The Student signed out of [used]. */
    fun signedOut(used: Session) = erase(used, SessionState.SignedOut())

    /** What was last loaded, to read offline. */
    @Synchronized
    fun savedCopy(): SavedCopy? = if (session != null) copies.read() else null

    /** Keeps [copy], unless [used] has ended since it was loaded. */
    @Synchronized
    fun keep(used: Session, copy: SavedCopy) {
        if (session?.id === used.id) copies.write(copy)
    }

    /** An empty file to fetch one into, unless [used] has ended. Throws when the phone is full. */
    @Synchronized
    fun newFile(used: Session): File? = if (session?.id === used.id) files.new() else null

    /** Keeps [new] as [name], unless [used] ended while it was fetched: the next Student may not find it. */
    @Synchronized
    fun keepFile(used: Session, new: File, name: String): File? = if (session?.id === used.id) files.keep(new, name) else null

    /** Whether [used] has ended. Waits for a sign-out that is still erasing: the files go before the session does. */
    @Synchronized
    fun hasEnded(used: Session): Boolean = session?.id !== used.id

    /** Everything saved for the Student is erased here. */
    @Synchronized
    private fun erase(used: Session, next: SessionState) {
        if (session?.id !== used.id) return // a newer sign-in: that one hasn't ended
        store.delete()
        forget()
        current.value = next
    }

    /** What the phone keeps for its reminders, by name. Null when signed out. */
    @Synchronized
    fun phone(): Map<String, String>? = if (session != null) phone.read().orEmpty() else null

    /** Changes it, and returns it as it is now. Null when signed out: then nothing is kept. */
    @Synchronized
    fun changePhone(change: (Map<String, String>) -> Map<String, String>): Map<String, String>? {
        val before = phone() ?: return null
        return change(before).also { if (it != before) phone.write(it) }
    }

    /** The offline copy, the opened files and the reminders' key. That reminders are switched off says nothing about the Student, so it stays. */
    private fun forget() {
        copies.delete()
        files.deleteAll()
        val off = phone.read().orEmpty().filterKeys { it == REMINDERS_OFF }
        if (off.isEmpty()) phone.delete() else phone.write(off)
    }

    companion object {
        /** In [phone] when the Student switched phone reminders off. */
        const val REMINDERS_OFF = "off"
    }
}
