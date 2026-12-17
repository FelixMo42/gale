// Kotlin comes built into the Android Gradle plugin (AGP 9); the Compose plugin
// declared here also picks the Kotlin version (Glance widgets are Compose).
plugins {
    id("com.android.application") version "9.5.3" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.5.0" apply false
}
