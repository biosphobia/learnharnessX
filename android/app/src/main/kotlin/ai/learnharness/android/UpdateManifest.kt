package ai.learnharness.android

import java.security.PublicKey
import java.security.Signature
import org.json.JSONArray
import org.json.JSONObject

/**
 * The signed description of one Android release (android-update.json) and
 * the rules for trusting it. Pure: no Android classes, so it is unit-tested
 * on the build machine.
 *
 * Trust comes from the signature alone. It is made with the key that signs
 * the APK, and the app checks it against the certificate it is itself
 * installed with, so only the holder of that key can publish an update.
 */
data class UpdateManifest(
	val packageName: String,
	val version: String,
	val versionCode: Long,
	/** BuildConfig.SHELL_FINGERPRINT of the APK in this release. */
	val shell: String,
	val payload: Asset,
	val apk: Asset,
) {
	data class Asset(val name: String, val sha256: String, val size: Long)

	enum class Action { NONE, CONTENT, APK }

	/** What an installed app should do with this release.
	 * `currentVersionCode` is the version of the content now running. */
	fun actionFor(appPackage: String, currentVersionCode: Long, appShell: String, rejectedPayloads: Set<String>): Action = when {
		packageName != appPackage -> Action.NONE
		versionCode <= currentVersionCode -> Action.NONE
		shell != appShell -> Action.APK
		payload.sha256 in rejectedPayloads -> Action.NONE
		else -> Action.CONTENT
	}

	companion object {
		const val MANIFEST_NAME = "android-update.json"
		const val SIGNATURE_NAME = "android-update.json.sig"
		const val MAX_MANIFEST_BYTES = 64 * 1024
		private const val SCHEMA = 1
		private val SHA256 = Regex("^[0-9a-f]{64}$")
		private val ASSET_NAME = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
		private val VERSION = Regex("^\\d+\\.\\d+\\.\\d+$")

		/** Throws IllegalArgumentException on anything not exactly expected. */
		fun parse(text: String): UpdateManifest {
			val json = try {
				JSONObject(text)
			} catch (error: Exception) {
				throw IllegalArgumentException("The update manifest is not valid JSON.")
			}
			require(json.optInt("schema") == SCHEMA) { "Unsupported update manifest schema." }
			val version = json.optString("version")
			require(VERSION.matches(version)) { "The update manifest has no valid version." }
			val versionCode = json.optLong("versionCode", -1)
			require(versionCode > 0) { "The update manifest has no valid version code." }
			val shell = json.optString("shell")
			require(SHA256.matches(shell)) { "The update manifest has no valid shell fingerprint." }
			return UpdateManifest(
				packageName = json.optString("package"),
				version = version,
				versionCode = versionCode,
				shell = shell,
				payload = asset(json.optJSONObject("payload"), "payload"),
				apk = asset(json.optJSONObject("apk"), "apk"),
			)
		}

		private fun asset(json: JSONObject?, label: String): Asset {
			requireNotNull(json) { "The update manifest has no $label entry." }
			val name = json.optString("name")
			val sha256 = json.optString("sha256")
			val size = json.optLong("size", -1)
			require(ASSET_NAME.matches(name)) { "The update manifest's $label name is invalid." }
			require(SHA256.matches(sha256)) { "The update manifest's $label hash is invalid." }
			require(size in 1..MAX_ASSET_BYTES) { "The update manifest's $label size is invalid." }
			return Asset(name, sha256, size)
		}

		private const val MAX_ASSET_BYTES = 1024L * 1024 * 1024

		/** True when `signature` over `manifest` verifies under any of the
		 * app's own signing keys. */
		fun signedBy(manifest: ByteArray, signature: ByteArray, keys: List<PublicKey>): Boolean = keys.any { key ->
			val algorithm = when (key.algorithm) {
				"RSA" -> "SHA256withRSA"
				"EC" -> "SHA256withECDSA"
				else -> return@any false
			}
			try {
				Signature.getInstance(algorithm).run {
					initVerify(key)
					update(manifest)
					verify(signature)
				}
			} catch (_: Exception) {
				false
			}
		}
	}
}

/** One published release in the feed (the GitHub "list releases" shape). */
data class UpdateRelease(val version: List<Int>, val assets: Map<String, String>) {
	companion object {
		private val TAG = Regex("^android-v(\\d+)\\.(\\d+)\\.(\\d+)$")

		/** The newest published Android release that carries a manifest and
		 * its signature, or null. Drafts, prereleases and other tags (the
		 * desktop's v*) are ignored. */
		fun newest(feed: String): UpdateRelease? {
			val releases = try {
				JSONArray(feed)
			} catch (error: Exception) {
				throw IllegalArgumentException("The update feed is not valid JSON.")
			}
			var best: UpdateRelease? = null
			for (index in 0 until releases.length()) {
				val release = releases.optJSONObject(index) ?: continue
				if (release.optBoolean("draft") || release.optBoolean("prerelease")) continue
				val match = TAG.matchEntire(release.optString("tag_name")) ?: continue
				val version = match.groupValues.drop(1).map { it.toIntOrNull() ?: return@newest null }
				val assets = mutableMapOf<String, String>()
				val list = release.optJSONArray("assets") ?: continue
				for (assetIndex in 0 until list.length()) {
					val asset = list.optJSONObject(assetIndex) ?: continue
					assets[asset.optString("name")] = asset.optString("browser_download_url")
				}
				if (UpdateManifest.MANIFEST_NAME !in assets || UpdateManifest.SIGNATURE_NAME !in assets) continue
				val candidate = UpdateRelease(version, assets)
				if (best == null || compare(candidate.version, best.version) > 0) best = candidate
			}
			return best
		}

		fun compare(a: List<Int>, b: List<Int>): Int {
			for (index in 0 until 3) {
				val difference = a[index].compareTo(b[index])
				if (difference != 0) return difference
			}
			return 0
		}
	}
}
