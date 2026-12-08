# Hosting

LearnHarness can run on a server and be used from a browser: Safari on an iPad or a Mac, or any other current browser. The server is the same one the desktop and Android apps run. Your chats, graph, settings and keys are stored on the server's disk, and you sign in with a password.

This is **single-owner hosting**. There is one password and no accounts: everyone who signs in is the same user, with the same data, the same saved keys and the same spending. Do not share the password with someone you would not hand your API keys to. Per-user isolation is not implemented.

This page covers deploying, signing in, the Home Screen app, how hosted mode differs from desktop, and how access is protected.

## Deploy

The repository contains a `Dockerfile` and a [Render](https://render.com) blueprint (`render.yaml`). Any host that runs a container with a persistent disk and terminates HTTPS in front of it works the same way.

### 1. Make the password hash

The server never sees your password in its configuration, only a hash of it. On your own computer, in a checkout of this repository (Node is the only requirement):

```bash
node scripts/hash-password.mjs
```

Type the password at the hidden prompt, twice. The script prints one line starting with `scrypt$`. That line is the value of `LH_HOSTED_PASSWORD_HASH`. The password is the only thing between the Internet and your keys, so make it long; a passphrase from a password manager is a good choice.

To change the password later, make a new hash, replace the variable and restart the service. Browsers that are already signed in stay signed in; see [Signing out](#signing-in-and-out) to end them.

### 2. Create the service

On Render: **New → Blueprint**, pick your fork of this repository, and paste the hash when asked for `LH_HOSTED_PASSWORD_HASH`. The blueprint creates:

- a web service built from the `Dockerfile`;
- a 5 GB persistent disk mounted at `/var/lib/learnharness`;
- a health check on `/api/health`.

A persistent disk needs a paid instance type. The blueprint asks for the smallest one. Checking interactive demos starts Chromium on the server; if demos fail to verify there, choose a larger instance.

On another host, build the image and run it with the same pieces:

```bash
docker build -t learnharness .
docker run -d --name learnharness -p 10000:10000 \
  -v learnharness-data:/var/lib/learnharness \
  -e LH_HOSTED_PASSWORD_HASH='scrypt$…' \
  -e LH_ALLOWED_HOSTS=learn.example.com \
  learnharness
```

Use single quotes around the hash: it contains `$`.

### 3. Tell the server its name

The server only answers requests addressed to a host name it expects. This stops other websites from reaching it under a name of their own.

- On Render, the service's `….onrender.com` name is accepted automatically.
- For a custom domain, or on any other host, set `LH_ALLOWED_HOSTS` to the name people type, without scheme or port: `learn.example.com`. Separate several names with commas.

A request under any other name gets `403` with a message naming `LH_ALLOWED_HOSTS`.

### 4. HTTPS is required

The session cookie is marked `Secure`, so a browser only sends it over HTTPS. Over plain HTTP you can load the sign-in page but never stay signed in. Render terminates HTTPS for you. On your own host, put the container behind a reverse proxy that does, and do not publish port 10000 directly.

The server expects exactly one proxy in front of it. It reads the last entry of `X-Forwarded-For`, the one that proxy adds, to slow down password guessing per address.

### Configuration

| Variable | Purpose |
| --- | --- |
| `LH_HOSTED_PASSWORD_HASH` | Turns hosted mode on. Output of `scripts/hash-password.mjs`. Required. |
| `LH_ALLOWED_HOSTS` | Host names the server answers to, comma-separated. Required unless the name is Render's own. |
| `RENDER_EXTERNAL_HOSTNAME` | Set by Render. Accepted as a host name without listing it. |
| `LH_DATA_DIR` | Chats, graph, settings, plugins. The image sets `/var/lib/learnharness/data`. |
| `LH_AUTH_FILE` | Saved API keys. The image sets `/var/lib/learnharness/auth.json`. Subscription credentials and the session key (`hosted-session.json`) are kept beside it. |
| `HOME` | The agent's file tools start here, and uploads go to `Attachments` inside it. The image sets `/var/lib/learnharness/home`. |
| `CHROME_PATH` | The browser that checks interactive demos. The image installs Chromium and sets this. |
| `PORT` | The port the server listens on. The image sets `10000`; Render overrides it as needed. |

Everything under `/var/lib/learnharness` must be on the persistent disk. Without it, every deploy starts with an empty app and signs you out.

The container starts as root only to give a freshly mounted disk to the unprivileged `node` user, then runs the server as that user.

## Signing in and out

Open the service's address. Every page leads to the sign-in page until you enter the password; after signing in you return to the page you asked for. A session lasts 30 days in that browser and survives restarts and redeploys.

**Settings → General → Sign out** ends the session in that browser. Other browsers where you signed in stay signed in. To sign every browser out at once, for example after losing a device, delete `hosted-session.json` on the disk (beside `auth.json`). The next sign-in creates a new one.

Wrong passwords are slowed down: after five in a row from one address the wait doubles with each further attempt, up to 15 minutes, and many wrong attempts from different addresses make everyone wait up to a minute. The counters are in memory and start again when the server restarts.

## Add to Home Screen

In Safari on iPad or iPhone, open the app and tap **Share → Add to Home Screen**. In Safari on a Mac, use **File → Add to Dock**. The app then opens in its own window without browser chrome, with the LearnHarness icon.

- The Home Screen app keeps its own cookies, separate from Safari. Sign in once more inside it.
- It is not an offline app. There is no service worker; without a connection to the server nothing loads.
- Pinch-zoom works as in the browser.

## Differences from desktop

| Area | Hosted |
| --- | --- |
| Model connections | API keys and custom endpoints work as on desktop. Keys are saved on the server. |
| Claude Code CLI | Not available: there is no signed-in CLI on the server. Its settings block is hidden. |
| ChatGPT subscription | Not available: its sign-in returns to a listener on the server's own `127.0.0.1`, which your browser cannot reach. The connection is hidden. GitHub Copilot and Grok sign in with a device code and are still offered. |
| Attachments | The paperclip opens the browser's file picker, and files can be dropped on the content area. Each file is **uploaded** (25 MB at most) and stored under `Attachments` in the server's home folder; the stored copy's path goes into the message. Later edits to the original are not seen. Folders cannot be attached. |
| Agent file tools | Read the server's filesystem, starting at its home folder, which contains `Attachments`. They cannot read your device. To confine them, turn on **Settings → Agent → Tools → File access** and allow only the `Attachments` folder. |
| Notes import | Works as in any browser. |
| Interactive demos | Checked in Chromium on the server. |
| Coding questions | Tests that run with `node` or `sh` work. `python3` and compilers are not in the image, so those tests report "Could not run tests". |
| Updates | Redeploy from a newer commit. There is no in-app updater. |

Uploaded attachments are never deleted automatically. Remove old ones from `/var/lib/learnharness/home/Attachments` when the disk fills.

## How access is protected

- **Every page and API route needs a session**, checked before the request reaches the app. The exceptions carry no learner data: the sign-in page and its sign-in/sign-out calls, the icons, the web manifest, fonts, the app's compiled static files, and `/api/health`.
- **The session** is a cookie (`HttpOnly`, `Secure`, `SameSite=Lax`) signed with a key the server generates on first sign-in and stores in `hosted-session.json`, readable only by the server's user. Signing out records that session as ended, so a copied cookie stops working too.
- **Writes must come from the app's own origin.** A page on another website cannot make your browser change anything, signed in or not.
- **`/api/sync/…`** is the one part of the API that does not use the owner session: each request there is checked against a device token by the sync routes themselves. The host-name check still applies.
- **The password** is stored only as a salted scrypt hash, in the environment. It is compared in constant time.

What this does not do: there is no second factor, no audit log, and no rate limit on anything but sign-in. Whoever has the password can read everything, spend on your keys and replace them. Treat the address as private where you can, and prefer a host that lets you restrict who can reach it.

## Running hosted mode locally

Hosted mode is only a configuration of the ordinary server, so it can be tried from a checkout:

```bash
npm run build && node scripts/build-server.mjs
cd .next/standalone
LH_HOSTED_PASSWORD_HASH='scrypt$…' LH_DATA_DIR=/tmp/lh-data LH_AUTH_FILE=/tmp/lh-auth/auth.json \
  PORT=3000 node server.js
```

The cookie is `Secure`. Chromium-based browsers accept it on `http://localhost`; Safari does not, so use HTTPS to test there.
