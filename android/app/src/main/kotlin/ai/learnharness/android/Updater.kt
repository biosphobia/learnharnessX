package ai.learnharness.android

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.Build
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.security.PublicKey
import java.security.cert.CertificateFactory
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONArray
import org.json.JSONObject

/**
 * The Android counterpart of the desktop shell's auto-updater.
 *
 * A release (see UpdateManifest) is applied in one of two ways:
 * - CONTENT: the release's shell fingerprint equals this APK's, so only the
 *   server payload differs. It is downloaded and unpacked next to the running
 *   one and takes over at the next server start. Nothing asks the learner.
 * - APK: the shell or Node runtime changed. The APK is downloaded and handed
 *   to the system installer, which always asks for confirmation.
 *
 * Nothing is trusted until the manifest's signature verifies against this
 * app's own signing certificate and each download matches the manifest's
 * hash and size.
 */
object Updater {
	private const val CHECK_INTERVAL_HOURS = 24L
	private const val USER_AGENT = "LearnHarness-Android"

	/** The same observational snapshot the desktop shell reports. */
	data class Snapshot(val status: String, val version: String?, val revision: Int) {
		fun toJson(): JSONObject = JSONObject().put("status", status).put("version", version ?: JSONObject.NULL).put("revision", revision)
	}

	fun interface Listener {
		fun onUpdate(snapshot: Snapshot)
	}

	/** Which server payload to run, named by its archive's SHA-256. */
	data class Content(val stamp: String)

	val enabled: Boolean get() = BuildConfig.UPDATE_FEED.isNotEmpty()

	@Volatile
	var snapshot = Snapshot(if (enabled) "idle" else "disabled", null, 0)
		private set

	/** Set while the activity is in front: an APK prompt needs a window. */
	@Volatile
	var foreground = false

	private val listeners = CopyOnWriteArraySet<Listener>()
	private val checking = AtomicBoolean(false)
	private var scheduler: ScheduledExecutorService? = null
	private var promptedThisProcess = false

	fun addListener(listener: Listener) = listeners.add(listener)
	fun removeListener(listener: Listener) = listeners.remove(listener)

	@Synchronized
	private fun report(status: String, version: String? = null) {
		// A later check must not hide an update already staged.
		if (snapshot.status == "downloaded" && status != "downloaded") return
		snapshot = Snapshot(status, version, snapshot.revision + 1)
		for (listener in listeners) listener.onUpdate(snapshot)
	}

	// ── Stored state ─────────────────────────────────────────────────────────

	private fun stateFile(context: Context) = File(context.filesDir, "update.json")
	private fun downloads(context: Context) = File(context.filesDir, "updates").apply { mkdirs() }
	fun serverRoot(context: Context) = File(context.filesDir, "server")

	private fun readState(context: Context): JSONObject =
		runCatching { JSONObject(stateFile(context).readText()) }.getOrDefault(JSONObject())

	private fun writeState(context: Context, state: JSONObject) {
		val file = stateFile(context)
		val temporary = File(file.parentFile, "${file.name}.tmp")
		temporary.writeText(state.toString())
		temporary.renameTo(file)
	}

	private fun rejected(state: JSONObject): Set<String> {
		val list = state.optJSONArray("rejected") ?: return emptySet()
		return (0 until list.length()).map { list.optString(it) }.toSet()
	}

	fun bundledStamp(context: Context): String {
		val stamp = context.assets.open("server.stamp").bufferedReader().use { it.readText().trim() }
		require(Regex("^[0-9a-f]{64}$").matches(stamp)) { "The server payload stamp is malformed." }
		return stamp
	}

	/** A stored content record this APK may still run: newer than the APK's
	 * own payload, built for this shell, and unpacked completely. */
	private fun usable(context: Context, record: JSONObject?): Boolean {
		if (record == null) return false
		val stamp = record.optString("stamp")
		return record.optLong("versionCode") > BuildConfig.VERSION_CODE &&
			record.optString("shell") == BuildConfig.SHELL_FINGERPRINT &&
			Regex("^[0-9a-f]{64}$").matches(stamp) &&
			File(File(serverRoot(context), stamp), ".unpacked").exists()
	}

	private fun currentVersionCode(context: Context, state: JSONObject): Long {
		val active = state.optJSONObject("active")
		return if (usable(context, active)) active!!.optLong("versionCode") else BuildConfig.VERSION_CODE.toLong()
	}

