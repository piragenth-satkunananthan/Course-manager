package dev.piragenth.coursemanager.ui.settings

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.reminders.PhoneReminders
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

class AppSettingsViewModel(private val api: ApiClient, val reminders: PhoneReminders) : ViewModel() {
    var pending by mutableStateOf(false)
        private set

    /** The server didn't confirm the last Sign out, so the Student is asked what to do. */
    var failed by mutableStateOf(false)
        private set

    /** On success the session is gone, and Sign in replaces this screen by itself. */
    fun signOut() {
        if (pending) return
        failed = false
        pending = true
        viewModelScope.launch {
            reminders.signingOut()
            failed = !api.signOut()
            if (failed) reminders.opened() // still signed in, so the reminders go on
            pending = false
        }
    }

    /**
     * The server may be back: then it takes this phone off, and doesn't email later that it gets no reminders. The Student
     * has chosen, so leaving the screen meanwhile doesn't stop it.
     */
    fun signOutHere() {
        if (pending) return
        failed = false
        pending = true
        viewModelScope.launch {
            withContext(NonCancellable) {
                withTimeoutOrNull(5.seconds) { reminders.signingOut() }
                api.signOutHere()
            }
            pending = false
        }
    }

    fun staySignedIn() {
        failed = false
    }
}
