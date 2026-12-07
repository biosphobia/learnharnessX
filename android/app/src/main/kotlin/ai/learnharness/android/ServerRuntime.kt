package ai.learnharness.android

import android.content.Context
import android.system.Os
import android.util.Log
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.ServerSocket
import java.net.URL
import java.security.SecureRandom
import java.util.concurrent.CopyOnWriteArraySet
import java.util.zip.ZipInputStream
import org.json.JSONArray

/**
 * Owns the on-device server: the Android counterpart of the Electron shell's
 * startServer/waitUntilUp/killServer. It unpacks the server payload, runs it
 * under the bundled Node as a child process on loopback, and reports state.
 *
 * One instance per app process. The foreground service keeps that process
 * (and therefore this child) alive in the background.
 */
object ServerRuntime {
	private const val TAG = "LearnHarness"
	private const val LOG_LIMIT_BYTES = 1_000_000L
	// Debug builds also run on emulators without hardware acceleration,
	// where the first page render alone can take many minutes.
	private val READY_TIMEOUT_MS = (if (BuildConfig.DEBUG) 90 else 10) * 60_000L

	sealed interface State {
		data object Idle : State
		data class Preparing(val unpacking: Boolean) : State
		data object Starting : State
		data class Ready(val origin: String, val secret: String) : State
		data class Failed(val message: String) : State
	}

	fun interface Listener {
		fun onState(state: State)
	}

	@Volatile
	var state: State = State.Idle
		private set

	/** Loopback endpoint the server uses to reach the shell (demo checks). */
	@Volatile
	var hostBridge: HostBridgeServer? = null

	private val listeners = CopyOnWriteArraySet<Listener>()
	private var process: Process? = null
	private var stopping = false
	private var restarting = false

	fun addListener(listener: Listener) {
		listeners.add(listener)
		listener.onState(state)
	}

	fun removeListener(listener: Listener) {
		listeners.remove(listener)
	}

	private fun publish(next: State) {
		state = next
		for (listener in listeners) listener.onState(next)
	}

	fun homeDirectory(context: Context) = File(context.filesDir, "home")
	fun attachmentsDirectory(context: Context) = File(homeDirectory(context), "Attachments")
	fun logFile(context: Context) = File(File(context.filesDir, "logs"), "server.log")
	private fun pidFile(context: Context) = File(context.filesDir, "server.pid")

	/** Idempotent: a running or starting server is left alone. */
	@Synchronized
	fun start(context: Context) {
		val current = state
		if (restarting || current is State.Preparing || current is State.Starting || current is State.Ready) return
		stopping = false
		val app = context.applicationContext
		publish(State.Preparing(unpacking = false))
		Thread({ launch(app) }, "lh-server-start").start()
	}

	@Synchronized
	fun stop(context: Context) {
		stopping = true
		process?.let { child ->
			child.destroy()
			Thread({
				Thread.sleep(3000)
				if (child.isAlive) child.destroyForcibly()
			}, "lh-server-kill").start()
		}
		process = null
		pidFile(context.applicationContext).delete()
		hostBridge?.close()
		hostBridge = null
		publish(State.Idle)
	}

	/** Stops the server, waits for it to release the data directory, and
	 * starts again. A staged content update takes over at that start. */
	fun restart(context: Context) {
		val app = context.applicationContext
		val child = synchronized(this) {
			if (restarting) return
			restarting = true
			process
		}
		Thread({
			try {
				stop(app)
				if (child != null && !child.waitFor(8, java.util.concurrent.TimeUnit.SECONDS)) {
					child.destroyForcibly()
					child.waitFor(5, java.util.concurrent.TimeUnit.SECONDS)
				}
			} finally {
				synchronized(this) { restarting = false }
				start(app)
			}
		}, "lh-server-restart").start()
	}

