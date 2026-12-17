import groovy.json.JsonSlurper

plugins {
	id("com.android.application")
	id("org.jetbrains.kotlin.android")
}

// Keep the original Android app on package.json. Standalone Coach has a
// separate release line and a monotonically increasing CI build number.
val coachStandalone = project.hasProperty("coachStandalone")
val coachUnsigned = coachStandalone && project.hasProperty("coachUnsigned")
val versionFile = if (coachStandalone) "../src/core/android-study/version.json" else "../package.json"
val appVersion = (JsonSlurper().parse(rootProject.file(versionFile)) as Map<*, *>)["version"] as String
val versionParts = appVersion.split("-")[0].split(".").map { it.toInt() }
val coachBuild = if (coachStandalone) providers.gradleProperty("coachBuild").orElse("0").get().toInt() else 0
require(coachBuild in 0..1000000000)

android {
	namespace = "ai.learnharness.android"
	compileSdk = 35

	defaultConfig {
		applicationId = if (coachStandalone) "ai.learnharness.coach" else "ai.learnharness.android"
		manifestPlaceholders["appLabel"] = if (coachStandalone) "Coach Study" else "@string/app_name"
		minSdk = 26
		targetSdk = 35
		versionName = if (coachBuild == 0) appVersion else "$appVersion+$coachBuild"
		versionCode = versionParts[0] * 1_000_000 + versionParts[1] * 1_000 + versionParts[2] + coachBuild
		// Identifies the shell and Node runtime this APK carries. A release
		// with the same fingerprint can update the app by replacing the
		// server payload alone. scripts/build-android.mjs computes it.
		buildConfigField("String", "SHELL_FINGERPRINT", "\"${(findProperty("lhShellFingerprint") as String?) ?: "unknown"}\"")
		// Empty = no updater. Debug builds are signed with a per-machine key
		// no release can match; -PlhUpdateFeed points one at a test feed.
		buildConfigField("String", "UPDATE_FEED", "\"${(findProperty("lhUpdateFeed") as String?) ?: ""}\"")
	}

	// The release key never lives in the repository: see docs/android.md.
	val releaseKeystore: String? = if (coachUnsigned) null else System.getenv("LH_ANDROID_KEYSTORE")
	signingConfigs {
		if (releaseKeystore != null) {
			create("release") {
				storeFile = file(releaseKeystore)
				storePassword = System.getenv("LH_ANDROID_KEYSTORE_PASSWORD")
				keyAlias = System.getenv("LH_ANDROID_KEY_ALIAS")
				keyPassword = System.getenv("LH_ANDROID_KEY_PASSWORD")
			}
		}
	}

	// arm64 is the device build. x86_64 exists for emulator testing only: the
	// PDF canvas and SVG renderer publish no Android x86_64 binaries.
	flavorDimensions += "abi"
	productFlavors {
		create("arm64") {
			dimension = "abi"
			ndk { abiFilters += "arm64-v8a" }
		}
		create("x86_64") {
			dimension = "abi"
			versionNameSuffix = "-x86_64"
			ndk { abiFilters += "x86_64" }
		}
	}

	buildTypes {
		// A temporary runner key can never replace an installed study notebook.
		debug {
			if (coachStandalone) {
				applicationIdSuffix = ".preview"
				manifestPlaceholders["appLabel"] = "Coach Preview"
			}
		}
		release {
			isMinifyEnabled = false
			signingConfig = signingConfigs.findByName("release")
			if (!coachStandalone && findProperty("lhUpdateFeed") == null) {
				buildConfigField("String", "UPDATE_FEED", "\"https://api.github.com/repos/biosphobia/learnharnessX/releases?per_page=30\"")
			}
		}
	}

	compileOptions {
		sourceCompatibility = JavaVersion.VERSION_17
		targetCompatibility = JavaVersion.VERSION_17
	}
	kotlinOptions {
		jvmTarget = "17"
	}

	packaging {
		jniLibs {
			// Node is an executable, not a JNI library: Android can only run
			// it from the native library directory, so the libraries must be
			// extracted to disk rather than mapped from inside the APK.
			useLegacyPackaging = true
			// Already stripped upstream; stripping again would need the NDK.
			keepDebugSymbols += "**/*.so"
		}
	}
	buildFeatures {
		buildConfig = true
	}
	androidResources {
		// The app streams this archive straight out of the APK on first launch.
		noCompress += "zip"
	}
}

dependencies {
	implementation("androidx.core:core-ktx:1.15.0")
	implementation("androidx.activity:activity-ktx:1.10.1")
	implementation("androidx.webkit:webkit:1.14.0")
	implementation("androidx.browser:browser:1.8.0")
	testImplementation("junit:junit:4.13.2")
	// android.jar's org.json is a stub under local unit tests.
	testImplementation("org.json:json:20250517")
}

// Fail with instructions instead of shipping an app that cannot start.
val checkGeneratedInputs by tasks.registering {
	doLast {
		val missing = listOf("src/main/assets/server.zip", "src/main/assets/server.stamp", "src/main/jniLibs").filter { !file(it).exists() }
		if (missing.isNotEmpty()) {
			throw GradleException("Missing generated inputs: $missing. Run `npm run android:build` from the repository root (see docs/android.md).")
		}
	}
}
tasks.named("preBuild") { dependsOn(checkGeneratedInputs) }

// Only a standalone CI intermediate can be unsigned. GitHub signs it on
// a separate runner and verifies the expected certificate before delivery.
tasks.matching { it.name.startsWith("assemble") && it.name.endsWith("Release") }.configureEach {
	doFirst {
		if (!coachUnsigned && System.getenv("LH_ANDROID_KEYSTORE") == null) {
			throw GradleException("Release builds need the signing key: set LH_ANDROID_KEYSTORE, LH_ANDROID_KEYSTORE_PASSWORD, LH_ANDROID_KEY_ALIAS and LH_ANDROID_KEY_PASSWORD (see docs/android.md).")
		}
	}
}
