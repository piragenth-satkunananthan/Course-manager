package dev.piragenth.coursemanager.api

import dev.piragenth.coursemanager.AppParts
import dev.piragenth.coursemanager.COOKIE
import dev.piragenth.coursemanager.EMAIL
import dev.piragenth.coursemanager.PASSWORD
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.SET_COOKIE
import dev.piragenth.coursemanager.isSignedIn
import dev.piragenth.coursemanager.session.Session
import dev.piragenth.coursemanager.session.SessionState
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import mockwebserver3.MockResponse
import mockwebserver3.SocketEffect
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.shadows.ShadowLog

@Serializable
data class Thing(val name: String)

@RunWith(RobolectricTestRunner::class)
class ApiClientTest {
    @get:Rule
    val server = PretendServer()
    private val parts: AppParts get() = server.parts
    private val origin get() = "https://localhost:${server.ours.port}"

    private fun signIn() = runBlocking { parts.api.signIn(EMAIL, PASSWORD) }

    // An answer in pieces

    private fun stream(reply: MockResponse): Pair<ApiResult<Unit>, List<String>> {
        parts.sessions.load()
        server.signedIn()
        server.answer(reply)
        val pieces = CopyOnWriteArrayList<String>()
        return runBlocking { parts.api.stream("/assistant/messages", Question("?")) { pieces += it } } to pieces
    }

    @Test
    fun `an answer comes piece by piece`() {
        val (end, pieces) = stream(server.pieces("data: one\n\n: a comment\n\ndata: two மரம்\n\n"))
        assertEquals(ApiResult.Ok(Unit), end)
        assertEquals(listOf("one", "two மரம்"), pieces)
        val sent = server.request()
        assertEquals("POST /api/v1/assistant/messages", "${sent.method} ${sent.target}")
        assertEquals(COOKIE, sent.headers["Cookie"])
    }

