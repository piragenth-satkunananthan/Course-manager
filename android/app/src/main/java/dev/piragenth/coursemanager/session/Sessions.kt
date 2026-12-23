package dev.piragenth.coursemanager.session

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

sealed interface SessionState {
    /** The saved session is still being read. */
    data object Loading : SessionState

    /** [ended]: the server ended it, so Sign in says why it is showing. */
    data class SignedOut(val ended: Boolean = false) : SessionState

    data class SignedIn(val session: Session) : SessionState
}

/**
 * The one place that knows whether the Student is signed in. The screens follow [state]. Everything else touches the
 * disk, so call it off the main thread.
 */
class Sessions(private val store: SessionStore, private val copies: SavedCopyStore) {
    private val current = MutableStateFlow<SessionState>(SessionState.Loading)
    val state: StateFlow<SessionState> = current.asStateFlow()

    val session: Session? get() = (current.value as? SessionState.SignedIn)?.session

    /** Reads the saved session, once, when the app starts. */
    @Synchronized
    fun load() {
        if (current.value != SessionState.Loading) return
        val cookies = store.read()
        if (cookies == null) copies.delete() // whose it is can't be known any more
        current.value = if (cookies != null) SessionState.SignedIn(Session(cookies)) else SessionState.SignedOut()
    }

    @Synchronized
    fun signedIn(cookies: Map<String, String>) {
        copies.delete() // it may be another account's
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

    /** Everything saved for the Student is erased here. */
    @Synchronized
    private fun erase(used: Session, next: SessionState) {
        if (session?.id !== used.id) return // a newer sign-in: that one hasn't ended
        store.delete()
        copies.delete()
        current.value = next
    }
}
