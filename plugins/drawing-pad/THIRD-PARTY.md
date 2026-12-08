# Attribution and licenses

## ejuhelp whiteboard (ported)

The board is a port of the whiteboard in:

- Repository: https://github.com/biosphobia/ejuhelp
- Reviewed commit: `9a935206c481fcdf7962610434f634102dae9cf0`
- Files taken from, and where the ported code lives here:
  - `src/whiteboard/Whiteboard.tsx` → `src/canvas.ts`: pointer and Touch-event
    handling, Apple Pencil palm rejection and the Safari stylus hand-over, coalesced
    events, incremental live ink, pan/pinch/wheel navigation with a cached bitmap,
    shapes, the whole-stroke eraser and the selection tool (marquee, move, scale,
    rotate, delete, vertex edit).
  - `src/whiteboard/render.ts` → `src/render.ts`: smoothed stroke paths, incremental
    stroke tails, shape rendering, stroke bounds and hit testing.
  - `src/whiteboard/export.ts` → `src/export.ts`: cropping an image to its ink.
  - `src/lib/board.ts` → `src/model.ts`: the stroke model, pen sizes, zoom limits and
    the bounded undo history.
  - `src/lib/inking.ts` → `src/persist.ts`: holding saves while the pen is down.
  - `src/lib/persistence.ts` → `src/codec.ts`: the flat, rounded point encoding (the
    idea only; the format here is this app's own).

The port replaces React and zustand with plain TypeScript, and leaves out text blocks,
notebooks, multiple pages, "tidy" and the debug overlay. Redo, pressure-dependent stroke
width, theme-aware colours, area selection for attachments and the saved-board format
are additions made here.

The ported code is distributed as part of this plugin under AGPL-3.0-only, the same
license as LearnHarness.

## Handwriting contribution (earlier mechanics)

The first Drawing Pad adapted pressure-sensitive strokes, segment-distance erasing and
pointer handling from:

- Repository: https://github.com/hrdkj/learnharness
- Branch: `codex/handwriting-contribution`
- Reviewed commit: `48dd022`
- Files: `src/core/question-writing.ts`, `components/question-writing.tsx`,
  `components/question-writing-capture.ts`
- License: AGPL-3.0-only, the same license as LearnHarness and this plugin.

That drawing code has been replaced by the port above; the settings backend and the
per-theme ink colour preferences remain from it.
