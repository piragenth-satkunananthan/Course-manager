package dev.piragenth.coursemanager.ui.home

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.piragenth.coursemanager.R

/** A stand-in until Home shows the dashboard (the second half of #191). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(onAppSettings: () -> Unit) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.home), Modifier.semantics { heading() }) },
                actions = {
                    IconButton(onClick = onAppSettings) {
                        Icon(painterResource(R.drawable.ic_settings), stringResource(R.string.app_settings))
                    }
                },
            )
        },
    ) { bars ->
        Column(Modifier.padding(bars).verticalScroll(rememberScrollState()).padding(16.dp)) {
            Text(stringResource(R.string.home_placeholder))
        }
    }
}