	// ── Called by ServerRuntime ──────────────────────────────────────────────

	/** Picks the payload for this server start, promoting a staged update. */
	@Synchronized
	fun chooseContent(context: Context): Content {
		val bundled = Content(bundledStamp(context))
		if (!enabled) return bundled
		val state = readState(context)
		val pending = state.optJSONObject("pending")
		if (pending != null) {
			state.remove("pending")
			if (usable(context, pending) && pending.optString("stamp") !in rejected(state)) {
				state.optJSONObject("active")?.takeIf { usable(context, it) }?.let { state.put("previous", it) } ?: state.remove("previous")
				state.put("active", pending)
			}
			writeState(context, state)
		}
		val active = state.optJSONObject("active")
		if (!usable(context, active)) {
			if (active != null) {
				// The APK was updated past it, or its files are gone.
				state.remove("active")
				state.remove("previous")
				writeState(context, state)
			}
			return bundled
		}
		return Content(active!!.optString("stamp"))
	}

	/** The chosen payload answered: older payloads are no longer needed. */
	@Synchronized
	fun contentStarted(context: Context, content: Content) {
		val state = readState(context)
		val staleApk = state.optJSONObject("apk")?.let { it.optLong("versionCode") <= BuildConfig.VERSION_CODE } ?: false
		if (state.has("previous") || staleApk) {
			state.remove("previous")
			if (staleApk) state.remove("apk")
			writeState(context, state)
		}
		// What was staged is now what runs: nothing is waiting any more.
		if (snapshot.status == "downloaded" && state.optJSONObject("pending") == null && state.optJSONObject("apk") == null) {
			snapshot = Snapshot("up-to-date", null, snapshot.revision + 1)
			for (listener in listeners) listener.onUpdate(snapshot)
		}
		// A check in flight owns files no record names yet; the next start cleans up.
		if (checking.get()) return
		val keep = setOf(content.stamp, state.optJSONObject("pending")?.optString("stamp"))
		serverRoot(context).listFiles()?.filter { it.name !in keep }?.forEach { it.deleteRecursively() }
		val stagedApk = state.optJSONObject("apk")?.optString("file")
		downloads(context).listFiles()?.filter { it.name != stagedApk }?.forEach { it.delete() }
	}

	/** The chosen payload did not start. Returns true when a different one
	 * will be chosen next (the previous update, or the APK's own). */
	@Synchronized
	fun contentFailed(context: Context, content: Content): Boolean {
		val state = readState(context)
		val active = state.optJSONObject("active") ?: return false
		if (active.optString("stamp") != content.stamp) return false
		state.put("rejected", JSONArray(rejected(state) + content.stamp))
		val previous = state.optJSONObject("previous")
		state.remove("previous")
		if (usable(context, previous)) state.put("active", previous) else state.remove("active")
		writeState(context, state)
		ServerRuntime.log(context, "update: version ${active.optString("version")} did not start; returning to the previous version")
		return true
	}

	// ── Checking ─────────────────────────────────────────────────────────────

	/** Only an explicit false opts out, as on desktop. Re-read per check. */
	private fun automatic(context: Context): Boolean = runCatching {
		val settings = JSONObject(File(File(context.filesDir, "data"), "settings.json").readText())
		settings.optJSONObject("general")?.optBoolean("autoUpdate", true) ?: true
	}.getOrDefault(true)

	/** Once per process: a check now and one every 24 hours after. */
	@Synchronized
	fun onLaunch(context: Context) {
		if (!enabled || scheduler != null) return
		val app = context.applicationContext
		scheduler = Executors.newSingleThreadScheduledExecutor { Thread(it, "lh-update").apply { isDaemon = true } }.also {
			it.scheduleWithFixedDelay({ if (automatic(app)) check(app) }, 0, CHECK_INTERVAL_HOURS, TimeUnit.HOURS)
		}
	}

	/** A manual check from Settings. Runs regardless of the automatic toggle. */
	fun checkNow(context: Context) {
		if (!enabled) return
		val app = context.applicationContext
		Thread({ check(app) }, "lh-update-manual").start()
	}