	private fun launch(context: Context) {
		val content = try {
			Updater.chooseContent(context)
		} catch (error: Throwable) {
			Log.e(TAG, "server start failed", error)
			publish(State.Failed(error.message ?: error.javaClass.simpleName))
			return
		}
		try {
			killStaleServer(context)
			val server = unpackPayload(context, content)
			publish(State.Starting)

			val home = homeDirectory(context).apply { mkdirs() }
			attachmentsDirectory(context).mkdirs()
			val data = File(context.filesDir, "data").apply { mkdirs() }
			val temp = File(context.cacheDir, "tmp").apply { deleteRecursively(); mkdirs() }
			val nativeDir = File(context.applicationInfo.nativeLibraryDir)
			val node = File(nativeDir, "libnode.so")
			if (!node.canExecute()) throw IllegalStateException("The bundled Node runtime is missing from ${nativeDir.path}.")

			val certificates = writeTrustedCertificates(context)

			val port = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { it.localPort }
			val secret = ByteArray(32).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
			val bridge = HostBridgeServer(context).also { it.start() }
			hostBridge = bridge

			val builder = ProcessBuilder(node.path, File(server, "server.js").path)
				.directory(server)
				.redirectErrorStream(true)
			builder.environment().apply {
				put("NODE_ENV", "production")
				put("PORT", port.toString())
				put("HOSTNAME", "127.0.0.1")
				put("HOME", home.path)
				put("TMPDIR", temp.path)
				put("LD_LIBRARY_PATH", nativeDir.path)
				put("LH_DATA_DIR", data.path)
				put("LH_AUTH_FILE", File(context.filesDir, "auth.json").path)
				put("LH_ANDROID_HOST", "1")
				put("LH_HOST_API_SECRET", secret)
				put("LH_HOST_BRIDGE_URL", bridge.url)
				put("LH_HOST_BRIDGE_SECRET", bridge.secret)
				// The bundled Node looks for root certificates under a Termux
				// path that does not exist here, so every HTTPS request would
				// fail. Both names are set: OpenSSL's default store reads the
				// first, Node adds the second to whatever store it uses.
				if (certificates != null) {
					put("SSL_CERT_FILE", certificates.path)
					put("NODE_EXTRA_CA_CERTS", certificates.path)
				}
				put("NEXT_TELEMETRY_DISABLED", "1")
				// Android has no /etc/localtime; without TZ, Node reports UTC.
				put("TZ", java.util.TimeZone.getDefault().id)
				// Node's child_process shell default points into Termux's prefix.
				put("SHELL", "/system/bin/sh")
				put("PATH", "/system/bin")
			}

			val child = builder.start()
			synchronized(this) { process = child }
			pidFile(context).writeText(pidOf(child).toString())
			Thread({ pumpLog(context, child) }, "lh-server-log").start()
			Thread({
				val code = child.waitFor()
				log(context, "server exited (code=$code)")
				val expected = synchronized(this) { stopping || process !== child }
				// While starting, launch() itself reports the failure (and may fall back).
				if (!expected && state is State.Ready) {
					synchronized(this) { process = null }
					publish(State.Failed("The server stopped unexpectedly (exit code $code)."))
				}
			}, "lh-server-wait").start()

			val origin = "http://127.0.0.1:$port"
			waitUntilUp(origin, child)
			if (synchronized(this) { process === child }) {
				publish(State.Ready(origin, secret))
				Updater.contentStarted(context, content)
			}
		} catch (error: Throwable) {
			Log.e(TAG, "server start failed", error)
			log(context, "start failed: ${error.stackTraceToString()}")
			val stopped = synchronized(this) { stopping }
			synchronized(this) {
				process?.destroyForcibly()
				process = null
			}
			hostBridge?.close()
			hostBridge = null
			// An update that cannot start gives way to the version before it.
			if (!stopped && Updater.contentFailed(context, content)) return launch(context)
			if (!stopped) publish(State.Failed(error.message ?: error.javaClass.simpleName))
		}
	}

	/** Writes the device's system root certificates as one PEM file for the
	 * server. Rewritten at every start so it follows system updates; the
	 * certificates a user installed by hand are left out, as they are for
	 * any app's own connections. */
	private fun writeTrustedCertificates(context: Context): File? = try {
		val store = java.security.KeyStore.getInstance("AndroidCAStore").apply { load(null) }
		val encoder = java.util.Base64.getMimeEncoder(64, "\n".toByteArray())
		val pem = StringBuilder()
		var count = 0
		for (alias in store.aliases()) {
			if (!alias.startsWith("system:")) continue
			val certificate = store.getCertificate(alias) ?: continue
			pem.append("-----BEGIN CERTIFICATE-----\n").append(encoder.encodeToString(certificate.encoded)).append("\n-----END CERTIFICATE-----\n")
			count++
		}
		check(count > 0) { "the system certificate store is empty" }
		val file = File(context.filesDir, "ca-certificates.pem")
		val temporary = File(context.filesDir, "ca-certificates.pem.tmp")
		temporary.writeText(pem.toString())
		check(temporary.renameTo(file)) { "could not store the certificate file" }
		log(context, "trusted root certificates: $count")
		file
	} catch (error: Throwable) {
		log(context, "could not prepare root certificates: ${error.message ?: error.javaClass.simpleName}")
		null
	}

	/** A server left behind by a killed app process still holds the data
	 * directory; one owner per profile is the server's documented rule. */
	private fun killStaleServer(context: Context) {
		val file = pidFile(context)
		val pid = runCatching { file.readText().trim().toInt() }.getOrNull() ?: return
		val commandLine = runCatching { File("/proc/$pid/cmdline").readText() }.getOrDefault("")
		if (commandLine.contains("libnode.so")) {
			android.os.Process.killProcess(pid)
			Thread.sleep(300)
		}
		file.delete()
	}

