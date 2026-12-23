package dev.piragenth.coursemanager.session

/**
 * One sign-in: the cookies the server sent, whatever their names (ADR-0009). [id] tells two sign-ins apart, so a late
 * reply to an old one can't end a new one. It is made up on this phone and never sent.
 */
class Session private constructor(val cookies: Map<String, String>, val id: Any) {
    constructor(cookies: Map<String, String>) : this(cookies, Any())

    fun cookieHeader() = cookies.entries.joinToString("; ") { (name, value) -> "$name=$value" }

    /** The same sign-in, with the cookies the server has renewed since. */
    fun renewed(newer: Map<String, String>) = Session(cookies + newer, id)

    // Never the cookies: this is what a log or a crash report would print.
    override fun toString() = "Session"
}
