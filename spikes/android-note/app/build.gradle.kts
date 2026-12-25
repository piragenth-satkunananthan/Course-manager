plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

android {
    namespace = "spike.note"
    compileSdk = 37
    buildToolsVersion = "37.0.0"
    defaultConfig { minSdk = 33 }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }
    buildFeatures { compose = true }
    testOptions.unitTests {
        isIncludeAndroidResources = true
        all {
            it.maxHeapSize = "1536m"
            it.testLogging { events("failed"); showStandardStreams = true; exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
            it.systemProperty("made", layout.buildDirectory.file("made.json").get().asFile.path) // the Notes the tests made, for website/run.mjs
        }
    }
}

val compose = "androidx.compose:compose-bom:${providers.gradleProperty("composeBom").orNull ?: libs.versions.composeBom.get()}" // -PcomposeBom=… tries another one

dependencies {
    implementation(platform(compose))
    implementation(libs.compose.material3)
    implementation(libs.activity.compose)
    implementation(libs.serialization.json)
    testImplementation(platform(compose))
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.compose.ui.test.junit4)
    testImplementation(libs.espresso.core)
    debugImplementation(libs.compose.ui.test.manifest)
}
