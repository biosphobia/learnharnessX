# Sync

Sync keeps your sessions, knowledge graph, preferences and attached files the same on a hosted LearnHarness server and on your devices (the Android app, the desktop app, or a local browser install). The rule it is built around: **nothing you have is lost** by updating the app, by linking a device, or by any sync. When two sides disagree, both versions are kept.

## Linking a device

The hosted server is the **hub**. Every other install is a **device**. Devices talk only to the hub, never to each other.

1. On the device open **Settings → Sync**.
2. Enter the server address, the owner password, and a name for the device.
3. Choose **Link**.

The password is used once and is not stored on the device. The hub gives the device its own token, which the device keeps in `sync-device.json` beside its key file (mode 0600), outside the synced data. The hub stores only a hash of it.

The address must be `https://`, except for `localhost` and `127.0.0.1`. The hub refuses further link attempts for ten minutes after five wrong passwords.

On the hub, **Settings → Sync** lists the linked devices with their last sync time. **Revoke** ends a device's access. A revoked device keeps all its data and shows a sync problem until you unlink it and link it again.

**Unlink** on the device stops syncing. Nothing is removed on either side.

### The safety copy

Before a device's first sync, it copies its data folder to `data/sync/snapshots/`. The copy leaves out debug logs, plugins and plugin data. If there is not enough free disk space for the copy, linking is refused and nothing changes.

The copy stays until you delete it in **Settings → Sync → Safety copies**. **Restore** puts the device's data back to that moment. It first takes another copy of the current data, and it unlinks the device so the restored data is not merged again without you asking.

### The first sync merges

Linking never replaces one side with the other. Items that exist on one side are copied to the other. Items that are identical on both are left alone. Items with the same id but different content are treated as a conflict (below).

## When it syncs

A linked device syncs:

- when the app starts and when its window returns to the foreground,
- about four seconds after a local change,
- when the hub reports a change (the device asks every 30 seconds),
- every three minutes while open,
- when you choose **Sync now**.

Changes made offline sync when the connection returns. The sidebar shows **Synced**, **Syncing…**, **Offline** or **Sync problem**.

A session with a turn in progress (or being compacted) is left alone on both sides. It is neither uploaded nor overwritten until the turn has finished, and it syncs at the next run.

## What syncs

| Synced | Not synced |
| --- | --- |
| Sessions (`chats/`) with their boards (`boards/`) | Provider API keys (`auth.json`) and subscription sign-ins |
| The knowledge graph: propositions, chains, checkpoints, coverage, sources, source folders, layout, render preferences | Plugins and plugin data (`plugins/`, `core-plugin-data/`, `plugins-state.json`) |
| Preferences (the keys listed below) | Background jobs (`jobs/`) and debug logs |
| Prompt overrides (`prompts/`) and themes (`themes/`) | Device-specific settings (below) and interface state kept in the browser |
| Attached files referenced by synced sessions and sources | The device token and the safety copies |

### Settings

| `settings.json` | |
| --- | --- |
| `dictation`, `agent.tools`, `agent.graphTools`, `agent.prompts`, `appearance`, `graph`, `compaction` | Synced, merged key by key |
| `general.autoUpdate`, `claudeCode`, `models`, `customProvider`, `agent.models`, `agent.workerRequestConcurrency`, `agent.search`, `agent.fileAccess`, `version`, and any key this version does not know | Stay on the device |

Model choices stay per device because they depend on which keys and sign-ins that device has. File access holds folder paths, which differ per device.

### Attached files

Messages are never rewritten. A message keeps the path the file had on the device where it was attached. On another device the file is stored under `Attachments/Synced/` followed by the original path, for example `/home/ana/notes/ch1.pdf` becomes `Attachments/Synced/home/ana/notes/ch1.pdf`. When the tutor opens the original path and nothing exists there, the file tools use the synced copy. The copy passes the same access checks as any other file, so sync does not let the tutor read anything it could not read before. If you have limited the tutor to chosen folders, add the `Synced` folder to them.

A file is uploaded when a synced session's message or a source refers to it, and when it is inside the attachments folder or in a place the tutor may already read under your file-access settings. Folders are uploaded only from inside the attachments folder, up to 2,000 files.

Files larger than 25 MB are not uploaded. Settings → Sync shows a "not synced: too large" note naming the file. The server operator can change the limit with `LH_SYNC_MAX_ATTACHMENT_MB`.

## Conflicts

