package dev.piragenth.coursemanager.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.widget.Toast
import androidx.core.net.toUri
import dev.piragenth.coursemanager.BuildConfig
import dev.piragenth.coursemanager.R

/** Opens a page of the website in the browser, which has its own sign-in. */
fun Context.openWebsite(path: String = "/") {
    try {
        startActivity(Intent(Intent.ACTION_VIEW, (BuildConfig.SERVER + path).toUri()))
    } catch (_: ActivityNotFoundException) {
        Toast.makeText(this, R.string.no_browser, Toast.LENGTH_LONG).show()
    }
}
