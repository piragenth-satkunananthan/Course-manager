package dev.piragenth.coursemanager.reminders

import dev.piragenth.coursemanager.AppParts
import dev.piragenth.coursemanager.EMAIL
import dev.piragenth.coursemanager.PASSWORD
import dev.piragenth.coursemanager.PretendServer
import dev.piragenth.coursemanager.SET_COOKIE
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.example
import dev.piragenth.coursemanager.session.Sessions.Companion.REMINDERS_OFF
import dev.piragenth.coursemanager.waitUntil
import java.util.Base64
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.RecordedRequest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class PhoneRemindersTest {
    @get:Rule
    val server = PretendServer()
    private val phone get() = server.phone
    private val parts get() = server.parts
    private val reminders get() = parts.reminders
    private val kept get() = parts.sessions.phone()

    private fun signedIn() {
        server.signedIn()
        phone.address = ADDRESS
    }

    private fun opened(parts: AppParts = server.parts) = runBlocking { parts.reminders.refresh() }

    private fun registered(): String {
        server.answer(204, "")
        opened()
        return key(server.request())
    }

    private fun RecordedRequest.line() = "$method $target"

    private fun key(request: RecordedRequest): String {
        assertEquals("PUT /api/v1/phone", request.line())
        return Json.parseToJsonElement(checkNotNull(request.body).utf8()).jsonObject.getValue("key").jsonPrimitive.content
    }

    private fun signInAgain() = runBlocking {
        server.answer(200, "{}", "Set-Cookie" to SET_COOKIE)
        parts.api.signIn(EMAIL, PASSWORD)
        assertEquals("POST /api/auth/sign-in/email", server.request().line())
    }

    @Test
    fun `gives the address after sign-in, at each opening, and when Firebase gives a new one`() {
        signedIn()
        server.answer(204, "")
        opened()
        val first = server.request()
        val key = key(first)
        assertEquals(32, Base64.getDecoder().decode(key).size)
        val example: JsonElement = JsonObject(
            Json.parseToJsonElement(example("phone-request")).jsonObject + mapOf("address" to JsonPrimitive(ADDRESS), "key" to JsonPrimitive(key)),
        )
        assertEquals(example, Json.parseToJsonElement(checkNotNull(first.body).utf8()))

        server.answer(204, "")
        opened()
        assertEquals(key, key(server.request()))

        server.answer(204, "")
        runBlocking { reminders.registered("another-address") }
        val third = server.request()
        assertTrue(checkNotNull(third.body).utf8().contains(""""another-address""""))
        assertEquals(key, key(third))
        assertEquals(ReminderState(on = true, allowed = true, asked = true), reminders.state.value)
    }

    @Test
    fun `after the server ends the session, a new sign-in gives the address with a new key`() {
        signedIn()
        val key = registered()
        server.answer(401)
        assertEquals(ApiResult.SignedOut, runBlocking { parts.api.get<String>("/anything") })
        server.request()
        signInAgain()
        opened()
        assertTrue(server.noMoreRequests()) // the explanation isn't answered yet
        server.answer(204, "")
        reminders.answered(true)
        assertNotEquals(key, key(server.request()))
    }

    @Test
    fun `an address that comes before the session is read isn't lost`() {
        signedIn()
        val restarted = server.newParts()
        server.answer(204, "")
        runBlocking { restarted.reminders.registered(ADDRESS) }
        key(server.request())
    }

    @Test
    fun `the message key is made here once, and its file isn't readable`() {
        signedIn()
        val key = registered()
        assertEquals(key, server.newParts().sessions.run { load(); phone()?.get(PhoneReminders.KEY) })
        assertTrue(server.phoneFile.exists())
        for (file in server.savedFiles) {
            val bytes = file.readBytes().toString(Charsets.ISO_8859_1)
            assertFalse(file.name, bytes.contains(key))
            assertFalse(file.name, bytes.contains(Base64.getDecoder().decode(key).toString(Charsets.ISO_8859_1)))
        }
        server.answer(200, "\"\"")
        runBlocking { parts.api.get<String>("/anything") }
        assertFalse(server.request().headers.toString().contains(key))
        assertEquals("PhoneBody", PhoneBody(ADDRESS, key).toString())
    }

    @Test
    fun `switching off, or Android blocking notifications, takes the phone off the server`() {
        signedIn()
        registered()
        server.answer(204, "")
        reminders.switch(false)
        assertEquals("DELETE /api/v1/phone", server.request().line())
        waitUntil("the key is gone") { kept == mapOf("asked" to "yes", REMINDERS_OFF to "yes") && phone.unregistered == 1 }

        server.answer(204, "")
        reminders.switch(true)
        key(server.request())
        waitUntil("on") { reminders.state.value?.on == true }
        parts.sessions.changePhone { it + (PhoneReminders.SHOWN to "something") }
        phone.allowed = false
        server.answer(204, "")
        opened()
        assertEquals("DELETE /api/v1/phone", server.request().line())
        assertEquals(mapOf("asked" to "yes"), kept)
        assertEquals(ReminderState(on = true, allowed = false, asked = true), reminders.state.value)
        opened()
        assertTrue(server.noMoreRequests()) // once is enough
    }

    @Test
    fun `when the server doesn't hear that it was switched off, the next opening tries again`() {
        signedIn()
        registered()
        server.answer(500)
        reminders.switch(false)
        assertEquals("DELETE /api/v1/phone", server.request().line())
        server.answer(204, "")
        opened()
        assertEquals("DELETE /api/v1/phone", server.request().line())
        assertNull(kept?.get(PhoneReminders.KEY))
    }

    @Test
    fun `switched off while the address is on its way, it is taken back`() {
        signedIn()
        server.answer(204, "", delayMs = 500)
        val giving = Thread { opened() }.apply { start() }
        key(server.request())
        server.answer(204, "")
        reminders.switch(false)
        assertEquals("DELETE /api/v1/phone", server.request().line())
        giving.join()
        waitUntil("the key is gone") { kept?.containsKey(PhoneReminders.KEY) == false }
    }

    @Test
    fun `asked to register again, it does so once for each opening`() {
        signedIn()
        repeat(2) { server.answer(200, example("phone-register-again")) }
        reminders.opened()
        val key = key(server.request())
        assertEquals(key, key(server.request()))
        waitUntil("registered twice") { phone.registered == 2 && phone.unregistered == 1 }
        assertTrue(server.noMoreRequests())

        server.answer(200, example("phone-register-again"))
        server.answer(204, "")
        reminders.opened()
        repeat(2) { assertEquals(key, key(server.request())) }
        waitUntil("registered twice more") { phone.registered == 4 && phone.unregistered == 2 }
    }

    @Test
    fun `signing out in any way unregisters, clears what is shown and erases the key`() {
        reminders.follow()
        val ways = listOf<suspend () -> Unit>(
            { server.answer(200); parts.api.signOut(); server.request() },
            { parts.api.signOutHere() },
            { server.answer(401); parts.api.get<String>("/anything"); server.request() },
        )
        for (way in ways) {
            signedIn()
            registered()
            phone.cancelled.clear()
            val before = phone.unregistered
            runBlocking { way() }
            waitUntil("cleared") { phone.cancelled.contains("all") && phone.unregistered == before + 1 }
            assertFalse(server.phoneFile.exists())
            assertNull(reminders.state.value)
        }
    }

    @Test
    fun `signing out clears what is shown, also while Google is still busy with the sign-out before`() {
        phone.googleForgets = CompletableDeferred()
        reminders.follow()
        waitUntil("cleared each time") {
            server.signedIn()
            runBlocking { parts.api.signOutHere() }
            phone.cancelled.size > 2
        }
        phone.googleForgets.complete(Unit)
    }

    @Test
    fun `signing out tells the server first, and a sign-out that fails gives the phone back`() {
        signedIn()
        val key = registered()
        server.answer(204, "")
        runBlocking { reminders.signingOut() }
        assertEquals("DELETE /api/v1/phone", server.request().line())
        assertNotEquals(key, registered())
    }

    @Test
    fun `a session that can't be read leaves the reminder that says so`() {
        signedIn()
        server.sessionFile.writeText("damaged")
        val restarted = server.newParts()
        restarted.reminders.follow()
        restarted.sessions.load()
        waitUntil("unregistered") { phone.unregistered == 1 }
        assertEquals(emptyList<String>(), phone.cancelled)
    }

    @Test
    fun `switched off stays off after a password change and a new sign-in`() {
        signedIn()
        reminders.switch(false)
        waitUntil("off") { reminders.state.value?.on == false }
        server.answer(401)
        runBlocking { parts.api.get<String>("/anything") }
        server.request()
        signInAgain()
        opened()
        assertEquals(ReminderState(on = false, allowed = true, asked = false), reminders.state.value)
        assertTrue(server.noMoreRequests())
        assertEquals(0, phone.registered)
    }

    @Test
    fun `not now, where Android already allows notifications, switches them off`() {
        signedIn()
        parts.sessions.changePhone { emptyMap() }
        opened()
        assertEquals(0, phone.registered)
        reminders.answered(false)
        waitUntil("answered") { reminders.state.value == ReminderState(on = false, allowed = true, asked = true) }
        assertTrue(server.noMoreRequests())
    }

    @Test
    fun `not now, where Android doesn't allow them yet, leaves the choice to Android's settings`() {
        signedIn()
        parts.sessions.changePhone { emptyMap() }
        phone.allowed = false
        reminders.answered(false)
        waitUntil("answered") { reminders.state.value == ReminderState(on = true, allowed = false, asked = true) }
        phone.allowed = true
        registered()
    }

    @Test
    fun `signed out, nothing is asked of Google or the server`() {
        phone.address = ADDRESS
        opened()
        runBlocking { reminders.registered(ADDRESS) }
        assertEquals(0, phone.registered)
        assertTrue(server.noMoreRequests())
        assertNull(reminders.state.value)
    }

    private companion object {
        const val ADDRESS = "c3VwcG9zZWQtZmlk_01"
    }
}
