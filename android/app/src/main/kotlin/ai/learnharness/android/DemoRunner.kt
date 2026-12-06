package ai.learnharness.android

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.View
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.ByteArrayInputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit

/**
 * Checks model-written demo HTML the way the desktop browser helper does
 * (src/agent/subagents/headless.ts): load it in memory on about:blank, let it
 * settle, and report console errors, uncaught exceptions and failed
 * requests, plus an optional probe expression's value.
 *
 * Demo HTML is untrusted. The page gets an opaque origin, no file or content
 * access, and only http/https/data/blob/about requests. The app's API cookie
 * is SameSite=Strict, so the page cannot use it either. Each run uses a
 * fresh WebView that is destroyed afterwards; runs are serialized.
 */
class DemoRunner(private val context: Context) {
	private val main = Handler(Looper.getMainLooper())
	private val gate = Semaphore(1)

	@Volatile
	private var closed = false

	fun close() {
		closed = true
	}

	fun run(html: String, settleMs: Long, probe: String?): JSONObject {
		if (closed) throw IllegalStateException("the app is shutting down")
		gate.acquire()
		try {
			return Session(html, settleMs, probe).run()
		} finally {
			gate.release()
		}
	}

	private inner class Session(private val html: String, private val settleMs: Long, private val probe: String?) {
		private val consoleErrors = ArrayList<String>()
		private val pageErrors = ArrayList<String>()
		private val failedRequests = ArrayList<String>()
		private val loaded = CountDownLatch(1)
		private val probed = CountDownLatch(1)
		private var probeOutcome: JSONObject? = null
		private var view: WebView? = null

		fun run(): JSONObject {
			val created = CountDownLatch(1)
			var failure: Throwable? = null
			main.post {
				try {
					view = create()
					view!!.loadDataWithBaseURL("about:blank", html, "text/html", "UTF-8", null)
				} catch (error: Throwable) {
					failure = error
				}
				created.countDown()
			}
			created.await()
			failure?.let { throw IllegalStateException("could not create a WebView: ${it.message}") }
			try {
				if (!loaded.await(30, TimeUnit.SECONDS)) synchronized(this) { pageErrors.add("Navigation timeout of 30000 ms exceeded") }
				Thread.sleep(settleMs)
				var hasProbe = false
				if (probe != null) {
					main.post { view?.evaluateJavascript(probeScript(probe), null) }
					if (!probed.await(15, TimeUnit.SECONDS)) {
						synchronized(this) { pageErrors.add("probe failed: timed out") }
					} else {
						val outcome = probeOutcome
						if (outcome != null && outcome.optBoolean("ok")) hasProbe = true
						else synchronized(this) { pageErrors.add("probe failed: ${outcome?.optString("error") ?: "unknown error"}") }
					}
				}
				return synchronized(this) {
					JSONObject()
						.put("consoleErrors", JSONArray(consoleErrors))
						.put("pageErrors", JSONArray(pageErrors))
						.put("failedRequests", JSONArray(failedRequests))
						.apply { if (probe != null) put("probeResult", if (hasProbe) probeOutcome!!.opt("value") ?: JSONObject.NULL else JSONObject.NULL) }
				}
			} finally {
				val done = CountDownLatch(1)
				main.post {
					view?.apply {
						stopLoading()
						loadUrl("about:blank")
						destroy()
					}
					view = null
					done.countDown()
				}
				done.await(5, TimeUnit.SECONDS)
			}
		}

		/** Evaluates the expression like puppeteer's page.evaluate(string):
		 * indirect eval in page scope, promises awaited, value JSON-cloned. */
		private fun probeScript(expression: String): String {
			val quoted = JSONObject.quote(expression)
			return """
				(function () {
					var report = function (outcome) {
						var text;
						try { text = JSON.stringify(outcome); } catch (e) { text = JSON.stringify({ ok: false, error: String(e && e.message || e) }); }
						__lhDemo.probe(text === undefined ? '{"ok":true}' : text);
					};
					try {
						Promise.resolve((0, eval)($quoted)).then(
							function (value) { report({ ok: true, value: value }); },
							function (e) { report({ ok: false, error: String(e && e.message || e) }); }
						);
					} catch (e) { report({ ok: false, error: String(e && e.message || e) }); }
				})();
			""".trimIndent()
		}

		@SuppressLint("SetJavaScriptEnabled")
		private fun create(): WebView {
			val web = WebView(context)
			web.settings.apply {
				javaScriptEnabled = true
				domStorageEnabled = true
				allowFileAccess = false
				allowContentAccess = false
				mediaPlaybackRequiresUserGesture = true
				setGeolocationEnabled(false)
			}
			// Never attached to a window: give it the desktop helper's viewport.
			web.measure(View.MeasureSpec.makeMeasureSpec(900, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(700, View.MeasureSpec.EXACTLY))
			web.layout(0, 0, 900, 700)
			web.onResume()
			web.resumeTimers()
			web.addJavascriptInterface(Reporter(), "__lhDemo")
			if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
				WebViewCompat.addDocumentStartJavaScript(web, ERROR_HOOK, setOf("*"))
			}
			web.webChromeClient = object : WebChromeClient() {
				override fun onConsoleMessage(message: ConsoleMessage): Boolean {
					// Uncaught exceptions also arrive here; the error hook already recorded them.
					if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR && !message.message().startsWith("Uncaught")) {
						synchronized(this@Session) { consoleErrors.add(message.message()) }
					}
					return true
				}
			}
			web.webViewClient = object : WebViewClient() {
				override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
					val scheme = request.url.scheme?.lowercase()
					if (scheme in ALLOWED_SCHEMES) return null
					synchronized(this@Session) { failedRequests.add("${request.url} (net::ERR_ACCESS_DENIED)") }
					return WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0)))
				}

				override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
					// The demo document stays put, as it does behind the desktop request filter.
					return request.url.scheme?.lowercase() !in ALLOWED_SCHEMES
				}

				override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
					synchronized(this@Session) { failedRequests.add("${request.url} (${error.description})") }
				}

				override fun onPageFinished(view: WebView, url: String?) {
					loaded.countDown()
				}
			}
			return web
		}

		inner class Reporter {
			@JavascriptInterface
			fun pageError(message: String) {
				synchronized(this@Session) { pageErrors.add(message) }
			}

			@JavascriptInterface
			fun probe(json: String) {
				probeOutcome = runCatching { JSONTokener(json).nextValue() as JSONObject }.getOrNull()
				probed.countDown()
			}
		}
	}

	private companion object {
		val ALLOWED_SCHEMES = setOf("http", "https", "data", "blob", "about")

		const val ERROR_HOOK = """
			(function () {
				if (typeof __lhDemo === "undefined") return;
				var text = function (value) { return String(value && value.message || value); };
				window.addEventListener("error", function (event) {
					if (event.error !== undefined || event.message) __lhDemo.pageError(text(event.error !== undefined && event.error !== null ? event.error : event.message));
				});
				window.addEventListener("unhandledrejection", function (event) { __lhDemo.pageError(text(event.reason)); });
			})();
		"""
	}
}
