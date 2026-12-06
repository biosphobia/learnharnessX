/*
 * Injected by the Android shell at document start, into the app origin's
 * main frame only. It is this platform's counterpart of electron/preload.cjs:
 * the page's entire access to the host. `__lhHost` is a WebView message
 * port restricted to the app origin, so sandboxed demo frames never see it.
 *
 * Messages are JSON: { id?, op, ...args } → { id, ok, value | error }.
 */
(function () {
	"use strict";
	if (window.lh || typeof __lhHost === "undefined" || window.top !== window) return;

	var pending = new Map();
	var updateListeners = new Set();
	var nextId = 1;
	__lhHost.onmessage = function (event) {
		var message;
		try { message = JSON.parse(event.data); } catch (_) { return; }
		if (message.push === "update-status") {
			updateListeners.forEach(function (listener) { try { listener(message.state); } catch (_) { /* a listener's own error */ } });
			return;
		}
		var entry = pending.get(message.id);
		if (!entry) return;
		pending.delete(message.id);
		if (message.ok) entry.resolve(message.value);
		else entry.reject(new Error(message.error || "The app could not complete that."));
	};
	function call(op, args) {
		return new Promise(function (resolve, reject) {
			var id = nextId++;
			pending.set(id, { resolve: resolve, reject: reject });
			__lhHost.postMessage(JSON.stringify(Object.assign({ id: id, op: op }, args)));
		});
	}
	function send(op, args) {
		__lhHost.postMessage(JSON.stringify(Object.assign({ op: op }, args)));
	}

	window.lh = {
		platform: "android",
		expandWindow: function () {},
		subscriptionTransport: "web",
		openSubscriptionBrowser: function (action) {
			return call("subscriptionBrowser", { action: String(action) }).then(function () {});
		},
		setAppearance: function (appearance) {
			send("appearance", { mode: String(appearance && appearance.mode), background: String(appearance && appearance.background) });
		},
		/** Android only: system picker → copies into the app's Attachments
		 *  folder → absolute paths. kind: "files" | "folder". */
		pickAttachments: function (kind) {
			return call("pickAttachments", { kind: kind === "folder" ? "folder" : "files" });
		},
		/** Android only: folder picker for notes import. Resolves to
		 *  [{ name, relativePath, type, data (base64) }]. */
		pickNotesFolder: function () {
			return call("pickNotesFolder", {});
		},
		// The auto-update channel, with the desktop preload's contract.
		onUpdateStatus: function (listener) {
			updateListeners.add(listener);
			send("updateSubscribe", {});
			return function () { updateListeners.delete(listener); };
		},
		getUpdateState: function () {
			return call("updateState", {});
		},
		checkForUpdates: function () {
			return call("updateCheck", {}).then(function () {});
		},
		installUpdate: function () {
			send("updateInstall", {});
		},
	};

	// ── Links that leave the app open in the browser ────────────────────────
	var EXTERNAL = /^(https?:|mailto:)/i;
	function isExternal(url) {
		try {
			var parsed = new URL(url, location.href);
			return EXTERNAL.test(parsed.protocol) && parsed.origin !== location.origin;
		} catch (_) { return false; }
	}
	window.open = function (url) {
		if (url && isExternal(url)) send("openExternal", { url: new URL(url, location.href).href });
		return null;
	};

	// ── Downloads: a WebView has no download UI and cannot name blob URLs ───
	function dispositionName(header) {
		if (!header) return "";
		var star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
		if (star) { try { return decodeURIComponent(star[1]); } catch (_) { /* fall through */ } }
		var plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
		return plain ? plain[1] : "";
	}
	function save(href, suggested) {
		// fetch() resolves a blob: URL when the request is created, so this
		// still works when the caller revokes the URL right after click().
		return fetch(href, { credentials: "same-origin" }).then(function (response) {
			if (!response.ok) throw new Error("HTTP " + response.status);
			var name = suggested || dispositionName(response.headers.get("content-disposition"));
			if (!name) {
				try { name = decodeURIComponent(new URL(href, location.href).pathname.split("/").pop() || ""); } catch (_) { name = ""; }
			}
			return response.blob().then(function (blob) {
				return new Promise(function (resolve, reject) {
					var reader = new FileReader();
					reader.onerror = function () { reject(reader.error); };
					reader.onload = function () {
						var text = String(reader.result);
						resolve(call("saveFile", { name: name || "download", mime: blob.type || "application/octet-stream", data: text.slice(text.indexOf(",") + 1) }));
					};
					reader.readAsDataURL(blob);
				});
			});
		}).catch(function (error) {
			send("saveFailed", { name: suggested || "file", reason: String(error && error.message || error) });
		});
	}
	function downloadable(anchor) {
		if (!anchor || !anchor.hasAttribute("download") || !anchor.href) return false;
		try {
			var parsed = new URL(anchor.href, location.href);
			return parsed.protocol === "blob:" || parsed.protocol === "data:" || parsed.origin === location.origin;
		} catch (_) { return false; }
	}
	var nativeClick = HTMLAnchorElement.prototype.click;
	HTMLAnchorElement.prototype.click = function () {
		if (downloadable(this)) { save(this.href, this.getAttribute("download")); return; }
		if (this.href && isExternal(this.href)) { send("openExternal", { url: this.href }); return; }
		return nativeClick.call(this);
	};
	document.addEventListener("click", function (event) {
		if (event.defaultPrevented || !(event.target instanceof Element)) return;
		var anchor = event.target.closest("a[href]");
		if (!anchor) return;
		if (downloadable(anchor)) {
			event.preventDefault();
			save(anchor.href, anchor.getAttribute("download"));
		} else if (isExternal(anchor.href)) {
			event.preventDefault();
			send("openExternal", { url: anchor.href });
		}
	}, false);
})();
