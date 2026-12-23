package dev.piragenth.coursemanager.ui.signin

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextObfuscationMode
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedSecureTextField
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextFieldLabelPosition
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.SignInResult
import dev.piragenth.coursemanager.ui.openWebsite
import dev.piragenth.coursemanager.ui.theme.Colour

/** [ended]: the server ended the last session, so say why this screen is showing. */
@Composable
fun SignInScreen(model: SignInViewModel, ended: Boolean) {
    val context = LocalContext.current
    val keyboard = LocalSoftwareKeyboardController.current
    val emailFocus = remember { FocusRequester() }
    val passwordFocus = remember { FocusRequester() }
    val signIn = {
        keyboard?.hide() // or it covers the message
        model.signIn()
    }
    LaunchedEffect(model.emailMissing, model.passwordMissing) {
        if (model.emailMissing) emailFocus.requestFocus() else if (model.passwordMissing) passwordFocus.requestFocus()
    }

    Column(
        Modifier.verticalScroll(rememberScrollState()).safeDrawingPadding().padding(16.dp).padding(top = 32.dp).fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(Modifier.widthIn(max = 400.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Column {
                Text(stringResource(R.string.app_name), Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall)
                Text(stringResource(R.string.sign_in_intro), color = Colour.MutedForeground.value, style = MaterialTheme.typography.bodyMedium)
            }
            val problem = model.problem
            if (problem != null) {
                Message(message(problem), Colour.Destructive, Colour.DestructiveSubtle)
            } else if (ended && !model.pending) {
                Message(stringResource(R.string.sign_in_ended), Colour.MutedForeground, Colour.Muted)
            }
            EmailField(model, Modifier.focusRequester(emailFocus))
            PasswordField(model, signIn, Modifier.focusRequester(passwordFocus))
            Button(
                onClick = signIn,
                enabled = !model.pending,
                shape = MaterialTheme.shapes.medium,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
            ) {
                Text(stringResource(if (model.pending) R.string.signing_in else R.string.sign_in))
            }
            TextButton(
                onClick = { context.openWebsite("/reset-password") },
                contentPadding = PaddingValues(0.dp), // in line with the fields
                modifier = Modifier.heightIn(min = 48.dp),
            ) {
                Text(stringResource(R.string.forgot_password))
            }
        }
    }
}

@Composable
private fun EmailField(model: SignInViewModel, modifier: Modifier) {
    val missing = stringResource(R.string.email_missing).takeIf { model.emailMissing }
    OutlinedTextField(
        state = model.email,
        // The website's field is a "username" too, so a password manager offers the same entry.
        modifier = modifier.fillMaxWidth().semantics {
            contentType = ContentType.Username + ContentType.EmailAddress
            missing?.let { error(it) }
        },
        enabled = !model.pending,
        labelPosition = TextFieldLabelPosition.Above(),
        label = { Text(stringResource(R.string.email)) },
        isError = missing != null,
        supportingText = missing?.let { { FieldError(it) } },
        lineLimits = TextFieldLineLimits.SingleLine,
        shape = MaterialTheme.shapes.small,
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Email, imeAction = ImeAction.Next),
    )
}

@Composable
private fun PasswordField(model: SignInViewModel, signIn: () -> Unit, modifier: Modifier) {
    val missing = stringResource(R.string.password_missing).takeIf { model.passwordMissing }
    var visible by remember { mutableStateOf(false) }
    OutlinedSecureTextField(
        state = model.password,
        modifier = modifier.fillMaxWidth().semantics {
            contentType = ContentType.Password
            missing?.let { error(it) }
        },
        enabled = !model.pending,
        labelPosition = TextFieldLabelPosition.Above(),
        label = { Text(stringResource(R.string.password)) },
        isError = missing != null,
        supportingText = missing?.let { { FieldError(it) } },
        textObfuscationMode = if (visible) TextObfuscationMode.Visible else TextObfuscationMode.RevealLastTyped,
        trailingIcon = {
            IconButton(onClick = { visible = !visible }) {
                Icon(
                    painterResource(if (visible) R.drawable.ic_eye_off else R.drawable.ic_eye),
                    stringResource(if (visible) R.string.hide_password else R.string.show_password),
                )
            }
        },
        shape = MaterialTheme.shapes.small,
        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Password, imeAction = ImeAction.Go),
        onKeyboardAction = { signIn() },
    )
}

/** Under its field: an icon and words, never the colour alone. */
@Composable
private fun FieldError(text: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Icon(painterResource(R.drawable.ic_circle_alert), null, Modifier.size(16.dp))
        Text(text)
    }
}

/** Read out by TalkBack as soon as it appears. */
@Composable
private fun Message(text: String, colour: Colour, background: Colour) {
    Row(
        Modifier
            .fillMaxWidth()
            .semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Assertive }
            .background(background.value, MaterialTheme.shapes.small)
            .padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(painterResource(R.drawable.ic_circle_alert), null, Modifier.size(20.dp), tint = colour.value)
        Text(text, color = colour.value, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun message(problem: SignInResult): String = when (problem) {
    SignInResult.WrongPassword -> stringResource(R.string.wrong_password)
    SignInResult.NoConnection -> stringResource(R.string.no_connection)
    is SignInResult.TooManyAttempts -> when (val seconds = problem.seconds) {
        null -> stringResource(R.string.too_many_attempts)
        in 1..60 -> pluralStringResource(R.plurals.too_many_attempts_seconds, seconds, seconds)
        else -> ((seconds + 59) / 60).let { pluralStringResource(R.plurals.too_many_attempts_minutes, it, it) }
    }
    SignInResult.Failed, SignInResult.SignedIn -> stringResource(R.string.something_wrong)
}
