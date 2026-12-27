package dev.piragenth.coursemanager.api

import kotlinx.serialization.Serializable

/** `GET /settings` for Recording settings. Read apart from [Settings], so nothing in it can keep Home from loading. */
@Serializable
data class RecordingSettings(val recording: Picture) {
    /** For every Course: frames a second, how much the picture is compressed, and the [name] the recorder joins Zoom with. */
    @Serializable
    data class Picture(val fps: Int, val quality: String, val name: String)
}

/** `PATCH /settings` for one of them: the others aren't sent, so a change made on the website meanwhile stays. */
@Serializable
data class RecordingChange(val recording: Part) {
    @Serializable
    data class Part(val fps: Int? = null, val quality: String? = null, val name: String? = null)
}
