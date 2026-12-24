import com.android.build.api.dsl.VariantDimension
import groovy.json.JsonSlurper

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

/** What Firebase needs to know, from its settings file. Its client has the app's name, so a build without one fails here. */
fun VariantDimension.firebase(packageName: String) {
    val settings = JsonSlurper().parse(file("google-services.json")) as Map<*, *>
    fun Any?.at(vararg path: Any): Any? = path.fold(this) { found, key -> if (key is Int) (found as List<*>)[key] else (found as Map<*, *>)[key] }
    val client = (settings["client"] as List<*>).find { it.at("client_info", "android_client_info", "package_name") == packageName }
        ?: error("google-services.json has no client for $packageName")
    fun field(name: String, value: Any?) = buildConfigField("String", name, "\"${checkNotNull(value) { name }}\"")
    field("FIREBASE_APP_ID", client.at("client_info", "mobilesdk_app_id"))
    field("FIREBASE_API_KEY", client.at("api_key", 0, "current_key"))
    field("FIREBASE_PROJECT_ID", settings.at("project_info", "project_id"))
    field("FIREBASE_SENDER_ID", settings.at("project_info", "project_number"))
}

android {
    namespace = "dev.piragenth.coursemanager"
    compileSdk = 37
    buildToolsVersion = "37.0.0"

    defaultConfig {
        applicationId = "dev.piragenth.coursemanager"
        minSdk = 33 // the oldest Android we support; the phone is a Galaxy A06 on Android 16
        targetSdk = 37
        versionCode = 1
        versionName = "$versionCode"
        // The only place the server's address is written. The session is sent to this address and no other.
        buildConfigField("String", "SERVER", "\"https://course-manager.piragenth.dev\"")
    }

    buildTypes {
        debug {
            // The final name must not be used on a phone before it is registered with Google (#194).
            applicationIdSuffix = ".test"
            firebase("dev.piragenth.coursemanager.test")
        }
        release {
            isMinifyEnabled = false // as in the test build, so what was tested is what is installed
            firebase("dev.piragenth.coursemanager")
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
                // The tests read these, so a change in one of them runs the tests again.
                it.inputs.files(fileTree("../../tests") { include("*.json", "api-examples/*", "app-requests/*") }, "../../.github/workflows/android-release.yml")
                    .withPathSensitivity(PathSensitivity.RELATIVE)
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
    implementation(libs.firebase.messaging)
    implementation(libs.play.services.tasks)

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
