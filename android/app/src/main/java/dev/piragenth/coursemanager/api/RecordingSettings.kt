package dev.piragenth.coursemanager.api

import kotlinx.serialization.Serializable

/** `GET /settings` for Recording settings. Read apart from [Settings], so nothing in it can keep Home from loading. */
@Serializable
data class RecordingSettings(val recording: Picture) {
    /** For every Course: frames a second, and how much the picture is compressed. */
    @Serializable
    data class Picture(val fps: Int, val quality: String)
}

/** `PATCH /settings` for one of them: the other isn't sent, so a change made on the website meanwhile stays. */
@Serializable
data class RecordingChange(val recording: Part) {
    @Serializable
    data class Part(val fps: Int? = null, val quality: String? = null)
}
