package dev.piragenth.coursemanager.ui.settings

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.reminders.PhoneReminders
import kotlinx.coroutines.launch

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

    fun signOutHere() {
        failed = false
        viewModelScope.launch { api.signOutHere() }
    }

    fun staySignedIn() {
        failed = false
    }
}
