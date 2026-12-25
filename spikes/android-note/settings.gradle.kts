pluginManagement {
    repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
    repositories { google(); mavenCentral() }
    versionCatalogs { create("libs") { from(files("../../android/gradle/libs.versions.toml")) } } // the app's own versions
}
rootProject.name = "note-spike"
include(":app")
