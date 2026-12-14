# Drawing Pad

A trusted-local Core LearnHarness plugin: one handwriting board per session, opened
beside the session, with ink attached to an answer only when the learner says so.
It uses the public [session panes, attach controls and session boards](../../docs/plugin-session-extension-contract.md#10-session-panes),
[scoped action shortcuts](../../docs/plugin-authoring.md#action-shortcuts) and
learner-submission interception APIs. A version number alone does not establish
capabilities; use host documentation/types matching the target app.

## Core plugin and source reference

Drawing Pad is on by default in browsers and the desktop app; turn it off or on in
**Settings → Core plugins** (an explicit choice is kept). It is not offered inside the
Android app: the server does not list or load it there and the window hides it, while
saved boards and preferences are left untouched. The app supplies and updates its code;
writable preferences live under `<learning data>/core-plugin-data/drawing-pad/`.
This source project is reference material, not an installable Community copy.
`drawing-pad` is a reserved Core ID even when disabled, unavailable or missing. A
Community fork needs its own manifest/folder ID. Do not install this build into a
Community `plugins/drawing-pad/` folder.

## The board

- **Draw** in a teaching or practice top bar opens the session's board as a pane
  beside the session: side by side in a wide window, stacked in a tall one, with a
  draggable divider and a full-page toggle; a phone-width window shows it as a sheet.
  The session stays readable and scrollable while you write. The pane, divider and
  its two buttons are the host's (`ctx.ui.openSessionPanel`).
- The board is an infinite canvas. A pen or mouse writes; one finger pans and two
  fingers pinch to zoom; the wheel zooms about the pointer; a middle or right mouse
  drag pans. **Draw with a finger** makes one finger write instead (two still pan and
  zoom), for touch screens without a pen. **Reset view** returns to 100% at the origin.
- Palm rejection: while a pen is down, and for 350 ms after it lifts, touches are
  ignored. Until a real pen has been seen, a lone contact of at most 14 px is treated
  as a stylus tip. In Safari an Apple Pencil arrives first as a Touch with
  `touchType === "stylus"`; the stroke starts there immediately and is handed to the
  pen pointer if one follows within 200 ms. Safari's `gesture*` events are cancelled on
  the board, and `touch-action: none` applies to the board canvas only.
- Ink is drawn incrementally as coalesced pointer samples arrive, on a low-latency
  (`desynchronized`) canvas, with the same curves and widths the finished stroke has.
  Pen pressure modulates width from 0.4× to 1.6× of the chosen size; mouse and finger
  ink has constant width.
- Tools: pen, whole-stroke eraser, select, and square/triangle/circle shapes. Four
  colours (the configurable main ink plus red, blue and green) and four widths
  (2, 4, 7, 12). Select drags a marquee, then moves, scales, rotates or deletes the
  selection; a single square or triangle can be reshaped corner by corner.
- **Undo** and **Redo** (50 steps) are in the toolbar; while focus is on the board the
  shortcuts `Mod+Z` / `Mod+Shift+Z` apply, `Mod+Shift+E` toggles pen/eraser and
  `Delete` removes the selection. `Mod+Shift+D` toggles the pane. Session text fields
  keep their own native undo.

## Saving

The board is saved by the host (`ctx.boards`) as `<learning data>/boards/<sessionId>.json`,
one file per session, written atomically and deleted with the session. It is not part
of the session record. The format (`version`, `updatedAt`, `strokes`) is documented in
[the board reference](../../docs/plugin-api/boards.md): each stroke is an id, an ink
slot, a width and one flat `[x, y, pressure, …]` list with coordinates rounded to a
tenth of a board unit and pressure to a hundredth. `updatedAt` changes only when the
strokes change.

Saves are debounced (0.8 s), never start while the pen is down, and are flushed when
the pane closes and on `visibilitychange`/`pagehide`. A page that goes away with unsaved
ink also journals the board in `localStorage`; the journal is adopted on the next open
only if the saved board is still the one that page had read, otherwise the saved board
wins. Two windows on one session are last-write-wins. Pan and zoom are per window and
are not saved. A board file that cannot be read, or that has a newer format version, is
reported in the pane and never overwritten.

## Attaching ink

Nothing on the board is sent unless the learner attaches it. **Attach board** appears at
each free-text learner field: the composer, text answers, the thinking and
reading-thinking fields of built-in questions, practice thinking, and plugin question
and problem fields.

- **New ink since last submission** attaches everything written since the learner's last
  accepted submission in that session. It is resolved when the submission is sent, so
  ink written after attaching is included. Only the new strokes are drawn, cropped to
  them with a margin.
- **Select area…** opens the board if needed and takes one dragged rectangle; exactly
  that area is attached, with every stroke that has ink inside it, including strokes
  only partly inside and ink that was already sent.
- A thumbnail shows what will be sent and has a remove button. The image is a PNG in
  the current theme's colours on an opaque board background. **Image scale** (default
  50%) sets its resolution, 100% being 4 pixels per board unit; the longest side never
  exceeds 2000 pixels.
- Where the text is the whole answer (composer, practice thinking, text answers) an
  attached image may be sent with no typed text. A choice still has to be chosen, and
  plugin editors decide their own readiness.
- When a submission is accepted, every stroke then on the board counts as already sent,
  attached or not, and the attachments of that submission are cleared. The ink itself
  stays on the board. A refused submission (for example "The selected model does not
  support images. Your input has been kept.") keeps both the attachment and the ink's
  unsent state.

## Settings

Stored by the plugin backend in `settings.json` under its Core data directory:
dark-mode and light-mode main ink colours (six-digit hex) and the image scale. The red,
blue and green inks are fixed per theme mode.

## Source map

| File | Role |
| --- | --- |
| `src/main.ts` | Activation: Draw action and shortcuts, pane, attach control, submission interceptor, settings |
| `src/model.ts` | Strokes, undo/redo history, sent tracking |
| `src/codec.ts` | Saved stroke encoding and decoding |
| `src/canvas.ts` | Pointer/touch handling, palm rejection, pan/zoom, tools, live ink |
| `src/render.ts` | Ink rendering, pressure width, bounds, hit testing, shapes |
| `src/export.ts` | Area and size planning, image rendering |
| `src/attachments.ts` | Field identity, what an attachment covers, appending images |
| `src/persist.ts` | Debounced saving, pen-down hold, page-leave flush and journal |
| `src/panel.ts`, `src/styles.css` | Toolbar and pane content |
| `src/backend.ts`, `src/settings.ts`, `src/theme.ts` | Preferences and theme colours |

## Development

```sh
npm ci
npm run sdk        # regenerate .sdk from the host checkout
npm run typecheck
npm test
npm run build      # dist/ only; the host's plugins:build-core installs Core packages
```

Unit tests cover the stroke encoding round trip, undo/redo, export areas and caps,
"since last submission" tracking, saving, and that the interceptor only sends attached
ink. Pointer handling needs a real browser; see the host's verification notes.

Licensed AGPL-3.0-only. See [THIRD-PARTY.md](THIRD-PARTY.md) for attribution.
