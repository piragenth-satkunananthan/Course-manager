package dev.piragenth.coursemanager.api

import dev.piragenth.coursemanager.session.Session
import java.time.Duration
import okhttp3.HttpUrl
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Response

/**
 * Adds the session and our Origin to requests for our own https address, and to no other (ADR-0009). It is a network
 * interceptor, so it looks at every request that really leaves, a followed redirect included, and the session is never
 * part of the request that OkHttp would copy to another host. A request carries a session as its [Session] tag.
 */
internal class OurServerOnly(private val server: HttpUrl) : Interceptor {
    init {
        require(server.isHttps) { "The session is only sent over https" }
    }

    private val origin = server.toString().removeSuffix("/")

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val url = request.url
        if (url.scheme != server.scheme || url.host != server.host || url.port != server.port) return chain.proceed(request)
        val ours = request.newBuilder().header("Origin", origin)
        request.tag(Session::class.java)?.let { ours.header("Cookie", it.cookieHeader()) }
        return chain.proceed(ours.build())
    }
}

/** Redirects are not followed at all: the API sends none, and one could carry the typed password to another host. */
internal fun OkHttpClient.forOurServer(server: HttpUrl): OkHttpClient =
    newBuilder()
        .addNetworkInterceptor(OurServerOnly(server))
        .followRedirects(false)
        .followSslRedirects(false)
        .callTimeout(Duration.ofSeconds(30))
        .build()
