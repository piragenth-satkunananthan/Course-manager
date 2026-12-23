// Kotlin comes with the Android Gradle plugin; the two compiler plugins below raise it to the catalog's version.
plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.kotlin.serialization) apply false
}
