plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

android {
    namespace = "dev.piragenth.coursemanager"
    compileSdk = 37
    buildToolsVersion = "37.0.0"

    defaultConfig {
        applicationId = "dev.piragenth.coursemanager"
        minSdk = 33 // the phone is a Samsung Galaxy A05, which started on Android 13
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"
        // The only place the server's address is written. The session is sent to this address and no other.
        buildConfigField("String", "SERVER", "\"https://course-manager.piragenth.dev\"")
    }

    buildTypes {
        debug {
            // The final name must not be used on a phone before it is registered with Google (#194).
            applicationIdSuffix = ".test"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }

    buildFeatures {
        buildConfig = true
        compose = true
    }

    lint {
        warningsAsErrors = true
        checkDependencies = true
        // A new release somewhere must not turn an unchanged build red; versions are raised on purpose.
        disable += setOf("GradleDependency", "NewerVersionAvailable", "AndroidGradlePluginVersion")
    }

    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            all {
                it.maxHeapSize = "1536m"
                it.maxParallelForks = 2
                it.systemProperty("robolectric.logging.enabled", "false")
            }
        }
    }
}

kotlin {
    compilerOptions {
        allWarningsAsErrors = true
    }
}

dependencies {
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.material3)
    implementation(libs.activity.compose)
    implementation(libs.navigation.compose)
    implementation(libs.lifecycle.viewmodel.compose)
    implementation(libs.lifecycle.runtime.compose)
    implementation(libs.okhttp)
    implementation(libs.serialization.json)

    testImplementation(platform(libs.compose.bom))
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.coroutines.test)
    testImplementation(libs.compose.ui.test.junit4)
    testImplementation(libs.espresso.core)
    testImplementation(libs.mockwebserver)
    testImplementation(libs.okhttp.tls)
    debugImplementation(libs.compose.ui.test.manifest)
}