    @Test
    fun `an answer that breaks off keeps what came, and isn't asked for again`() {
        val (end, pieces) = stream(server.pieces("data: one\n\n" + "data: two\n\n".repeat(20_000)).newBuilder().onResponseBody(SocketEffect.CloseSocket()).build())
        assertEquals(ApiResult.NoConnection, end)
        assertEquals("one", pieces.first())
        server.request()
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `a refusal is read as any other`() {
        val (end, pieces) = stream(server.page(429, """{"error":{"code":"RATE_LIMITED","message":"Wait."}}"""))
        assertEquals("Wait.", (end as ApiResult.Refused).error?.message)
        assertEquals(emptyList<String>(), pieces)
    }

    // Signing in

    @Test
    fun `signs in through the website's route, with our Origin, and keeps whatever cookies come back`() {
        parts.sessions.load()
        server.answer(200, "{}", "Set-Cookie" to SET_COOKIE, "Set-Cookie" to "second=2; Path=/; Max-Age=0")
        assertEquals(SignInResult.SignedIn, signIn())

        val sent = server.request()
        assertEquals("POST /api/auth/sign-in/email", "${sent.method} ${sent.target}")
        assertEquals(origin, sent.headers["Origin"])
        assertEquals("application/json", sent.headers["Content-Type"]?.substringBefore(";"))
        assertNull(sent.headers["Cookie"])
        val body = Json.parseToJsonElement(checkNotNull(sent.body).utf8()).jsonObject.mapValues { it.value.jsonPrimitive.content }
        assertEquals(mapOf("email" to EMAIL, "password" to PASSWORD), body)

        // The second one's Max-Age says "gone", which the app ignores: only a 401 means signed out (ADR-0009).
        server.answer(200, """{"name":"x"}""")
        runBlocking { parts.api.get<Thing>("/thing") }
        assertEquals("$COOKIE; second=2", server.request().headers["Cookie"])
    }

    @Test
    fun `the session is still there after a restart`() {
        parts.sessions.load()
        server.answer(200, "{}", "Set-Cookie" to SET_COOKIE)
        signIn()
        assertTrue(server.newParts().sessions.apply { load() }.isSignedIn)
    }

    @Test
    fun `each way of failing to sign in has its own result, and none keeps a session`() {
        parts.sessions.load()
        server.answer(401)
        assertEquals(SignInResult.WrongPassword, signIn())
        server.answer(400)
        assertEquals(SignInResult.WrongPassword, signIn())
        server.answer(429, "{}", "X-Retry-After" to "42")
        assertEquals(SignInResult.TooManyAttempts(42), signIn())
        server.answer(429, "{}", "Retry-After" to "7")
        assertEquals(SignInResult.TooManyAttempts(7), signIn())
        server.answer(429, "{}", "Retry-After" to "Wed, 23 Dec 2026 08:00:00 GMT")
        assertEquals(SignInResult.TooManyAttempts(null), signIn())
        server.answer(500, "<html>")
        assertEquals(SignInResult.Failed, signIn())
        server.answer(200, "{}")
        assertEquals("no cookie", SignInResult.Failed, signIn())
        server.disconnect()
        assertEquals(SignInResult.NoConnection, signIn())
        assertEquals(SessionState.SignedOut(), parts.sessions.state.value)
        assertFalse(server.sessionFile.exists())
    }

    // The session goes to our own address only

    @Test
    fun `the session goes with a read and a write to our server`() {
        server.signedIn()
        server.answer(200, """{"name":"read"}""")
        assertEquals(ApiResult.Ok(Thing("read")), runBlocking { parts.api.get<Thing>("/thing?a=1") })
        server.request().let {
            assertEquals("GET /api/v1/thing?a=1", "${it.method} ${it.target}")
            assertEquals(COOKIE, it.headers["Cookie"])
        }
        server.answer(200, """{"name":"written"}""")
        assertEquals(ApiResult.Ok(Thing("written")), runBlocking { parts.api.put<Thing, Thing>("/thing", Thing("new")) })
        server.request().let {
            assertEquals("PUT /api/v1/thing", "${it.method} ${it.target}")
            assertEquals(COOKIE, it.headers["Cookie"])
            assertEquals(origin, it.headers["Origin"])
            assertEquals("""{"name":"new"}""", it.body?.utf8())
        }
    }

    @Test
    fun `a redirect to another host is not followed, with the session or the password`() {
        val elsewhere = server.other.url("/stolen").toString()
        server.signedIn()
        for (status in listOf(301, 302, 303, 307, 308)) {
            server.answer(status, "", "Location" to elsewhere)
            assertEquals(ApiResult.Refused(status, null), runBlocking { parts.api.get<Thing>("/thing") })
            server.answer(status, "", "Location" to elsewhere)
            assertEquals(SignInResult.Failed, signIn())
        }
        assertEquals(0, server.other.requestCount)
    }

    /** The second lock: were redirects ever switched on, or another address asked for, the session still stays here. */
    @Test
    fun `another host, port or plain http never gets the session or our Origin`() {
        val ours = server.ours.url("/").newBuilder().host("localhost").build()
        val following = server.http.forOurServer(ours).newBuilder().followRedirects(true).followSslRedirects(true).build()
        val session = Session(mapOf("name" to "token"))
        fun ask(url: String) = following.newCall(Request.Builder().url(url).tag(Session::class.java, session).build()).execute().close()

        server.answer(307, "", "Location" to server.other.url("/redirected").newBuilder().host("127.0.0.1").build().toString())
        server.other.enqueue(MockResponse())
        ask("$ours")
        assertEquals("name=token", server.request().headers["Cookie"])
        val redirected = server.other.takeRequest()
        assertEquals("/redirected", redirected.target)
        assertNull(redirected.headers["Cookie"])
        assertNull(redirected.headers["Origin"])

        server.other.enqueue(MockResponse())
        ask("https://localhost:${server.other.port}/other-port")
        assertNull(server.other.takeRequest().headers["Cookie"])

        server.answer(200)
        ask("https://127.0.0.1:${server.ours.port}/other-name")
        assertNull(server.request().headers["Cookie"])
    }

    @Test
    fun `an http address is refused when the app is built`() {
        assertThrows(IllegalArgumentException::class.java) { ApiClient("http://localhost/".toHttpUrl(), parts.sessions) }
    }

    @Test
    fun `a server with another certificate gets nothing`() {
        server.signedIn()
        val strict = ApiClient(server.ours.url("/").newBuilder().host("localhost").build(), parts.sessions)
        assertEquals(ApiResult.NoConnection, runBlocking { strict.get<Thing>("/thing") })
        assertEquals(0, server.ours.requestCount)
        assertTrue(parts.sessions.isSignedIn)
    }

    // Answers from /api/v1

    @Test
    fun `any 401 erases the session and leads to Sign in`() {
        server.signedIn()
        server.answer(401, """{"error":{"code":"UNAUTHENTICATED","message":"Sign in to continue","requestId":"1"}}""", "Set-Cookie" to "name=; Max-Age=0")
        assertEquals(ApiResult.SignedOut, runBlocking { parts.api.put<Thing, Thing>("/thing", Thing("x")) })
        assertEquals(SessionState.SignedOut(ended = true), parts.sessions.state.value)
        assertFalse(server.sessionFile.exists())
    }

    @Test
    fun `a 401 that belongs to an older session doesn't erase a newer one`() = runBlocking {
        server.signedIn()
        server.answer(MockResponse.Builder().code(401).headersDelay(1, java.util.concurrent.TimeUnit.SECONDS).build())
        val slow = async(kotlinx.coroutines.Dispatchers.IO) { parts.api.get<Thing>("/slow") }
        server.request() // it has left, with the old session
        parts.api.signOutHere()
        server.answer(200, "{}", "Set-Cookie" to "name=newer")
        assertEquals(SignInResult.SignedIn, parts.api.signIn(EMAIL, PASSWORD))
        assertEquals(ApiResult.SignedOut, slow.await())
        assertEquals(mapOf("name" to "newer"), parts.sessions.session?.cookies)
        assertTrue(server.sessionFile.exists())
    }

    @Test
    fun `an add that arrived but got no answer isn't sent again by itself`() {
        server.signedIn()
        runBlocking { parts.api.get<Thing>("/dashboard") } // OkHttp sends again on a connection that has worked before
        server.answer(MockResponse.Builder().code(201).onRequestBody(SocketEffect.CloseSocket()).build())
        server.answer(201, """{"name":"twice"}""")
        assertEquals(ApiResult.NoConnection, runBlocking { parts.api.post<Thing, Thing>("/things", Thing("new")) })
        server.request()
        assertTrue("it was sent again", server.noMoreRequests())
    }

    @Test
    fun `other errors keep the session and carry the server's message`() {
        server.signedIn()
        for (status in listOf(400, 403, 404, 409, 429, 500)) {
            server.answer(status, """{"error":{"code":"NEW_CODE","message":"Why","requestId":"7","fieldErrors":{"status":"No"},"current":{"a":1}},"more":1}""")
            assertEquals(
                ApiResult.Refused(status, ApiError("NEW_CODE", "Why", "7", mapOf("status" to "No"), buildJsonObject { put("a", 1) })),
                runBlocking { parts.api.get<Thing>("/thing") },
            )
        }
        server.answer(502, "<html>Bad gateway</html>")
        assertEquals(ApiResult.Refused(502, null), runBlocking { parts.api.get<Thing>("/thing") })
        assertTrue(parts.sessions.isSignedIn)
    }

    @Test
    fun `fields added later are skipped, and an answer it can't read is not a crash`() {
        server.signedIn()
        server.answer(200, """{"name":"x","added":{"later":[1]}}""")
        assertEquals(ApiResult.Ok(Thing("x")), runBlocking { parts.api.get<Thing>("/thing") })
        for (body in listOf("", "null", "[]", """{"name":""", """{"other":1}""")) {
            server.answer(200, body)
            assertEquals(body, ApiResult.Refused(200, null), runBlocking { parts.api.get<Thing>("/thing") })
        }
    }

    @Test
    fun `no connection, or one that breaks halfway, keeps the session`() {
        server.signedIn()
        server.answer(MockResponse.Builder().body("""{"name":"half"}""").onResponseBody(SocketEffect.CloseSocket()).build())
        assertEquals(ApiResult.NoConnection, runBlocking { parts.api.get<Thing>("/thing") })
        server.disconnect()
        assertEquals(ApiResult.NoConnection, runBlocking { parts.api.get<Thing>("/thing") })
        assertTrue(parts.sessions.isSignedIn)
    }

    @Test
    fun `a renewed cookie replaces the old one, and a cleared one is ignored unless it is a 401`() {
        server.signedIn()
        server.answer(200, """{"name":"x"}""", "Set-Cookie" to "${COOKIE.substringBefore("=")}=renewed", "Set-Cookie" to "gone=; Max-Age=0")
        runBlocking { parts.api.get<Thing>("/thing") }
        assertEquals(mapOf(COOKIE.substringBefore("=") to "renewed"), parts.sessions.session?.cookies)
    }

    @Test
    fun `signed out, nothing is asked`() {
        parts.sessions.load()
        assertEquals(ApiResult.SignedOut, runBlocking { parts.api.get<Thing>("/thing") })
        assertEquals(0, server.ours.requestCount)
    }

    // Signing out

    @Test
    fun `sign out ends the session on the server, then here`() {
        server.signedIn()
        server.answer(200, """{"success":true}""")
        assertTrue(runBlocking { parts.api.signOut() })
        val sent = server.request()
        assertEquals("POST /api/auth/sign-out", "${sent.method} ${sent.target}")
        assertEquals(COOKIE, sent.headers["Cookie"])
        assertEquals(origin, sent.headers["Origin"])
        assertEquals(SessionState.SignedOut(), parts.sessions.state.value)
        assertFalse(server.sessionFile.exists())
    }

    @Test
    fun `without the server's yes the session stays, until the Student chooses this phone only`() {
        server.signedIn()
        server.answer(403)
        assertFalse(runBlocking { parts.api.signOut() })
        server.answer(500)
        assertFalse(runBlocking { parts.api.signOut() })
        server.disconnect()
        assertFalse(runBlocking { parts.api.signOut() })
        assertTrue(parts.sessions.isSignedIn)

        runBlocking { parts.api.signOutHere() }
        assertEquals(SessionState.SignedOut(), parts.sessions.state.value)
        assertFalse(server.sessionFile.exists())
    }

    // Where a file can be read

    @Test
    fun `a file's link is read from the 302, exactly as it came, and never followed`() {
        server.signedIn()
        server.answer(server.link())
        val link = (runBlocking { parts.api.link("/attachments/1/file") } as ApiResult.Ok).value
        assertEquals("https://localhost:${server.other.port}/files/1?sp=r&sig=a%2Bb%3D", link.toString())
        assertEquals("GET /api/v1/attachments/1/file", server.request().let { "${it.method} ${it.target}" })
        assertEquals(0, server.other.requestCount)
    }

    @Test
    fun `a 302 without a link, or to plain http, is refused, and so is one where an answer was expected`() {
        server.signedIn()
        server.answer(302, "")
        assertEquals(ApiResult.Refused(302, null), runBlocking { parts.api.link("/attachments/1/file") })
        server.answer(302, "", "Location" to "http://localhost/files/1")
        assertEquals(ApiResult.Refused(302, null), runBlocking { parts.api.link("/attachments/1/file") })
        server.answer(200, "{}", "Location" to "https://localhost/files/1")
        assertEquals(ApiResult.Refused(200, null), runBlocking { parts.api.link("/attachments/1/file") })
        server.answer(server.link())
        assertEquals(ApiResult.Refused(302, null), runBlocking { parts.api.get<Thing>("/thing") })
        assertEquals(0, server.other.requestCount)
    }

    @Test
    fun `asking for a link renews the cookies, and a 401 ends the session`() {
        server.signedIn()
        server.answer(server.link().newBuilder().addHeader("Set-Cookie", "second=2; Path=/").build())
        runBlocking { parts.api.link("/attachments/1/file") }
        assertEquals("2", parts.sessions.session?.cookies?.get("second"))
        server.answer(401)
        assertEquals(ApiResult.SignedOut, runBlocking { parts.api.link("/attachments/1/file") })
        assertFalse(parts.sessions.isSignedIn)
    }

    @Test
    fun `nothing about the session or the password is logged`() {
        ShadowLog.clear()
        parts.sessions.load()
        server.answer(200, "{}", "Set-Cookie" to SET_COOKIE)
        signIn()
        server.answer(500, "<html>")
        runBlocking { parts.api.get<Thing>("/thing") }
        server.answer(200)
        runBlocking { parts.api.signOut() }
        val logged = ShadowLog.getLogs().joinToString("\n") { "${it.tag} ${it.msg} ${it.throwable}" }
        for (secret in listOf("made-up-token", "session_token", PASSWORD, EMAIL)) assertFalse(secret, logged.contains(secret))
    }
}
