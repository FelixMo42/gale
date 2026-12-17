plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "com.felixmo42.gale"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.felixmo42.gale"
        minSdk = 31
        targetSdk = 36
        // CI numbers each build so a new APK installs over the last one.
        versionCode = System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 1
        versionName = "0.1.${versionCode}"
    }

    signingConfigs {
        // A fixed debug key, checked in, so every build (yours or CI's) can update the
        // installed app. It's not a secret: it only signs this personal, sideloaded app.
        getByName("debug") {
            storeFile = file("debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
    }

    buildTypes {
        debug { signingConfig = signingConfigs.getByName("debug") }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures { compose = true }
}

dependencies {
    implementation("androidx.glance:glance-appwidget:1.2.0")
}
