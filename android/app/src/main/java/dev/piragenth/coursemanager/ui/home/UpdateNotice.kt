package dev.piragenth.coursemanager.ui.home

import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.ui.Notice
import dev.piragenth.coursemanager.ui.NoticeAction
import dev.piragenth.coursemanager.ui.openPage
import dev.piragenth.coursemanager.ui.theme.Colour
import dev.piragenth.coursemanager.updates.Updates

/** Says when there is a newer version. The browser downloads it, and Android asks before it installs it. */
@Composable
internal fun UpdateNotice(updates: Updates) {
    val context = LocalContext.current
    val version = updates.newer.collectAsStateWithLifecycle().value ?: return
    Notice(
        stringResource(R.string.update_available, version),
        Colour.Primary,
        Colour.PrimarySubtle,
        icon = R.drawable.ic_external_link,
        urgent = false,
        action = NoticeAction(stringResource(R.string.update_download)) { context.openPage(Updates.download(version)) },
    )
}
