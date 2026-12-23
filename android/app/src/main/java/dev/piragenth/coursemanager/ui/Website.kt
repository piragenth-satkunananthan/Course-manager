package dev.piragenth.coursemanager.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.widget.Toast
import androidx.core.net.toUri
import dev.piragenth.coursemanager.BuildConfig
import dev.piragenth.coursemanager.R

fun websitePage(path: String) = Intent(Intent.ACTION_VIEW, (BuildConfig.SERVER + path).toUri())

/** Opens a page of the website in the browser, which has its own sign-in. */
fun Context.openWebsite(path: String = "/") {
    try {
        startActivity(websitePage(path))
    } catch (_: ActivityNotFoundException) {
        Toast.makeText(this, R.string.no_browser, Toast.LENGTH_LONG).show()
    }
}

/** Opens a Zoom link or a Recording: Android picks the app that takes such links, or the browser. */
fun Context.openLink(link: String) {
    val opened = link.startsWith("https://") && try {
        startActivity(Intent(Intent.ACTION_VIEW, link.toUri()))
        true
    } catch (_: ActivityNotFoundException) {
        false
    }
    if (!opened) Toast.makeText(this, R.string.no_app_for_link, Toast.LENGTH_LONG).show()
}
