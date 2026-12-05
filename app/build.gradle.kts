plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.example.sahteavcisi"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.example.sahteavcisi"
        minSdk = 29
        targetSdk = 35
        versionCode = 2
        versionName = "0.2"
        buildConfigField("String", "API_URL", "\"https://realify-api.veyseltosun-vt.workers.dev\"")
        buildConfigField("String", "APP_TOKEN", "\"${System.getenv("REALIFY_APP_TOKEN") ?: ""}\"")
    }
    buildFeatures { buildConfig = true }
    buildTypes {
        release { isMinifyEnabled = false }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
    // Cihaz üzerinde OCR (Latin alfabesi, model APK içinde)
    implementation("com.google.mlkit:text-recognition:16.0.1")
}