	private fun pidOf(child: Process): Int {
		val field = child.javaClass.getDeclaredField("pid")
		field.isAccessible = true
		return field.getInt(child)
	}

	/** The chosen payload's directory. An update is unpacked when it is
	 * downloaded; the APK's own payload is unpacked here on first use.
	 * Older payloads are removed by Updater once this one has started. */
	private fun unpackPayload(context: Context, content: Updater.Content): File {
		val root = Updater.serverRoot(context)
		val target = File(root, content.stamp)
		if (File(target, ".unpacked").exists()) return target
		check(content.stamp == Updater.bundledStamp(context)) { "The updated server files are missing." }
		publish(State.Preparing(unpacking = true))
		return unpack(root, content.stamp) { context.assets.open("server.zip") }
	}

	/** Extracts a payload archive into <root>/<stamp>/. A marker written
	 * last makes an interrupted extraction start over. */
	fun unpack(root: File, stamp: String, open: () -> java.io.InputStream): File {
		val target = File(root, stamp)
		val marker = File(target, ".unpacked")
		target.deleteRecursively()
		target.mkdirs()
		val canonicalTarget = target.canonicalPath + File.separator
		val buffer = ByteArray(1 shl 16)
		ZipInputStream(open().buffered(1 shl 16)).use { zip ->
			while (true) {
				val entry = zip.nextEntry ?: break
				val out = File(target, entry.name)
				if (!out.canonicalPath.startsWith(canonicalTarget)) throw SecurityException("Unsafe payload entry: ${entry.name}")
				if (entry.isDirectory) {
					out.mkdirs()
					continue
				}
				out.parentFile?.mkdirs()
				FileOutputStream(out).use { stream ->
					while (true) {
						val read = zip.read(buffer)
						if (read < 0) break
						stream.write(buffer, 0, read)
					}
				}
			}
		}
		createLinks(target)
		marker.writeText(stamp)
		return target
	}

	/** Recreates the payload's symlinks from links.json. A zip read with
	 * ZipInputStream cannot carry them, and the server must see one copy of
	 * each linked package. Paths and targets must stay inside the payload. */
	private fun createLinks(target: File) {
		val list = File(target, "links.json")
		if (!list.exists()) return
		val canonicalTarget = target.canonicalPath + File.separator
		val links = JSONArray(list.readText())
		for (index in 0 until links.length()) {
			val row = links.getJSONObject(index)
			val link = File(target, row.getString("path"))
			val destination = row.getString("target")
			val parent = link.parentFile ?: throw SecurityException("Unsafe payload link: ${link.path}")
			parent.mkdirs()
			val safe = !File(destination).isAbsolute &&
				(parent.canonicalPath + File.separator).startsWith(canonicalTarget) &&
				File(parent, destination).canonicalPath.startsWith(canonicalTarget)
			if (!safe) throw SecurityException("Unsafe payload link: ${row.getString("path")}")
			Os.symlink(destination, link.path)
		}
	}

	/** No "ready" event exists: poll until the server answers anything. */
	private fun waitUntilUp(origin: String, child: Process) {
		val deadline = System.currentTimeMillis() + READY_TIMEOUT_MS
		while (System.currentTimeMillis() < deadline) {
			if (!child.isAlive) throw IllegalStateException("The server exited while starting. See the log for details.")
			try {
				val connection = URL("$origin/").openConnection() as HttpURLConnection
				connection.connectTimeout = 1000
				connection.readTimeout = 30_000
				connection.instanceFollowRedirects = false
				connection.responseCode
				connection.disconnect()
				return
			} catch (_: Exception) {
				Thread.sleep(250)
			}
		}
		throw IllegalStateException("The server did not answer within ${READY_TIMEOUT_MS / 60_000} minutes.")
	}

	private fun pumpLog(context: Context, child: Process) {
		runCatching {
			child.inputStream.bufferedReader().forEachLine { line -> log(context, "server: $line") }
		}
	}

	@Synchronized
	fun log(context: Context, line: String) {
		Log.i(TAG, line)
		runCatching {
			val file = logFile(context)
			file.parentFile?.mkdirs()
			if (file.length() > LOG_LIMIT_BYTES) {
				val previous = File(file.parentFile, "server.log.1")
				previous.delete()
				file.renameTo(previous)
			}
			file.appendText("[${java.time.Instant.now()}] $line\n")
		}
	}

	fun logTail(context: Context, maxChars: Int = 6000): String =
		runCatching { logFile(context).readText().takeLast(maxChars) }.getOrDefault("")
}
