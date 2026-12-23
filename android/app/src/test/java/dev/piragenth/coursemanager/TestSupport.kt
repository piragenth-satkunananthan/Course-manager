package dev.piragenth.coursemanager

import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.session.SessionKey
import dev.piragenth.coursemanager.session.SessionState
import dev.piragenth.coursemanager.session.SessionStore
import dev.piragenth.coursemanager.session.Sessions
import java.io.File
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.OkHttpClient
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.rules.ExternalResource
import org.junit.rules.TemporaryFolder

const val EMAIL = "student@example.com"
const val PASSWORD = "correct horse battery"

/** Made up, but shaped like the server's: a prefix, a dot and percent signs in the value. */
const val COOKIE = "__Secure-any-name.session_token=made-up-token.c2lnbmF0dXJl%3D"
const val SET_COOKIE = "$COOKIE; Max-Age=2592000; Path=/; HttpOnly; Secure; SameSite=Lax"

/** A key like Keystore's, held in memory: the JVM has no Android Keystore. */
class MemoryKey : SessionKey {
    private var key: SecretKey? = null
    var deleted = 0
        private set

    override fun get(): SecretKey = key ?: KeyGenerator.getInstance("AES").run { init(256); generateKey() }.also { key = it }

    override fun delete() {
        key = null
        deleted++
    }
}

/** Stands in for the website's server, over real https, and for any other host. */
class PretendServer : ExternalResource() {
    private val folder = TemporaryFolder()
    val ours = MockWebServer()
    val other = MockWebServer()
    val sessionFile get() = File(folder.root, "session")
    val key = MemoryKey()

    /** Trusts the pretend servers' certificate, and is otherwise the app's own client. */
    lateinit var http: OkHttpClient
        private set
    lateinit var parts: AppParts
        private set

    override fun before() {
        folder.create()
        val certificate = HeldCertificate.Builder().addSubjectAlternativeName("localhost").addSubjectAlternativeName("127.0.0.1").build()
        val server = HandshakeCertificates.Builder().heldCertificate(certificate).build()
        val phone = HandshakeCertificates.Builder().addTrustedCertificate(certificate.certificate).build()
        listOf(ours, other).forEach {
            it.useHttps(server.sslSocketFactory())
            it.start()
        }
        http = OkHttpClient.Builder().sslSocketFactory(phone.sslSocketFactory(), phone.trustManager).build()
        parts = newParts()
    }

    /** The app as it starts, with whatever is on the disk. */
    fun newParts(): AppParts {
        val sessions = Sessions(SessionStore(sessionFile, key))
        return AppParts(sessions, ApiClient(ours.url("/").newBuilder().host("localhost").build(), sessions, http))
    }

    /** The app of a Student who is already signed in. */
    fun signedIn() {
        parts.sessions.load()
        parts.sessions.signedIn(mapOf(COOKIE.substringBefore("=") to COOKIE.substringAfter("=")))
    }

    fun answer(status: Int, body: String = "{}", vararg headers: Pair<String, String>) =
        ours.enqueue(MockResponse.Builder().code(status).body(body).apply { headers.forEach { (n, v) -> addHeader(n, v) } }.build())

    /** From now on there is no server to reach. */
    fun disconnect() = ours.close()

    fun request(): RecordedRequest = checkNotNull(ours.takeRequest(5, java.util.concurrent.TimeUnit.SECONDS)) { "no request came" }

    override fun after() {
        ours.close()
        other.close()
        http.dispatcher.executorService.shutdown()
        http.connectionPool.evictAll()
        folder.delete()
    }
}

val Sessions.isSignedIn get() = state.value is SessionState.SignedIn