	private fun check(context: Context) {
		if (!checking.compareAndSet(false, true)) return
		try {
			report("checking")
			val release = UpdateRelease.newest(String(fetch(BuildConfig.UPDATE_FEED, 2 * 1024 * 1024)))
			if (release == null) return report("up-to-date")
			val manifestBytes = fetch(release.assets.getValue(UpdateManifest.MANIFEST_NAME), UpdateManifest.MAX_MANIFEST_BYTES)
			val signature = fetch(release.assets.getValue(UpdateManifest.SIGNATURE_NAME), 4096)
			if (!UpdateManifest.signedBy(manifestBytes, signature, signingKeys(context))) {
				throw SecurityException("The update manifest is not signed with this app's key.")
			}
			val manifest = UpdateManifest.parse(String(manifestBytes))
			val state = readState(context)
			when (manifest.actionFor(context.packageName, currentVersionCode(context, state), BuildConfig.SHELL_FINGERPRINT, rejected(state))) {
				UpdateManifest.Action.NONE -> report("up-to-date")
				UpdateManifest.Action.CONTENT -> stageContent(context, release, manifest)
				UpdateManifest.Action.APK -> stageApk(context, release, manifest)
			}
		} catch (error: Throwable) {
			ServerRuntime.log(context, "update: check failed: ${error.message ?: error.javaClass.simpleName}")
			report("error")
		} finally {
			checking.set(false)
		}
	}

	private fun stageContent(context: Context, release: UpdateRelease, manifest: UpdateManifest) {
		val stamp = manifest.payload.sha256
		val record = JSONObject().put("stamp", stamp).put("version", manifest.version).put("versionCode", manifest.versionCode).put("shell", manifest.shell)
		val state = readState(context)
		if (state.optJSONObject("pending")?.optString("stamp") != stamp || !usable(context, record)) {
			report("downloading", manifest.version)
			val archive = File(downloads(context), "$stamp.zip")
			download(release, manifest.payload, archive)
			ServerRuntime.unpack(serverRoot(context), stamp) { archive.inputStream() }
			archive.delete()
			synchronized(this) {
				val latest = readState(context)
				latest.put("pending", record)
				writeState(context, latest)
			}
		}
		ServerRuntime.log(context, "update: version ${manifest.version} is ready")
		report("downloaded", manifest.version)
	}

	private fun stageApk(context: Context, release: UpdateRelease, manifest: UpdateManifest) {
		val file = File(downloads(context), "${manifest.apk.sha256}.apk")
		if (!file.exists() || sha256(file) != manifest.apk.sha256) {
			report("downloading", manifest.version)
			download(release, manifest.apk, file)
		}
		synchronized(this) {
			val state = readState(context)
			state.put("apk", JSONObject().put("file", file.name).put("version", manifest.version).put("versionCode", manifest.versionCode).put("sha256", manifest.apk.sha256))
			writeState(context, state)
		}
		ServerRuntime.log(context, "update: version ${manifest.version} needs a new app package; it is ready to install")
		report("downloaded", manifest.version)
		// Ask once per app start; the banner and Settings ask again on request.
		val first = synchronized(this) { !promptedThisProcess.also { promptedThisProcess = true } }
		if (first && foreground) install(context)
	}

	// ── Applying ─────────────────────────────────────────────────────────────

	/** "Restart" in the banner or Settings. */
	fun install(context: Context) {
		val app = context.applicationContext
		val apk = stagedApk(app)
		if (apk != null) Thread({ promptInstall(app, apk) }, "lh-update-install").start()
		else if (readState(app).optJSONObject("pending") != null) ServerRuntime.restart(app)
	}

	private fun stagedApk(context: Context): File? {
		val record = readState(context).optJSONObject("apk") ?: return null
		val file = File(downloads(context), record.optString("file"))
		return file.takeIf { record.optLong("versionCode") > BuildConfig.VERSION_CODE && it.parentFile == downloads(context) && it.exists() }
	}

