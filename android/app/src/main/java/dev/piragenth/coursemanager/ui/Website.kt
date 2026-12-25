package dev.piragenth.coursemanager.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.core.net.toUri
import dev.piragenth.coursemanager.BuildConfig
import dev.piragenth.coursemanager.R

private fun address(path: String) = (BuildConfig.SERVER + path).toUri()

fun websitePage(path: String) = Intent(Intent.ACTION_VIEW, address(path))

/** Opens a page of the website in the browser, which has its own sign-in. */
fun Context.openWebsite(path: String = "/") = openPage(address(path))

fun Context.openPage(page: Uri) {
    try {
        startActivity(Intent(Intent.ACTION_VIEW, page))
    } catch (_: ActivityNotFoundException) {
        Toast.makeText(this, R.string.no_browser, Toast.LENGTH_LONG).show()
    }
}

/** Opens a link the Student put in a Note: a web page, or an address to write to. */
fun Context.openNoteLink(link: String) {
    val address = link.toUri().normalizeScheme() // "HTTPS://" is a link too, and Android only knows it in small letters
    val action = when (address.scheme) {
        "https", "http" -> Intent.ACTION_VIEW
        "mailto" -> Intent.ACTION_SENDTO
        else -> null
    }
    val opened = action != null && try {
        startActivity(Intent(action, address))
        true
    } catch (_: ActivityNotFoundException) {
        false
    }
    if (!opened) Toast.makeText(this, R.string.no_app_for_link, Toast.LENGTH_LONG).show()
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
