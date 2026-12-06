package ai.learnharness.android

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Message
import android.provider.MediaStore
import android.util.Base64
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.MimeTypeMap
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * The app window: one WebView showing the on-device server's UI, plus the
 * host duties the Electron shell performs on desktop (external links,
 * microphone permission, downloads, file picking, sign-in pages, theme
 * colours on the system bars, Back).
 */
class MainActivity : ComponentActivity() {
	private lateinit var root: FrameLayout
	private lateinit var web: WebView
	private lateinit var startup: LinearLayout
	private lateinit var startupStatus: TextView
	private lateinit var startupSpinner: ProgressBar
	private lateinit var startupLog: TextView
	private lateinit var startupActions: LinearLayout

	private val background = Executors.newCachedThreadPool()
	private var origin: String? = null
	private var secret: String? = null
	private var pageShown = false

	private var pendingMicrophone: PermissionRequest? = null
	private var pendingFileChooser: ValueCallback<Array<Uri>>? = null
	private var pendingPick: ((List<Uri>) -> Unit)? = null
	private var pendingTree: ((Uri?) -> Unit)? = null
	private var pendingLegacySave: (() -> Unit)? = null

	/** The page's port, kept once it subscribes to update status. */
	private var updateSubscriber: JavaScriptReplyProxy? = null
	private var bridgeScript: androidx.webkit.ScriptHandler? = null
	private var lastRendererLoss = 0L
	private val updateListener = Updater.Listener { snapshot ->
		runOnUiThread {
			updateSubscriber?.let { replySafely(it, JSONObject().put("push", "update-status").put("state", snapshot.toJson())) }
		}
	}

