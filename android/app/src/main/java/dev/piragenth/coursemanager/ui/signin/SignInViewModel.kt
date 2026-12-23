package dev.piragenth.coursemanager.ui.signin

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.api.SignInResult
import kotlinx.coroutines.launch

/**
 * The typed text lives here and not in Compose's saved state: that is written out when Android closes the app, and the
 * password is never stored (ADR-0009). It still survives turning the phone.
 */
class SignInViewModel(private val api: ApiClient) : ViewModel() {
    val email = TextFieldState()
    val password = TextFieldState()

    var pending by mutableStateOf(false)
        private set
    var emailMissing by mutableStateOf(false)
        private set
    var passwordMissing by mutableStateOf(false)
        private set

    /** Why the last try failed; null before the first and while trying. */
    var problem by mutableStateOf<SignInResult?>(null)
        private set

    fun signIn() {
        if (pending) return
        val address = email.text.trim().toString()
        problem = null
        emailMissing = address.isEmpty()
        passwordMissing = password.text.isEmpty()
        if (emailMissing || passwordMissing) return

        pending = true
        viewModelScope.launch {
            val result = api.signIn(address, password.text.toString())
            pending = false
            // Signed in, this goes with the screen. Clearing the password first would make a password manager save nothing.
            if (result != SignInResult.SignedIn) problem = result
        }
    }
}
