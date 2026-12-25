package dev.piragenth.coursemanager.api

import dev.piragenth.coursemanager.session.Session
import dev.piragenth.coursemanager.session.Sessions
import java.io.IOException
import java.time.Duration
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
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okio.BufferedSink
import okio.BufferedSource

/** Our server: signing in and out, and `/api/v1`. The one place that talks to it. */
class ApiClient(private val server: HttpUrl, private val sessions: Sessions, http: OkHttpClient = OkHttpClient()) {
    private val http = http.forOurServer(server)

    /** For an answer that comes in pieces, with minutes between them. Half a minute of silence counts as a dropped connection. */
    private val patient = this.http.newBuilder().callTimeout(Duration.ofMinutes(5)).readTimeout(Duration.ofSeconds(30)).build()

    /** Reads `/api/v1[path]`. */
    suspend inline fun <reified T> get(path: String): ApiResult<T> = call("GET", path, null, serializer<T>())

    /** Writes [body] to `/api/v1[path]`. */
    suspend inline fun <reified B, reified T> put(path: String, body: B): ApiResult<T> =
        call("PUT", path, ApiJson.encodeToString(body), serializer<T>())

    /** Changes a part of what is at `/api/v1[path]`. */
    suspend inline fun <reified B, reified T> patch(path: String, body: B): ApiResult<T> =
        call("PATCH", path, ApiJson.encodeToString(body), serializer<T>())

    /** Adds [body] to the list at `/api/v1[path]`. */
    suspend inline fun <reified B, reified T> post(path: String, body: B): ApiResult<T> =
        call("POST", path, ApiJson.encodeToString(body), serializer<T>())

    /**
     * Sends [body] once to `/api/v1[path]`, which answers in pieces: each is given to [onPiece] as it comes, on another thread.
     * "Ok" means only that the answer has ended.
     */
    suspend inline fun <reified B> stream(path: String, body: B, noinline onPiece: (String) -> Unit): ApiResult<Unit> =
        streamed(path, ApiJson.encodeToString(body), onPiece)

    @PublishedApi
    internal suspend fun streamed(path: String, body: String, onPiece: (String) -> Unit): ApiResult<Unit> =
        ask("POST", path, body, onPiece = onPiece) { if (it.ok) ApiResult.Ok(Unit) else null }

    /** Deletes what is at `/api/v1[path]`. */
    suspend fun delete(path: String, signingOut: Boolean = false): ApiResult<Unit> =
        call("DELETE", path, null, serializer<Unit>(), signingOut)

    /** [signingOut]: [signOut] comes next and ends the session, so a 401 doesn't: it was the Student who chose it. */
    @PublishedApi
    internal suspend fun <T> call(
        method: String,
        path: String,
        body: String?,
        reader: KSerializer<T>,
        signingOut: Boolean = false,
    ): ApiResult<T> = ask(method, path, body, signingOut) {
        if (it.ok) ApiResult.Ok(ApiJson.decodeFromString(reader, it.body.ifEmpty { "{}" })) else null // 204 has no body
    }

    /**
     * Where the file of `/api/v1[path]` can be read for the next 5 minutes, by anyone who has the address: so it is never
     * shown, saved or logged. The file itself is fetched without the session, by `StoredFiles`.
     */
    suspend fun link(path: String): ApiResult<HttpUrl> =
        ask("GET", path, null) { reply -> reply.location?.takeIf { reply.status == 302 }?.let { ApiResult.Ok(it) } }

    /** [read] is null for a reply that isn't what was asked for: then the server refused. */
    private suspend fun <T> ask(
        method: String,
        path: String,
        body: String?,
        signingOut: Boolean = false,
        onPiece: ((String) -> Unit)? = null,
        read: (Reply) -> ApiResult.Ok<T>?,
    ): ApiResult<T> {
        val session = sessions.session ?: return ApiResult.SignedOut
        val reply = send(method, "/api/v1$path", body, session, onPiece) ?: return ApiResult.NoConnection
        if (reply.status == 401) {
            if (!signingOut) withContext(Dispatchers.IO) { sessions.ended(session) }
            return ApiResult.SignedOut
        }
        if (reply.cookies.isNotEmpty()) withContext(Dispatchers.IO) { sessions.renewed(session, reply.cookies) }
        return try {
            read(reply) ?: ApiResult.Refused(reply.status, ApiJson.decodeFromString<ErrorBody>(reply.body).error)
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

    private suspend fun send(method: String, path: String, body: String?, session: Session?, onPiece: ((String) -> Unit)? = null): Reply? {
        val request = Request.Builder()
            .url(checkNotNull(server.resolve(path)))
            .method(method, body?.toRequestBody(JSON_TYPE)?.let { if (method == "POST") SentOnce(it) else it })
            .tag(Session::class.java, session)
            .build()
        return (if (onPiece == null) http else patient).newCall(request).reply(onPiece)
    }

    private companion object {
        val JSON_TYPE = "application/json".toMediaType()
    }
}

/**
 * OkHttp sends a request again by itself when the connection breaks before the answer. A POST adds something, and the first
 * one may have arrived, so it would be added twice: here the caller hears that no answer came.
 */
private class SentOnce(private val body: RequestBody) : RequestBody() {
    override fun contentType() = body.contentType()

    override fun contentLength() = body.contentLength()

    override fun writeTo(sink: BufferedSink) = body.writeTo(sink)

    override fun isOneShot() = true
}

/** The server may add fields; an older app skips them. */
@PublishedApi
internal val ApiJson = Json { ignoreUnknownKeys = true }

/** Not a data class, so it can't print the cookies. */
private class Reply(val status: Int, headers: Headers, url: HttpUrl, val body: String) {
    val ok = status in 200..299

    /** Every cookie the server set. An empty one clears a cookie, which means nothing here: only a 401 is signed out. */
    val cookies = Cookie.parseAll(url, headers).filter { it.value.isNotEmpty() }.associate { it.name to it.value }

    /** Of a redirect, which is never followed with the session. */
    val location = headers["Location"]?.toHttpUrlOrNull()?.takeIf { it.isHttps }

    /** Better Auth sends its own header; the standard one is read too. */
    val retryAfter = (headers["X-Retry-After"] ?: headers["Retry-After"])?.toIntOrNull()?.takeIf { it > 0 }
}

/** The whole reply, or null when none came. With [onPiece] a good reply's text goes there, piece by piece, and isn't kept. */
private suspend fun Call.reply(onPiece: ((String) -> Unit)?): Reply? = suspendCancellableCoroutine { waiting ->
    waiting.invokeOnCancellation { cancel() }
    enqueue(
        object : Callback {
            override fun onFailure(call: Call, e: IOException) = waiting.resume(null)

            override fun onResponse(call: Call, response: Response) {
                val reply = try {
                    response.use {
                        val pieces = onPiece != null && it.isSuccessful
                        if (pieces) it.body.source().eachPiece(onPiece)
                        Reply(it.code, it.headers, it.request.url, if (pieces) "" else it.body.string())
                    }
                } catch (_: IOException) {
                    null // the connection broke halfway
                }
                waiting.resume(reply)
            }
        },
    )
}

/** Server-sent events: each piece is a line that begins with "data: ". */
private fun BufferedSource.eachPiece(onPiece: (String) -> Unit) {
    while (true) {
        val line = readUtf8Line() ?: return
        if (line.startsWith(PIECE)) onPiece(line.substring(PIECE.length))
    }
}

private const val PIECE = "data: "
