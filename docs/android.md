# Android

LearnHarness runs on Android as a self-contained app: the same server and UI as the desktop app, on the device, with your chats, graph, settings and keys stored in the app's private storage. Nothing is hosted elsewhere.

This page covers installing, building, how the app is put together, and where it differs from desktop.

## Install

There is no store listing. Download `learnharness-android-<version>.apk` from the newest **Android** release of [biosphobia/learnharnessX](https://github.com/biosphobia/learnharnessX/releases), copy it to the device and open it. Android asks you to allow installing from that source. After that the app [updates itself](#updates).

CI also builds a debug-signed APK on every pull request and push to `main` (the **learnharness-android-arm64-debug** artifact of the workflow run). It is for testing and does not update itself.

Requirements: Android 8.0 or newer on a 64-bit ARM device (`arm64-v8a`), with a current Android System WebView.

The first launch unpacks the server and takes noticeably longer than later ones. A notification is shown while the app is running; see [Background work](#background-work).

A debug APK is signed with a per-machine debug key. Android refuses to replace an installed app with one signed by a different key, so moving between a debug build and a release, or between debug builds from different machines, means uninstalling first, which also removes the app's data.

## Differences from desktop

| Area | Android |
| --- | --- |
| Model connections | API keys, custom endpoints and subscription sign-in work. Sign-in opens in your browser and returns to the app. |
| Claude Code CLI | Not available: the CLI cannot be installed on Android. Its settings block is hidden. |
| Attachments | The paperclip opens the system file picker. Picked files (or a picked folder) are **copied** into the app's `Attachments` folder and the copy's path goes into the message. Later edits to the original are not seen. |
| Agent file tools | Rooted at the app's own home folder, which contains `Attachments`. The agent cannot read the rest of the device. |
| Notes import | Works. **Folder** uses Android's folder picker. |
| Interactive demos | Checked in a hidden WebView instead of the desktop browser helper. |
| Coding questions | Tests that run with `node` or `sh` work. `python3` and compilers are not on the device, so those tests report "Could not run tests". |
| Exports and downloads | Saved to the device's **Downloads** folder. |
| Updates | The app updates itself from this repository's Android releases; see [Updates](#updates). |
| Sync | Settings → Sync links the app to a hosted server. Synced copies of files attached on other devices go to `Attachments/Synced`. See [Sync](sync.md). |
| Community plugins folder | Lives in app storage; there is no "Open plugins folder" button. |
| Keyboard | On a touch screen, Enter inserts a new line and the Send button submits. With a hardware keyboard and a mouse the desktop rule applies. |
| Context menus | Long-press a session, folder or graph node. "Move to…" in those menus replaces drag and drop. |

The phone layout applies below 640 px of width; wider screens (tablets, landscape) use the desktop layout with the touch affordances.

## Updates

A release build checks for a newer Android release when it starts and every 24 hours while it runs. **Settings → General** shows the version, a **Check for updates** button and the **Automatic updates** toggle, as on desktop.

What happens depends on what changed in the release:

- **Only the server and UI changed** (almost every release). The new server files are downloaded and unpacked in the background while you keep working. A **Restart** banner appears when they are ready; otherwise they take over the next time the app starts. Nothing else is asked. If the new version cannot start, the app returns to the one it was running and does not fetch that release again.
- **The Android shell or the bundled Node runtime changed.** The new APK is downloaded and Android's install confirmation is shown, once per app start; the **Restart** banner and Settings show it again. The first time, Android also asks you to allow LearnHarness to install apps. Android does not let a sideloaded app replace itself without that confirmation.

A restart for an update stops the server, so a running agent turn is interrupted and recovered the same way it is after any restart.

Updates are trusted by signature, not by where they come from. Every release carries a manifest signed with the key that signs the APK, and the app checks it against the certificate it was itself installed with. An update that is unsigned, signed with another key, not newer than what is running, or that does not match the manifest's hash and size is discarded. Debug builds have no updater.

## Background work

Agent turns and background jobs are owned by the server, not the page. A foreground service keeps the server alive while the app is in the background, so a lesson step or research job continues when you switch apps. The notification's **Stop** action, or swiping the app away from recents, stops the server; unfinished work is recovered on the next start the same way it is after a desktop restart.

Android may still stop a background app's child processes under memory or battery pressure, and some vendors do so aggressively. If long background jobs are interrupted, exempt LearnHarness from battery optimization in the system settings.

## Build

```bash
npm ci
npm run plugins:setup
npm run android:build              # arm64 debug APK for devices
npm run android:build -- --emulator   # x86_64 debug APK for emulators
```

Prerequisites: Node (the version CI uses), JDK 17 or newer, the Android SDK with `ANDROID_HOME` set (or `android/local.properties` containing `sdk.dir=…`), and `ar`, `tar`, `zip` and `patchelf` on `PATH` (Debian/Ubuntu: `apt-get install binutils tar xz-utils zip patchelf`). The build has been run on Linux only.

The APK is written to `android/app/build/outputs/apk/<arm64|x86_64>/debug/`.

`--skip-server` reuses an existing `.next/standalone` when only the shell changed.

## Releasing

Releases are signed with one long-lived key. Whoever holds it can publish updates that every installed app accepts, and if it is lost no update can ever be installed over the existing apps. Create it once, keep a backup somewhere safe, and never commit it:

```bash
keytool -genkeypair -v -keystore learnharness-android.p12 -storetype PKCS12 \
  -alias learnharness -keyalg RSA -keysize 3072 -validity 10000 \
  -dname "CN=LearnHarness Android"
```

`keytool` asks for a password; a PKCS#12 keystore uses the same one for the store and the key. Add four **Actions secrets** to the repository (Settings → Secrets and variables → Actions):

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Output of `base64 -w0 learnharness-android.p12` |
| `ANDROID_KEYSTORE_PASSWORD` | The password you chose |
| `ANDROID_KEY_ALIAS` | `learnharness` |
| `ANDROID_KEY_PASSWORD` | The same password |

To publish version `X.Y.Z`:

1. Set `"version": "X.Y.Z"` in `package.json` (higher than the last Android release) and commit.
2. Push the tag `android-vX.Y.Z` on that commit.

[`android-release.yml`](../.github/workflows/android-release.yml) builds and signs the APK, assembles the update files and publishes the release at once. Installed apps pick it up at their next start. Desktop releases (`v*` tags) are separate and unaffected.

A release holds four files: the APK, `server-X.Y.Z.zip` (the server payload inside that APK), `android-update.json` (version, version code, shell fingerprint, and the hash and size of the other two) and `android-update.json.sig`. The shell fingerprint is a hash over the Gradle project, the app's sources and resources and the pinned Node runtime ([`shell-fingerprint.mjs`](../scripts/android/shell-fingerprint.mjs)); an installed app whose fingerprint equals the release's needs only the payload.

The same build runs locally with the four `LH_ANDROID_KEYSTORE`, `LH_ANDROID_KEYSTORE_PASSWORD`, `LH_ANDROID_KEY_ALIAS` and `LH_ANDROID_KEY_PASSWORD` environment variables set (`LH_ANDROID_KEYSTORE` is the keystore's path): `npm run android:build -- --release` writes the release files to `android/app/build/update/`.

To exercise the updater without publishing, build a debug APK with `LH_ANDROID_UPDATE_FEED` set to a feed URL of your own (the GitHub "list releases" JSON shape; plain HTTP is accepted for `127.0.0.1` only) and sign the test manifest with the debug keystore.

The x86_64 build exists for emulator testing. Use an emulator with hardware acceleration: without it the first page render takes many minutes and Android System WebView's renderer crashes on any page, so only the shell, server start and updater can be exercised. The PDF canvas and SVG renderer publish no Android x86_64 binaries, so PDF page rendering and visual checks fail there; everything else runs.

## How it is put together

```mermaid
flowchart LR
    SHELL[Kotlin shell] -->|spawns on 127.0.0.1| SERVER[Next standalone server on bundled Node]
    SHELL --> WEBVIEW[WebView]
    WEBVIEW -->|HTTP + secret cookie| SERVER
    WEBVIEW -->|window.lh messages| SHELL
    SERVER -->|demo checks| BRIDGE[Shell loopback bridge]
```

- **Shell** (`android/app/src/main/kotlin/`): `ServerRuntime` unpacks the server asset once per build, starts it as a child process and waits for it to answer; `Updater` checks, verifies and stages updates and tells `ServerRuntime` which payload to run; `ServerService` is the foreground service; `MainActivity` hosts the WebView and performs the host duties Electron performs on desktop.
- **Node runtime** (`scripts/android/prepare-node-runtime.mjs`): Android runs executables only from an app's native library directory. The script takes the Termux build of Node and its shared libraries, pinned by SHA-256 in `android/node-runtime.lock.json`, renames the libraries to collision-free `liblh_*.so` names with `patchelf`, and ships Node itself as `libnode.so`. `--update-lock` refreshes the pins from the Termux index; review the version changes before committing.
- **Server payload** (`scripts/android/build-payload.mjs`): the curated standalone server that desktop also ships, with the build machine's native modules replaced by their Android builds, zipped as an app asset.
- **Host bridge** (`android/app/src/main/assets/host-bridge.js`): injected into the app origin's main frame at document start. It is this platform's `window.lh`, the counterpart of `electron/preload.cjs`.

### API protection

The server listens on loopback, where any app on the device can connect. On desktop the Electron shell adds a secret header to the window's API requests; a WebView cannot do that. In Android host mode (`LH_ANDROID_HOST=1`) the shell instead stores a per-launch secret as an `HttpOnly`, `SameSite=Strict` cookie for the app origin, and [`desktop-access.ts`](../src/server/desktop-access.ts) refuses any `/api` request without it. The browser-mode cross-site write check still applies on top. The shell's own loopback bridge (demo checks) requires a second per-launch secret.

As on desktop, this is a boundary against other local apps and web pages, not user authentication.

### Data location

App-private storage (`/data/data/ai.learnharness.android/files/`): `data/` (chats, jobs, graph, settings, plugins), `auth.json`, subscription credential files and the sync token (`sync-device.json`), `home/Attachments/`, `logs/server.log`, and the unpacked server under `server/`. Uninstalling the app deletes all of it. Backups are disabled so keys are not copied off the device.

## Troubleshooting

- **"LearnHarness could not start"** shows the end of the server log with **Copy log** and **Try again**.
- **Blank or broken page** on an old device usually means an outdated Android System WebView; update it from the Play Store.
- **Dictation does nothing**: allow the microphone permission for LearnHarness in system settings.