Sync compares content, not clocks. Each side remembers the content hash of every item as of the last sync, so it can tell which side changed.

**A session changed in two places.** Both versions are kept. The version that reaches the hub last keeps the session's place and id. The other becomes a new session named `<title> (from <device name>)`, with its own copy of the board. A version edited in the hosted web app is named `(from Web)`.

**The knowledge graph.** Proposition, chain, checkpoint and coverage records are merged entry by entry: every entry from both sides is kept, in one order that all devices agree on. Sources, source folders and render preferences are merged per item. Where the same item was changed in two places, the version that reaches the hub last is used and the other goes to recovery. Node positions are merged per node; for a node moved in two places the more recently saved layout is used. Positions can be rebuilt, so the other is not kept.

**Preferences, prompt overrides, themes.** Preferences merge key by key; prompt overrides and themes merge file by file. For the same key or file changed in two places, the version that reaches the hub last is used and the other goes to recovery.

A device's clock being wrong changes none of this.

## Deletions

Deleting a session, a source, a theme, a prompt override, or graph entries deletes it on the hub and on every device. The hub keeps the deleted item for 30 days in **Settings → Sync → Recovery**, where **Restore** brings it back everywhere.

If another device changed the item after the deletion, or before it learned of the deletion, the changed version is kept and the deletion does not apply to it.

A deleted graph entry stays deleted when another device adds entries at the same time, and those additions are kept.

Only a deletion you made in the app deletes anything elsewhere. A file that is simply missing, for example after a restore from a backup, is fetched again from the other side.

## Updating the app

An update adds new files beside your data and changes nothing that exists. A session file is rewritten only when the session really changes. Starting an updated app without linking writes no sync files.

If the app and the server are different versions with different data formats, sync stops with a message and changes nothing until both are updated.

## Limits

- One hub per device. To move to another server, unlink first.
- The hub must be reachable; devices do not sync directly with each other.
- A session being worked on in two places at the same moment produces two sessions, not one merged conversation.
- A download interrupted partway starts again from the beginning. Uploads resume.
- If two devices attach different files at exactly the same path, each device keeps reading its own.
- Recovery keeps content for 30 days. The safety copy is kept until you delete it.

## How it works

The code is in [`src/server/sync/`](../src/server/sync/).

| File | Role |
| --- | --- |
| `merge.ts` | Pure rules: content hashes, the three-way decision per item, entry-wise ledger merge, per-key JSON merge, the settings split, the attachment path mapping |
| `replica.ts` | One data folder as sync sees it: hashing, atomic writes that re-check the content they replace, the deletion trash |
| `hub.ts`, `hub-http.ts` | The hub: device tokens, manifest, chunked uploads, compare-and-swap commits, tombstones, recovery |
| `device.ts` | The device: linking, the sync run, pull/push/keep-both, snapshots |
| `snapshot.ts` | Safety copies |
| `runtime.ts`, `control.ts` | Wiring to the running server, the schedule, and the Settings routes |

The hub holds no separate copy of your data: it serves and updates its own live data folder. A device reads the hub's manifest (hashes only), decides per item from three hashes (local, hub, and the base recorded at the last sync), and merges on the device. It uploads results as gzip chunks of at most 4 MB to a staging area, then commits each with the hub hash it expects. The hub checks and writes in one synchronous step. If the hub's content changed in the meantime the commit is refused and the device reads the manifest again. The base is recorded only after both sides hold the content, so a sync interrupted at any point can be run again safely.

Deletions are recognised through one seam in the stores, [`deletion-hook.ts`](../src/store/deletion-hook.ts): just before a store deletes something, sync keeps a copy in `data/sync/trash/`. That copy is the evidence that the absence was intended.

Files sync adds:

| Where | Files |
| --- | --- |
| Device, beside `auth.json` | `sync-device.json` — hub address, device id and token |
| Device data folder | `sync/state.json` (base hashes), `sync/base/` (merge bases for JSON files), `sync/trash/`, `sync/snapshots/`, `sync/tmp/` |
| Hub data folder | `sync/hub.json` (devices, tombstones, attachment index), `sync/staging/`, `sync/recovery/`, `sync/trash/`, `sync/tmp/` |
| Either | `attachments/Synced/` under the attachments folder |

Device routes on the hub, `/api/sync/**`, authenticate with the device token (or the password, for `link`). The Settings pages use `/api/sync-control`, behind the app's normal API protection.
