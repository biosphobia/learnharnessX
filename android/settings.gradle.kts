pluginManagement {
	repositories {
		google()
		// Coach runners can share a rate-limited Maven Central IP. Check
		// Google's read-only mirror first and keep Central as a fallback.
		if (System.getenv("COACH_CI") == "true") {
			maven { url = uri("https://maven-central.storage-download.googleapis.com/maven2/") }
		}
		mavenCentral()
		gradlePluginPortal()
	}
}
dependencyResolutionManagement {
	repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
	repositories {
		google()
		// Coach runners can share a rate-limited Maven Central IP. Check
		// Google's read-only mirror first and keep Central as a fallback.
		if (System.getenv("COACH_CI") == "true") {
			maven { url = uri("https://maven-central.storage-download.googleapis.com/maven2/") }
		}
		mavenCentral()
	}
}
rootProject.name = "LearnHarness"
include(":app")
