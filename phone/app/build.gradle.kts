plugins {
    id("com.android.application")
}

android {
    namespace = "io.github.seguierjonathan.astropointer.phone"
    compileSdk = 36

    defaultConfig {
        applicationId = "io.github.seguierjonathan.astropointer.phone"
        minSdk = 26
        targetSdk = 36
        versionCode = 2
        versionName = "0.3.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
}
