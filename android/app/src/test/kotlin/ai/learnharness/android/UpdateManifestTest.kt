package ai.learnharness.android

import java.security.KeyPairGenerator
import java.security.Signature
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateManifestTest {
	private val shell = "a".repeat(64)
	private val payloadHash = "b".repeat(64)

	private fun manifest(versionCode: Long = 8001, shellValue: String = shell, packageName: String = "ai.learnharness.android") = """
		{"schema":1,"package":"$packageName","version":"0.8.1","versionCode":$versionCode,"shell":"$shellValue",
		 "payload":{"name":"server-0.8.1.zip","sha256":"$payloadHash","size":1000},
		 "apk":{"name":"learnharness-android-0.8.1.apk","sha256":"${"c".repeat(64)}","size":2000}}
	""".trimIndent()

	@Test
	fun parsesAWellFormedManifest() {
		val parsed = UpdateManifest.parse(manifest())
		assertEquals("0.8.1", parsed.version)
		assertEquals(8001L, parsed.versionCode)
		assertEquals("server-0.8.1.zip", parsed.payload.name)
		assertEquals(2000L, parsed.apk.size)
	}

	@Test
	fun refusesMalformedManifests() {
		val bad = listOf(
			"not json",
			manifest().replace("\"schema\":1", "\"schema\":2"),
			manifest().replace("0.8.1\",\"versionCode", "0.8\",\"versionCode"),
			manifest(versionCode = 0),
			manifest(shellValue = "short"),
			manifest().replace("server-0.8.1.zip", "../server.zip"),
			manifest().replace(payloadHash, "B".repeat(64)),
			manifest().replace("\"size\":1000", "\"size\":0"),
			manifest().replace(Regex(",\\s*\"apk\":\\{[^}]*\\}"), ""),
		)
		for (text in bad) assertThrows(text, IllegalArgumentException::class.java) { UpdateManifest.parse(text) }
	}

	@Test
	fun choosesTheActionFromVersionShellAndRejections() {
		val parsed = UpdateManifest.parse(manifest())
		val app = "ai.learnharness.android"
		assertEquals(UpdateManifest.Action.CONTENT, parsed.actionFor(app, 8000, shell, emptySet()))
		assertEquals(UpdateManifest.Action.APK, parsed.actionFor(app, 8000, "d".repeat(64), emptySet()))
		// Not newer: never a downgrade or a replay of the same release.
		assertEquals(UpdateManifest.Action.NONE, parsed.actionFor(app, 8001, shell, emptySet()))
		assertEquals(UpdateManifest.Action.NONE, parsed.actionFor(app, 9000, "d".repeat(64), emptySet()))
		// A payload that failed to start is not fetched again.
		assertEquals(UpdateManifest.Action.NONE, parsed.actionFor(app, 8000, shell, setOf(payloadHash)))
		// Another app's manifest, even correctly signed, is ignored.
		assertEquals(UpdateManifest.Action.NONE, parsed.actionFor("other.app", 8000, shell, emptySet()))
	}

	@Test
	fun acceptsOnlySignaturesMadeWithAnAppKey() {
		for ((algorithm, signer, size) in listOf(Triple("RSA", "SHA256withRSA", 2048), Triple("EC", "SHA256withECDSA", 256))) {
			val generator = KeyPairGenerator.getInstance(algorithm).apply { initialize(size) }
			val appKey = generator.generateKeyPair()
			val otherKey = generator.generateKeyPair()
			val bytes = manifest().toByteArray()
			val signature = Signature.getInstance(signer).run {
				initSign(appKey.private)
				update(bytes)
				sign()
			}
			assertTrue(UpdateManifest.signedBy(bytes, signature, listOf(otherKey.public, appKey.public)))
			assertFalse(UpdateManifest.signedBy(bytes, signature, listOf(otherKey.public)))
			assertFalse(UpdateManifest.signedBy(manifest(versionCode = 9999).toByteArray(), signature, listOf(appKey.public)))
			assertFalse(UpdateManifest.signedBy(bytes, ByteArray(16), listOf(appKey.public)))
			assertFalse(UpdateManifest.signedBy(bytes, signature, emptyList()))
		}
	}

	private fun release(tag: String, draft: Boolean = false, prerelease: Boolean = false, assets: List<String> = listOf("android-update.json", "android-update.json.sig")) =
		"""{"tag_name":"$tag","draft":$draft,"prerelease":$prerelease,"assets":[${assets.joinToString(",") { """{"name":"$it","browser_download_url":"https://example.test/$tag/$it"}""" }}]}"""

	@Test
	fun picksTheNewestPublishedAndroidRelease() {
		val feed = "[" + listOf(
			release("v9.0.0"),
			release("android-v0.8.2"),
			release("android-v0.10.0"),
			release("android-v0.9.9"),
			release("android-v1.0.0", draft = true),
			release("android-v2.0.0", prerelease = true),
			release("android-v3.0.0", assets = listOf("android-update.json")),
			release("android-v4.0.0-beta"),
		).joinToString(",") + "]"
		val newest = UpdateRelease.newest(feed)!!
		assertEquals(listOf(0, 10, 0), newest.version)
		assertEquals("https://example.test/android-v0.10.0/android-update.json", newest.assets["android-update.json"])
	}

	@Test
	fun anEmptyOrForeignFeedHasNoRelease() {
		assertNull(UpdateRelease.newest("[]"))
		assertNull(UpdateRelease.newest("[" + release("v1.2.3") + "]"))
		assertThrows(IllegalArgumentException::class.java) { UpdateRelease.newest("{}") }
	}
}
