package dev.piragenth.coursemanager.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.rememberViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import dev.piragenth.coursemanager.AppParts
import dev.piragenth.coursemanager.session.SessionState
import dev.piragenth.coursemanager.ui.home.HomeScreen
import dev.piragenth.coursemanager.ui.home.HomeViewModel
import dev.piragenth.coursemanager.ui.settings.AppSettingsScreen
import dev.piragenth.coursemanager.ui.settings.AppSettingsViewModel
import dev.piragenth.coursemanager.ui.signin.SignInScreen
import dev.piragenth.coursemanager.ui.signin.SignInViewModel
import kotlinx.serialization.Serializable

@Serializable
data object Home

@Serializable
data object AppSettings

/** Sign in, or the app: whichever the session says. A session that ends anywhere brings Sign in back by itself. */
@Composable
fun App(parts: AppParts) {
    val state by parts.sessions.state.collectAsStateWithLifecycle()
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        when (val now = state) {
            SessionState.Loading -> Box(Modifier)
            is SessionState.SignedOut -> OwnViewModels {
                SignInScreen(viewModel { SignInViewModel(parts.api) }, ended = now.ended)
            }
            is SessionState.SignedIn -> OwnViewModels { SignedInApp(parts) }
        }
    }
}

/** The screens behind the sign-in. A new screen gets a route above and a `composable` here. */
@Composable
private fun SignedInApp(parts: AppParts) {
    val nav = rememberNavController()
    NavHost(nav, startDestination = Home) {
        composable<Home> {
            HomeScreen(viewModel { HomeViewModel(parts.api, parts.clock) }, onAppSettings = { nav.navigate(AppSettings) { launchSingleTop = true } })
        }
        composable<AppSettings> {
            AppSettingsScreen(viewModel { AppSettingsViewModel(parts.api) }, onBack = { nav.popBackStack(Home, inclusive = false) })
        }
    }
}

/**
 * View models inside [content] go when it leaves the screen. In the activity's own store, the typed password would
 * outlive Sign in, and what one sign-in loaded would outlive Sign out.
 */
@Composable
private fun OwnViewModels(content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalViewModelStoreOwner provides rememberViewModelStoreOwner(), content = content)
}