	private fun promptInstall(context: Context, apk: File) {
		try {
			val expected = readState(context).optJSONObject("apk")?.optString("sha256")
			if (sha256(apk) != expected) throw SecurityException("The downloaded app package changed on disk.")
			val installer = context.packageManager.packageInstaller
			val parameters = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
			parameters.setAppPackageName(context.packageName)
			parameters.setSize(apk.length())
			val id = installer.createSession(parameters)
			installer.openSession(id).use { session ->
				session.openWrite("base.apk", 0, apk.length()).use { out ->
					apk.inputStream().use { it.copyTo(out, 1 shl 16) }
					session.fsync(out)
				}
				val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0)
				val result = PendingIntent.getBroadcast(context, id, Intent(context, InstallResultReceiver::class.java), flags)
				session.commit(result.intentSender)
			}
		} catch (error: Throwable) {
			ServerRuntime.log(context, "update: could not start the install: ${error.message ?: error.javaClass.simpleName}")
		}
	}

	/** Receives the installer's progress for a committed session. */
	class InstallResultReceiver : BroadcastReceiver() {
		override fun onReceive(context: Context, intent: Intent) {
			when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
				PackageInstaller.STATUS_PENDING_USER_ACTION -> {
					@Suppress("DEPRECATION")
					val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) ?: return
					runCatching { context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
				}
				PackageInstaller.STATUS_SUCCESS -> Unit
				else -> ServerRuntime.log(context, "update: install did not complete (status $status: ${intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)})")
			}
		}
	}

	// ── Network and verification ─────────────────────────────────────────────

	private fun signingKeys(context: Context): List<PublicKey> {
		val manager = context.packageManager
		@Suppress("DEPRECATION")
		val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
			manager.getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES).signingInfo?.apkContentsSigners
		} else {
			manager.getPackageInfo(context.packageName, PackageManager.GET_SIGNATURES).signatures
		}
		val factory = CertificateFactory.getInstance("X.509")
		return signatures.orEmpty().map { factory.generateCertificate(ByteArrayInputStream(it.toByteArray())).publicKey }
	}

	/** Release assets are public; only a loopback test feed may be plain HTTP. */
	private fun open(address: String): HttpURLConnection {
		val url = URL(address)
		require(url.protocol == "https" || (url.protocol == "http" && url.host == "127.0.0.1")) { "Refusing a non-HTTPS update address." }
		val connection = url.openConnection() as HttpURLConnection
		connection.connectTimeout = 20_000
		connection.readTimeout = 60_000
		connection.instanceFollowRedirects = true
		connection.setRequestProperty("User-Agent", USER_AGENT)
		connection.setRequestProperty("Accept", "application/vnd.github+json, application/octet-stream")
		if (connection.responseCode != 200) {
			val status = connection.responseCode
			connection.disconnect()
			throw IllegalStateException("The update server answered $status.")
		}
		return connection
	}

	private fun fetch(address: String, limit: Int): ByteArray {
		val connection = open(address)
		try {
			val bytes = connection.inputStream.use { it.readNBytesCompat(limit + 1) }
			require(bytes.size <= limit) { "The update server sent more than expected." }
			return bytes
		} finally {
			connection.disconnect()
		}
	}

	private fun java.io.InputStream.readNBytesCompat(limit: Int): ByteArray {
		val out = java.io.ByteArrayOutputStream()
		val buffer = ByteArray(1 shl 14)
		while (out.size() < limit) {
			val read = read(buffer, 0, minOf(buffer.size, limit - out.size()))
			if (read < 0) break
			out.write(buffer, 0, read)
		}
		return out.toByteArray()
	}

	private fun download(release: UpdateRelease, asset: UpdateManifest.Asset, target: File) {
		val address = release.assets[asset.name] ?: throw IllegalStateException("The release is missing ${asset.name}.")
		val partial = File(target.parentFile, "${target.name}.part")
		val digest = MessageDigest.getInstance("SHA-256")
		var total = 0L
		val connection = open(address)
		try {
			connection.inputStream.use { input ->
				FileOutputStream(partial).use { out ->
					val buffer = ByteArray(1 shl 16)
					while (true) {
						val read = input.read(buffer)
						if (read < 0) break
						total += read
						if (total > asset.size) throw SecurityException("${asset.name} is larger than its manifest entry.")
						digest.update(buffer, 0, read)
						out.write(buffer, 0, read)
					}
					out.fd.sync()
				}
			}
			if (total != asset.size || digest.digest().toHex() != asset.sha256) throw SecurityException("${asset.name} does not match its manifest entry.")
			if (!partial.renameTo(target)) throw IllegalStateException("Could not store ${asset.name}.")
		} finally {
			connection.disconnect()
			partial.delete()
		}
	}

	private fun sha256(file: File): String {
		val digest = MessageDigest.getInstance("SHA-256")
		file.inputStream().use { input ->
			val buffer = ByteArray(1 shl 16)
			while (true) {
				val read = input.read(buffer)
				if (read < 0) break
				digest.update(buffer, 0, read)
			}
		}
		return digest.digest().toHex()
	}

	private fun ByteArray.toHex() = joinToString("") { "%02x".format(it) }
}
