package dev.piragenth.coursemanager.files

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.withResumed
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.ui.Notice
import dev.piragenth.coursemanager.ui.Small
import dev.piragenth.coursemanager.ui.theme.Colour
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** The file that was tapped last. */
class Opening(val file: StoredFile) {
    /** How much of it is here, when that is known. */
    var percent by mutableStateOf<Int?>(null)
    var result by mutableStateOf<Fetched?>(null)
}

/** Opens one file at a time, for the screen whose view model has it. */
class FileOpener(private val files: StoredFiles, private val scope: CoroutineScope) {
    var current by mutableStateOf<Opening?>(null)
        private set
    private var job: Job? = null

    /** A second tap on a file that is on its way does nothing; a tap on another one stops the first. */
    fun open(file: StoredFile) {
        val now = current
        if (now?.file == file && (now.result == null || now.result is Fetched.Ready)) return
        start(file)
    }

    /** From the start. */
    fun again() {
        current?.let { start(it.file) }
    }

    private fun start(file: StoredFile) {
        job?.cancel()
        val opening = Opening(file)
        current = opening
        job = scope.launch {
            val result = files.fetch(file) { opening.percent = it }
            if (result == null) stop() else opening.result = result
        }
    }

    fun stop() {
        current = null
        job?.cancel()
    }
}

/** Starts the viewer once the file is here. One on each screen that has files; leaving the screen stops the fetching. */
@Composable
fun OpenWhenReady(opener: FileOpener) {
    val context = LocalContext.current
    val activity = LocalActivity.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(opener) {
        onDispose { if (activity?.isChangingConfigurations != true) opener.stop() } // turning the phone isn't leaving
    }
    val opening = opener.current
    val ready = opening?.result as? Fetched.Ready
    LaunchedEffect(ready) {
        if (opening == null || ready == null) return@LaunchedEffect
        // Android drops a viewer that an app behind another one starts, and says nothing.
        lifecycle.withResumed {
            when {
                !ready.file.isFile -> opener.again() // Android emptied the cache meanwhile
                context.view(ready.file, opening.file.name) -> opener.stop()
                else -> opening.result = Fetched.NoViewer
            }
        }
    }
}

/** False when no app takes it. The viewer may read this one file, and nothing else. */
private fun Context.view(file: File, name: String): Boolean {
    val address = FileProvider.getUriForFile(this, "$packageName.files", file, name) // the name the viewer shows
    val intent = Intent(Intent.ACTION_VIEW)
        .setDataAndType(address, contentResolver.getType(address))
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    return try {
        startActivity(intent)
        true
    } catch (_: ActivityNotFoundException) {
        false
    }
}

/** Under the file that was tapped: how far it is, or why it didn't open. */
@Composable
fun OpeningLine(opener: FileOpener, file: StoredFile) {
    val opening = opener.current?.takeIf { it.file == file } ?: return
    val problem = when (opening.result) {
        null, is Fetched.Ready -> null
        Fetched.Gone -> R.string.file_gone
        Fetched.NoConnection -> R.string.file_no_connection
        Fetched.NoSpace -> R.string.file_no_space
        Fetched.NoViewer -> R.string.file_no_viewer
        Fetched.Failed -> R.string.file_failed
    }
    if (problem != null) {
        Notice(stringResource(problem, file.name), Colour.Destructive, Colour.DestructiveSubtle, Modifier.padding(top = 8.dp))
        return
    }
    val percent = opening.percent
    val said = stringResource(R.string.opening)
    // Without the number for TalkBack, which would read out every one.
    val spoken = Modifier.clearAndSetSemantics {
        contentDescription = said
        liveRegion = LiveRegionMode.Polite
    }
    Column(spoken.fillMaxWidth().padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Small(if (percent == null) said else stringResource(R.string.opening_percent, percent))
        if (percent == null) LinearProgressIndicator(Modifier.fillMaxWidth()) else LinearProgressIndicator({ percent / 100f }, Modifier.fillMaxWidth())
    }
}
