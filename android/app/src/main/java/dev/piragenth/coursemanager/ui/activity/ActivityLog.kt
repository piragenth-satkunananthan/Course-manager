package dev.piragenth.coursemanager.ui.activity

import androidx.annotation.StringRes
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.piragenth.coursemanager.R
import dev.piragenth.coursemanager.api.ActivityItem
import dev.piragenth.coursemanager.api.ActivityPage
import dev.piragenth.coursemanager.api.ApiClient
import dev.piragenth.coursemanager.api.ApiResult
import dev.piragenth.coursemanager.api.AutoChange
import dev.piragenth.coursemanager.api.ChatChange
import dev.piragenth.coursemanager.api.ClassFile
import java.net.URLEncoder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** [value] is the server's word. */
enum class ActivityFilter(val value: String, @StringRes val label: Int, @StringRes val empty: Int) {
    All("all", R.string.all, R.string.activity_empty),
    Changes("changes", R.string.changes, R.string.activity_empty_changes),
    Attention("attention", R.string.needs_attention, R.string.activity_empty_attention),
}

/**
 * The Activity Log, as many pages of it as were asked for. In memory only: it has message text and names, which are never
 * written to the phone (A9). It loads by itself, so a failure here leaves Home and the rest as they are.
 */
class ActivityLog(private val api: ApiClient, private val scope: CoroutineScope) {
    var filter by mutableStateOf(ActivityFilter.All)
        private set

    /** Null until it has loaded. */
    var items by mutableStateOf<List<ActivityItem>?>(null)
        private set

    /** Why the last load failed; null once one works. */
    var problem by mutableStateOf<ApiResult<Nothing>?>(null)
        private set
    var olderProblem by mutableStateOf<ApiResult<Nothing>?>(null)
        private set
    var loadingOlder by mutableStateOf(false)
        private set
    private var cursor by mutableStateOf<String?>(null)
    val hasOlder get() = cursor != null

    private var opened = false
    private var job: Job? = null

    /** How many pages are showing, with an older one on its way: a refresh brings as many. */
    private var pages = 1

    /** The Student went to Activity: the first time, it loads. */
    fun open() {
        if (opened) return
        opened = true
        load()
    }

    /** Something may have changed. */
    fun again() {
        if (opened) load()
    }

    fun choose(chosen: ActivityFilter) {
        if (chosen == filter) return
        filter = chosen
        problem = null
        items = null
        cursor = null
        pages = 1
        load()
    }

    /** Asks again for as much as is showing, and shows it all at once. What was asked for before is dropped: it may be old. */
    fun load() {
        val wanted = pages
        job?.cancel()
        loadingOlder = false
        olderProblem = null
        job = scope.launch {
            val all = mutableListOf<ActivityItem>()
            var after: String? = null
            var read = 0
            do {
                when (val reply = page(after)) {
                    is ApiResult.Ok -> {
                        all += reply.value.items
                        after = reply.value.nextCursor
                        read++
                    }
                    is ApiResult.Refused -> {
                        problem = reply
                        return@launch
                    }
                    ApiResult.NoConnection -> {
                        problem = ApiResult.NoConnection
                        return@launch
                    }
                    ApiResult.SignedOut -> return@launch // Sign in is showing
                }
            } while (after != null && read < wanted)
            items = all.distinctBy { it.key }
            cursor = after
            pages = read
            problem = null
        }
    }

    fun older() {
        val after = cursor
        if (after == null || job?.isActive == true) return
        loadingOlder = true
        olderProblem = null
        pages++
        job = scope.launch {
            val reply = page(after)
            when (reply) {
                is ApiResult.Ok -> {
                    // A message flagged again meanwhile can be on both pages.
                    items = (items.orEmpty() + reply.value.items).distinctBy { it.key }
                    cursor = reply.value.nextCursor
                }
                is ApiResult.Refused -> olderProblem = reply
                ApiResult.NoConnection -> olderProblem = ApiResult.NoConnection
                ApiResult.SignedOut -> Unit
            }
            if (reply !is ApiResult.Ok) pages--
            loadingOlder = false
        }
    }

    /** The cursor is the server's, sent back as it came: a time and an id, so new entries don't move the pages. */
    private suspend fun page(cursor: String?): ApiResult<ActivityPage> {
        val name = filter.value
        if (cursor == null) return api.get<ActivityPage>("/activity?filter=$name")
        val after = URLEncoder.encode(cursor, Charsets.UTF_8)
        return api.get<ActivityPage>("/activity?filter=$name&cursor=$after")
    }

    /** With [change] as it is now, wherever it is listed. */
    fun replace(change: AutoChange) {
        items = items?.map {
            when {
                it is AutoChange && it.id == change.id -> change
                it is ClassFile -> it.with(change)
                else -> it
            }
        }
    }

    fun replace(change: ChatChange) {
        items = items?.map { if (it is ChatChange && it.id == change.id) change else it }
    }

    /** Without the Possibly Missed message that was dealt with. */
    fun remove(messageId: String) {
        items = items?.filterNot { it.key == messageId }
    }
}
