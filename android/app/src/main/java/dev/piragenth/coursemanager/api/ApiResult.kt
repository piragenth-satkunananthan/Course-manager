package dev.piragenth.coursemanager.api

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

/** What a call to `/api/v1` came back with. Never thrown, so a screen has to say what happened. */
sealed interface ApiResult<out T> {
    data class Ok<T>(val value: T) : ApiResult<T>

    /** No answer: no connection, or the server is down. */
    data object NoConnection : ApiResult<Nothing>

    /** 401. The session is already erased and Sign in is showing. */
    data object SignedOut : ApiResult<Nothing>

    /** The server said no, or answered something the app can't read ([error] is then null). */
    data class Refused(val status: Int, val error: ApiError?) : ApiResult<Nothing>
}

/** The API's error body (src/shared/schemas/common.ts). [code] stays text, so a new one isn't a crash. */
@Serializable
data class ApiError(
    val code: String,
    val message: String,
    val requestId: String = "",
    val fieldErrors: Map<String, String> = emptyMap(),
    /** With `CONFLICT`: the item as it is now. */
    val current: JsonElement? = null,
) {
    /** It can hold a description, which isn't for a log. */
    override fun toString() = "ApiError($code)"
}

@Serializable
internal data class ErrorBody(val error: ApiError)

sealed interface SignInResult {
    data object SignedIn : SignInResult

    data object WrongPassword : SignInResult

    /** 429. [seconds] to wait, when the server says. */
    data class TooManyAttempts(val seconds: Int?) : SignInResult

    data object NoConnection : SignInResult

    data object Failed : SignInResult
}
