package dev.piragenth.coursemanager.api

import dev.piragenth.coursemanager.session.Session
import dev.piragenth.coursemanager.session.Sessions
import java.io.IOException
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.serializer
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Cookie
import okhttp3.Headers
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

/** Our server: signing in and out, and `/api/v1`. The one place that talks to it. */
class ApiClient(private val server: HttpUrl, private val sessions: Sessions, http: OkHttpClient = OkHttpClient()) {
    private val http = http.forOurServer(server)

    /** Reads `/api/v1[path]`. */
    suspend inline fun <reified T> get(path: String): ApiResult<T> = call("GET", path, null, serializer<T>())

    /** Writes [body] to `/api/v1[path]`. */
    suspend inline fun <reified B, reified T> put(path: String, body: B): ApiResult<T> =
        call("PUT", path, ApiJson.encodeToString(body), serializer<T>())

    /** Changes a part of what is at `/api/v1[path]`. */
    suspend inline fun <reified B, reified T> patch(path: String, body: B): ApiResult<T> =
        call("PATCH", path, ApiJson.encodeToString(body), serializer<T>())

    @PublishedApi
    internal suspend fun <T> call(method: String, path: String, body: String?, reader: KSerializer<T>): ApiResult<T> {
        val session = sessions.session ?: return ApiResult.SignedOut
        val reply = send(method, "/api/v1$path", body, session) ?: return ApiResult.NoConnection
        if (reply.status == 401) {
            withContext(Dispatchers.IO) { sessions.ended(session) }
            return ApiResult.SignedOut
        }
        if (reply.cookies.isNotEmpty()) withContext(Dispatchers.IO) { sessions.renewed(session, reply.cookies) }
        return try {
            if (reply.ok) ApiResult.Ok(ApiJson.decodeFromString(reader, reply.body))
            else ApiResult.Refused(reply.status, ApiJson.decodeFromString<ErrorBody>(reply.body).error)
        } catch (_: SerializationException) {
            ApiResult.Refused(reply.status, null)
        }
    }

    /** The website's own route. The password goes there and nowhere else: it is never kept. */
    suspend fun signIn(email: String, password: String): SignInResult {
        val body = buildJsonObject {
            put("email", email)
            put("password", password)
        }
        val reply = send("POST", "/api/auth/sign-in/email", body.toString(), null) ?: return SignInResult.NoConnection
        return when {
            reply.ok && reply.cookies.isNotEmpty() -> {
                withContext(Dispatchers.IO) { sessions.signedIn(reply.cookies) }
                SignInResult.SignedIn
            }
            // 400 is an address the server can't read as an email. The website says the same.
            reply.status == 401 || reply.status == 400 -> SignInResult.WrongPassword
            reply.status == 429 -> SignInResult.TooManyAttempts(reply.retryAfter)
            else -> SignInResult.Failed
        }
    }

    /**
     * Ends the session on the server, then erases it here. False when the server didn't confirm: then nothing is erased,
     * because the phone would look signed out while the session lives on for up to 30 days. The Student chooses.
     */
    suspend fun signOut(): Boolean {
        val session = sessions.session ?: return true
        val reply = send("POST", "/api/auth/sign-out", "{}", session)
        if (reply == null || !(reply.ok || reply.status == 401)) return false
        withContext(Dispatchers.IO) { sessions.signedOut(session) }
        return true
    }

    /** Erases the session here without telling the server. */
    suspend fun signOutHere() {
        val session = sessions.session ?: return
        withContext(Dispatchers.IO) { sessions.signedOut(session) }
    }

    private suspend fun send(method: String, path: String, body: String?, session: Session?): Reply? {
        val request = Request.Builder()
            .url(checkNotNull(server.resolve(path)))
            .method(method, body?.toRequestBody(JSON_TYPE))
            .tag(Session::class.java, session)
            .build()
        return http.newCall(request).reply()
    }

    private companion object {
        val JSON_TYPE = "application/json".toMediaType()
    }
}

/** The server may add fields; an older app skips them. */
@PublishedApi
internal val ApiJson = Json { ignoreUnknownKeys = true }

/** Not a data class, so it can't print the cookies. */
private class Reply(val status: Int, headers: Headers, url: HttpUrl, val body: String) {
    val ok = status in 200..299

    /** Every cookie the server set. An empty one clears a cookie, which means nothing here: only a 401 is signed out. */
    val cookies = Cookie.parseAll(url, headers).filter { it.value.isNotEmpty() }.associate { it.name to it.value }

    /** Better Auth sends its own header; the standard one is read too. */
    val retryAfter = (headers["X-Retry-After"] ?: headers["Retry-After"])?.toIntOrNull()?.takeIf { it > 0 }
}

/** The whole reply, or null when none came. */
private suspend fun Call.reply(): Reply? = suspendCancellableCoroutine { waiting ->
    waiting.invokeOnCancellation { cancel() }
    enqueue(
        object : Callback {
            override fun onFailure(call: Call, e: IOException) = waiting.resume(null)

            override fun onResponse(call: Call, response: Response) {
                val reply = try {
                    response.use { Reply(it.code, it.headers, it.request.url, it.body.string()) }
                } catch (_: IOException) {
                    null // the connection broke halfway
                }
                waiting.resume(reply)
            }
        },
    )
}
