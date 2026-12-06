package ai.learnharness.android

import android.content.Context
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.Executors

/**
 * Loopback endpoint the server child uses to reach the shell. It replaces
 * the desktop app's browser helper: `POST /demo` runs model-written demo HTML
 * in a hidden WebView and returns what went wrong.
 *
 * Like the server's own API it listens on 127.0.0.1, where other apps can
 * connect, so every request must carry the per-launch secret.
 */
class HostBridgeServer(private val context: Context) {
	private val socket = ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"))
	private val workers = Executors.newCachedThreadPool()
	private val demos = DemoRunner(context)

	val secret: String = ByteArray(32).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
	val url: String = "http://127.0.0.1:${socket.localPort}"

	fun start() {
		Thread({
			while (!socket.isClosed) {
				val client = try {
					socket.accept()
				} catch (_: Exception) {
					break
				}
				workers.execute { serve(client) }
			}
		}, "lh-host-bridge").start()
	}

	fun close() {
		runCatching { socket.close() }
		workers.shutdownNow()
		demos.close()
	}

	private fun serve(client: Socket) {
		client.use {
			try {
				it.soTimeout = 15_000
				val input = BufferedInputStream(it.getInputStream())
				val requestLine = readLine(input) ?: return
				val headers = HashMap<String, String>()
				while (true) {
					val line = readLine(input) ?: return
					if (line.isEmpty()) break
					val separator = line.indexOf(':')
					if (separator > 0) headers[line.substring(0, separator).trim().lowercase()] = line.substring(separator + 1).trim()
				}
				val supplied = headers["x-lh-host-bridge"].orEmpty()
				if (!MessageDigest.isEqual(supplied.toByteArray(), secret.toByteArray())) return respond(it, 403, JSONObject().put("error", "forbidden"))
				val length = headers["content-length"]?.toIntOrNull() ?: 0
				if (length < 0 || length > MAX_BODY_BYTES) return respond(it, 413, JSONObject().put("error", "request too large"))
				val body = ByteArray(length)
				var offset = 0
				while (offset < length) {
					val read = input.read(body, offset, length - offset)
					if (read < 0) return
					offset += read
				}
				val parts = requestLine.split(" ")
				if (parts.size < 2 || parts[0] != "POST" || parts[1] != "/demo") return respond(it, 404, JSONObject().put("error", "not found"))
				val request = JSONObject(String(body, Charsets.UTF_8))
				// The demo itself may run for a while; only the request read is bounded above.
				it.soTimeout = 0
				val result = try {
					demos.run(
						html = request.getString("html"),
						settleMs = request.optLong("settleMs", 2000).coerceIn(0, 30_000),
						probe = if (request.has("probe")) request.getString("probe") else null,
					)
				} catch (error: Exception) {
					JSONObject().put("error", error.message ?: error.javaClass.simpleName)
				}
				respond(it, 200, result)
			} catch (_: Exception) {
				// A broken connection needs no answer.
			}
		}
	}

	private fun readLine(input: InputStream): String? {
		val line = ByteArrayOutputStream()
		while (true) {
			val byte = input.read()
			if (byte < 0) return if (line.size() == 0) null else line.toString("UTF-8")
			if (byte == '\n'.code) return line.toString("UTF-8").trimEnd('\r')
			if (line.size() > 8192) return null
			line.write(byte)
		}
	}

	private fun respond(client: Socket, status: Int, body: JSONObject) {
		val bytes = body.toString().toByteArray(Charsets.UTF_8)
		val head = "HTTP/1.1 $status ${if (status == 200) "OK" else "Error"}\r\nContent-Type: application/json\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n"
		client.getOutputStream().apply {
			write(head.toByteArray(Charsets.US_ASCII))
			write(bytes)
			flush()
		}
	}

	private companion object {
		const val MAX_BODY_BYTES = 16 * 1024 * 1024
	}
}