	private val microphonePermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
		val request = pendingMicrophone
		pendingMicrophone = null
		if (request == null) return@registerForActivityResult
		if (granted) request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
		else {
			request.deny()
			Toast.makeText(this, R.string.microphone_denied, Toast.LENGTH_LONG).show()
		}
	}
	private val storagePermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
		val save = pendingLegacySave
		pendingLegacySave = null
		if (granted) save?.invoke()
	}
	private val fileChooser = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
		pendingFileChooser?.onReceiveValue(uris.toTypedArray())
		pendingFileChooser = null
	}
	private val documentPicker = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
		pendingPick?.invoke(uris)
		pendingPick = null
	}
	private val treePicker = registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
		pendingTree?.invoke(uri)
		pendingTree = null
	}

	private val serverListener = ServerRuntime.Listener { state -> runOnUiThread { render(state) } }
	private val stoppedReceiver = object : BroadcastReceiver() {
		override fun onReceive(context: Context, intent: Intent) {
			finishAndRemoveTask()
		}
	}

	override fun onCreate(savedInstanceState: Bundle?) {
		enableEdgeToEdge()
		super.onCreate(savedInstanceState)
		buildViews()
		setContentView(root)
		applyAppearance("dark", getColor(R.color.window_background))

		// The system bars and the keyboard shrink the page instead of covering
		// it, so the web layout needs no inset handling of its own.
		ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
			val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
			view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
			WindowInsetsCompat.CONSUMED
		}

		onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
			override fun handleOnBackPressed() = handleBack()
		})
		ContextCompat.registerReceiver(this, stoppedReceiver, IntentFilter(ServerService.ACTION_STOPPED), ContextCompat.RECEIVER_NOT_EXPORTED)

		ServerRuntime.addListener(serverListener)
		ServerService.start(this)
		Updater.addListener(updateListener)
		Updater.onLaunch(this)
	}

	override fun onDestroy() {
		ServerRuntime.removeListener(serverListener)
		Updater.removeListener(updateListener)
		unregisterReceiver(stoppedReceiver)
		background.shutdownNow()
		web.destroy()
		super.onDestroy()
	}

	override fun onResume() {
		super.onResume()
		web.onResume()
		Updater.foreground = true
		// The process may have been kept while the server was stopped from the notification.
		if (ServerRuntime.state is ServerRuntime.State.Idle) ServerService.start(this)
	}

	override fun onPause() {
		// Deliberately not web.onPause(): the page keeps its event streams so
		// a turn finishing in the background is on screen when the learner returns.
		Updater.foreground = false
		super.onPause()
	}

	// ── Views ────────────────────────────────────────────────────────────────

	@SuppressLint("SetJavaScriptEnabled")
	private fun buildViews() {
		root = FrameLayout(this)
		web = createWebView()
		root.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		buildStartupViews()
	}

	@SuppressLint("SetJavaScriptEnabled")
	private fun createWebView(): WebView =
		WebView(this).apply {
			visibility = View.INVISIBLE
			setBackgroundColor(getColor(R.color.window_background))
			overScrollMode = View.OVER_SCROLL_NEVER
			settings.apply {
				javaScriptEnabled = true
				domStorageEnabled = true
				// Dictation starts its audio graph after awaits, outside the tap.
				mediaPlaybackRequiresUserGesture = false
				allowFileAccess = false
				allowContentAccess = false
				setSupportMultipleWindows(true)
				setSupportZoom(false)
				userAgentString = "$userAgentString LearnHarnessAndroid/${BuildConfigCompat.versionName(this@MainActivity)}"
			}
			webViewClient = AppWebViewClient()
			webChromeClient = AppChromeClient()
		}

	/** The page's renderer process is gone (it crashed, or the system took
	 * its memory). The WebView that owned it is unusable: replace it and
	 * load the page again. A second loss within a minute stops the loop. */
	private fun recoverRenderer(crashed: Boolean) {
		ServerRuntime.log(this, "page renderer ${if (crashed) "crashed" else "was stopped by the system"}")
		val lost = web
		root.removeView(lost)
		lost.destroy()
		web = createWebView()
		root.addView(web, 0, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
		bridgeScript = null
		updateSubscriber = null
		origin = null
		pageShown = false
		val now = android.os.SystemClock.elapsedRealtime()
		val repeated = lastRendererLoss != 0L && now - lastRendererLoss < 60_000
		lastRendererLoss = now
		val state = ServerRuntime.state
		if (repeated || state !is ServerRuntime.State.Ready) {
			startup.visibility = View.VISIBLE
			startupSpinner.visibility = View.GONE
			startupActions.visibility = View.VISIBLE
			startupStatus.setText(R.string.renderer_failed)
		} else showApp(state)
	}

	private fun buildStartupViews() {
		val density = resources.displayMetrics.density
		val pad = (24 * density).toInt()
		startupSpinner = ProgressBar(this)
		startupStatus = TextView(this).apply {
			setTextColor(getColor(R.color.startup_text))
			textSize = 16f
			gravity = Gravity.CENTER
			setPadding(0, pad / 2, 0, 0)
		}
		startupLog = TextView(this).apply {
			setTextColor(getColor(R.color.startup_muted))
			textSize = 11f
			typeface = android.graphics.Typeface.MONOSPACE
			setTextIsSelectable(true)
		}
		val logScroll = ScrollView(this).apply {
			visibility = View.GONE
			addView(startupLog)
		}
		startupActions = LinearLayout(this).apply {
			orientation = LinearLayout.HORIZONTAL
			gravity = Gravity.CENTER
			visibility = View.GONE
			addView(Button(this@MainActivity).apply {
				setText(R.string.startup_retry)
				setOnClickListener {
					val state = ServerRuntime.state
					if (state is ServerRuntime.State.Ready) showApp(state) else ServerService.start(this@MainActivity)
				}
			})
			addView(Button(this@MainActivity).apply {
				setText(R.string.startup_copy_log)
				setOnClickListener {
					getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("LearnHarness log", ServerRuntime.logTail(this@MainActivity, 20_000)))
					Toast.makeText(this@MainActivity, R.string.log_copied, Toast.LENGTH_SHORT).show()
				}
			})
		}
		startup = LinearLayout(this).apply {
			orientation = LinearLayout.VERTICAL
			gravity = Gravity.CENTER
			setPadding(pad, pad, pad, pad)
			setBackgroundColor(getColor(R.color.window_background))
			addView(startupSpinner, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
			addView(startupStatus, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
			addView(startupActions, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = pad / 2 })
			addView(logScroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f).apply { topMargin = pad / 2 })
			tag = logScroll
		}
		root.addView(startup, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
	}

	private fun render(state: ServerRuntime.State) {
		val logScroll = startup.tag as ScrollView
		when (state) {
			is ServerRuntime.State.Idle -> Unit
			is ServerRuntime.State.Preparing, is ServerRuntime.State.Starting -> {
				pageShown = false
				web.visibility = View.INVISIBLE
				startup.visibility = View.VISIBLE
				startupSpinner.visibility = View.VISIBLE
				startupActions.visibility = View.GONE
				logScroll.visibility = View.GONE
				startupStatus.setText(
					when {
						state is ServerRuntime.State.Preparing && state.unpacking -> R.string.startup_unpacking
						state is ServerRuntime.State.Preparing -> R.string.startup_preparing
						else -> R.string.startup_starting
					},
				)
			}
			is ServerRuntime.State.Ready -> showApp(state)
			is ServerRuntime.State.Failed -> {
				web.visibility = View.INVISIBLE
				startup.visibility = View.VISIBLE
				startupSpinner.visibility = View.GONE
				startupActions.visibility = View.VISIBLE
				logScroll.visibility = View.VISIBLE
				startupStatus.text = "${getString(R.string.startup_failed_title)}\n${state.message}"
				startupLog.text = ServerRuntime.logTail(this)
			}
		}
	}

	private fun showApp(state: ServerRuntime.State.Ready) {
		if (origin == state.origin && pageShown) return
		val previous = origin
		origin = state.origin
		secret = state.secret

		// The API secret travels as a cookie: a WebView cannot add a header to
		// the page's own requests. HttpOnly keeps it from page script;
		// SameSite=Strict keeps it off requests made by other documents
		// (demo frames, the demo checker).
		val cookies = CookieManager.getInstance()
		cookies.setAcceptCookie(true)
		cookies.setCookie(state.origin, "lh_host=${state.secret}; Path=/api; HttpOnly; SameSite=Strict")
		cookies.flush()

		if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
			if (previous != null) WebViewCompat.removeWebMessageListener(web, "__lhHost")
			WebViewCompat.addWebMessageListener(web, "__lhHost", setOf(state.origin)) { _, message, sourceOrigin, isMainFrame, reply ->
				if (isMainFrame && sourceOrigin.toString().trimEnd('/') == state.origin) handleHostMessage(message.data.orEmpty(), reply)
			}
		}
		// Origin rules take no port wildcard, and the port changes with every
		// server start: register the bridge for exactly this origin.
		if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
			bridgeScript?.remove()
			val script = assets.open("host-bridge.js").bufferedReader().use { it.readText() }
			bridgeScript = WebViewCompat.addDocumentStartJavaScript(web, script, setOf(state.origin))
		}
		pageShown = true
		web.loadUrl("${state.origin}/")
	}

	// ── Back ─────────────────────────────────────────────────────────────────

	/** Back closes the topmost web surface (dialog, drawer, popup) first,
	 * then walks page history, then sends the app to the background. The
	 * server keeps running there. */
	private fun handleBack() {
		if (!pageShown) return moveTaskToBackAndIgnore()
		web.evaluateJavascript("(function(){try{return !!(window.__lhHostBack&&window.__lhHostBack())}catch(e){return false}})()") { handled ->
			if (handled == "true") return@evaluateJavascript
			if (web.canGoBack()) web.goBack() else moveTaskToBackAndIgnore()
		}
	}

	private fun moveTaskToBackAndIgnore() {
		moveTaskToBack(true)
	}

	// ── Host messages (window.lh) ────────────────────────────────────────────

	private fun handleHostMessage(raw: String, reply: JavaScriptReplyProxy) {
		val message = runCatching { JSONObject(raw) }.getOrNull() ?: return
		val id = if (message.has("id")) message.optInt("id") else null
		fun resolve(value: Any?) {
			if (id != null) runOnUiThread { replySafely(reply, JSONObject().put("id", id).put("ok", true).put("value", value ?: JSONObject.NULL)) }
		}
		fun reject(error: String) {
			if (id != null) runOnUiThread { replySafely(reply, JSONObject().put("id", id).put("ok", false).put("error", error)) }
		}
		when (message.optString("op")) {
			"appearance" -> runCatching { applyAppearance(message.optString("mode"), Color.parseColor(message.optString("background"))) }
			"openExternal" -> openExternal(message.optString("url"))
			"saveFailed" -> Toast.makeText(this, getString(R.string.save_failed, message.optString("name")), Toast.LENGTH_LONG).show()
			"saveFile" -> saveFile(message.optString("name"), message.optString("mime"), message.optString("data"), ::resolve, ::reject)
			"subscriptionBrowser" -> openSubscriptionBrowser(message.optString("action"), ::resolve, ::reject)
			"pickAttachments" -> pickAttachments(message.optString("kind"), ::resolve, ::reject)
			"pickNotesFolder" -> pickNotesFolder(::resolve, ::reject)
			"updateSubscribe" -> updateSubscriber = reply
			"updateState" -> resolve(Updater.snapshot.toJson())
			"updateCheck" -> {
				Updater.checkNow(this)
				resolve(null)
			}
			"updateInstall" -> Updater.install(this)
			else -> reject("Unknown host operation.")
		}
	}

	private fun replySafely(reply: JavaScriptReplyProxy, body: JSONObject) {
		runCatching { reply.postMessage(body.toString()) }
	}

	/** System bars follow the active theme, like the desktop window chrome. */
	private fun applyAppearance(mode: String, color: Int) {
		val opaque = color or (0xFF shl 24)
		root.setBackgroundColor(opaque)
		web.setBackgroundColor(opaque)
		val light = if (mode == "light" || mode == "dark") mode == "light" else Color.luminance(opaque) > 0.5f
		WindowCompat.getInsetsController(window, root).apply {
			isAppearanceLightStatusBars = light
			isAppearanceLightNavigationBars = light
		}
	}

	/** Only the schemes chat markdown makes clickable leave the app. */
	private fun openExternal(url: String) {
		val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return
		val scheme = uri.scheme?.lowercase()
		if (scheme != "http" && scheme != "https" && scheme != "mailto") return
		try {
			if (scheme == "mailto") startActivity(Intent(Intent.ACTION_SENDTO, uri))
			else CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(this, uri)
		} catch (_: ActivityNotFoundException) {
			try {
				startActivity(Intent(Intent.ACTION_VIEW, uri))
			} catch (_: ActivityNotFoundException) {
				Toast.makeText(this, R.string.no_browser, Toast.LENGTH_LONG).show()
			}
		}
	}

	/** Mirrors electron/web-subscription-browser.cjs: exchange the one-use
	 * action on our own server for the provider page, then open that page
	 * outside the WebView. The provider URL never enters page script. */
	private fun openSubscriptionBrowser(action: String, resolve: (Any?) -> Unit, reject: (String) -> Unit) {
		val base = origin
		val key = secret
		if (base == null || key == null || !Regex("^/api/subscriptions/browser\\?id=[0-9a-f-]{36}$").matches(action)) return reject("Invalid sign-in action.")
		background.execute {
			try {
				val connection = URL(base + action).openConnection() as HttpURLConnection
				connection.requestMethod = "POST"
				connection.instanceFollowRedirects = false
				connection.connectTimeout = 15_000
				connection.readTimeout = 15_000
				connection.setRequestProperty("Origin", base)
				connection.setRequestProperty("x-learnharness-subscriptions", "1")
				connection.setRequestProperty("Cookie", "lh_host=$key")
				connection.doOutput = true
				connection.setFixedLengthStreamingMode(0)
				connection.outputStream.close()
				val status = connection.responseCode
				val target = connection.getHeaderField("Location")
				connection.disconnect()
				if (status != 303 || target.isNullOrEmpty()) return@execute reject("Sign-in action expired.")
				val parsed = Uri.parse(target)
				if (parsed.scheme != "https" || parsed.userInfo != null) return@execute reject("Invalid provider page.")
				runOnUiThread { openExternal(target) }
				resolve(null)
			} catch (error: Exception) {
				reject(error.message ?: "Could not open the sign-in page.")
			}
		}
	}

	private fun pickAttachments(kind: String, resolve: (Any?) -> Unit, reject: (String) -> Unit) {
		if (kind == "folder") {
			pendingTree = { tree ->
				if (tree == null) resolve(JSONArray())
				else background.execute {
					try {
						resolve(JSONArray(listOf(Attachments.importFolder(this, tree))))
					} catch (error: Exception) {
						reject(error.message ?: "Could not copy that folder.")
					}
				}
			}
			treePicker.launch(null)
		} else {
			pendingPick = { uris ->
				if (uris.isEmpty()) resolve(JSONArray())
				else background.execute {
					try {
						resolve(JSONArray(Attachments.importFiles(this, uris)))
					} catch (error: Exception) {
						reject(error.message ?: "Could not copy those files.")
					}
				}
			}
			documentPicker.launch(arrayOf("*/*"))
		}
	}

	private fun pickNotesFolder(resolve: (Any?) -> Unit, reject: (String) -> Unit) {
		pendingTree = { tree ->
			if (tree == null) resolve(JSONArray())
			else background.execute {
				try {
					val files = JSONArray()
					for (file in Attachments.readFolder(this, tree, NOTES_FILE_LIMIT_BYTES)) {
						files.put(JSONObject().put("name", file.name).put("relativePath", file.relativePath).put("type", file.mime).put("data", Base64.encodeToString(file.bytes, Base64.NO_WRAP)))
					}
					resolve(files)
				} catch (error: Exception) {
					reject(error.message ?: "Could not read that folder.")
				}
			}
		}
		treePicker.launch(null)
	}

	/** Exports and artifact downloads land in the public Downloads folder. */
	private fun saveFile(rawName: String, mime: String, base64: String, resolve: (Any?) -> Unit, reject: (String) -> Unit) {
		val name = Attachments.safeName(rawName.ifBlank { "download" })
		val write = {
			background.execute {
				try {
					val bytes = Base64.decode(base64, Base64.DEFAULT)
					val saved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
						val values = ContentValues().apply {
							put(MediaStore.Downloads.DISPLAY_NAME, name)
							put(MediaStore.Downloads.MIME_TYPE, mime.ifBlank { guessMime(name) })
							put(MediaStore.Downloads.IS_PENDING, 1)
						}
						val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw IllegalStateException("Downloads is unavailable.")
						contentResolver.openOutputStream(uri)!!.use { it.write(bytes) }
						contentResolver.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
						name
					} else {
						@Suppress("DEPRECATION")
						val directory = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS).apply { mkdirs() }
						var target = File(directory, name)
						var counter = 2
						while (target.exists()) target = File(directory, "${name.substringBeforeLast('.', name)} (${counter++})${if (name.contains('.')) "." + name.substringAfterLast('.') else ""}")
						target.writeBytes(bytes)
						target.name
					}
					runOnUiThread { Toast.makeText(this, getString(R.string.saved_to_downloads, saved), Toast.LENGTH_LONG).show() }
					resolve(saved)
				} catch (error: Exception) {
					runOnUiThread { Toast.makeText(this, getString(R.string.save_failed, name), Toast.LENGTH_LONG).show() }
					reject(error.message ?: "Could not save the file.")
				}
			}
		}
		if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
			pendingLegacySave = { write() }
			storagePermission.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
		} else {
			write()
		}
	}

	private fun guessMime(name: String): String =
		MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: "application/octet-stream"

	// ── WebView clients ──────────────────────────────────────────────────────

	private inner class AppWebViewClient : WebViewClient() {
		override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
			val target = request.url
			val base = origin?.let(Uri::parse)
			val sameOrigin = base != null && target.scheme == base.scheme && target.host == base.host && target.port == base.port
			if (sameOrigin) return false
			// Navigation never leaves the app origin; other pages open outside.
			openExternal(target.toString())
			return true
		}

		override fun onRenderProcessGone(view: WebView, detail: android.webkit.RenderProcessGoneDetail): Boolean {
			if (view === web) recoverRenderer(detail.didCrash())
			return true
		}

		override fun onPageCommitVisible(view: WebView, url: String?) {
			web.visibility = View.VISIBLE
			startup.visibility = View.GONE
		}
	}

	private inner class AppChromeClient : WebChromeClient() {
		/** Microphone only, and only for the app's own page. */
		override fun onPermissionRequest(request: PermissionRequest) {
			runOnUiThread {
				val fromApp = request.origin?.toString()?.trimEnd('/') == origin
				if (!fromApp || PermissionRequest.RESOURCE_AUDIO_CAPTURE !in request.resources) return@runOnUiThread request.deny()
				if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
					request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
				} else {
					pendingMicrophone?.deny()
					pendingMicrophone = request
					microphonePermission.launch(Manifest.permission.RECORD_AUDIO)
				}
			}
		}

		override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
			pendingFileChooser?.onReceiveValue(null)
			pendingFileChooser = callback
			val types = params.acceptTypes.filter { it.contains('/') }.ifEmpty { listOf("*/*") }
			return try {
				fileChooser.launch(types.toTypedArray())
				true
			} catch (_: ActivityNotFoundException) {
				pendingFileChooser = null
				false
			}
		}

		/** target=_blank and window.open never create a second window. */
		override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
			val probe = WebView(this@MainActivity)
			probe.webViewClient = object : WebViewClient() {
				override fun shouldOverrideUrlLoading(probeView: WebView, request: WebResourceRequest): Boolean {
					openExternal(request.url.toString())
					probeView.post { probeView.destroy() }
					return true
				}
			}
			(resultMsg.obj as WebView.WebViewTransport).webView = probe
			resultMsg.sendToTarget()
			return true
		}
	}

	private companion object {
		/** Matches the notes import per-file cap (lib/notes-import-limits.ts). */
		const val NOTES_FILE_LIMIT_BYTES = 25L * 1024 * 1024
	}
}

/** versionName without depending on the generated BuildConfig class. */
private object BuildConfigCompat {
	fun versionName(context: Context): String =
		runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName }.getOrNull() ?: "0"
}
