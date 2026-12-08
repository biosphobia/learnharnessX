import type { PluginAction, PluginActionContext, PluginFrontendContext, PluginSessionPanelProps, PluginSettingsSchema, PluginSubmissionChannel, PluginSubmissionTarget, PluginSurfaceTarget, PluginWidgetHandle } from "learnharness-plugin-api";
import { allowsImageOnly, appendImages, fieldKey, OPTION_NEW, OPTION_REGION, resolveAttachment, type Attachment } from "./attachments.ts";
import type { ToolState, View } from "./canvas.ts";
import { decodeBoard, encodeBoard, isSavedStrokes } from "./codec.ts";
import { exportPlan, renderExport, toBoardImage, type BoardImage } from "./export.ts";
import { BOARD, PEN } from "./icons.ts";
import { BoardModel } from "./model.ts";
import { mountPanel, type MountedPanel } from "./panel.ts";
import { BoardSync, localJournal } from "./persist.ts";
import type { Palette } from "./render.ts";
import { colorError, imageScaleError, parseSettings, type Settings } from "./settings.ts";
import { readPalette } from "./theme.ts";

/** Longest side of the thumbnail beside a field, in pixels. */
const PREVIEW_MAX_SIDE = 192;
const FINGER_KEY = "lh.drawing-pad.finger-draw";

/** One session's board as this window holds it. */
interface SessionBoard {
  id: string;
  model: BoardModel;
  view: View;
  sync: BoardSync;
  status: "loading" | "ready" | "error";
  error?: string;
  ready: Promise<void>;
  inking: boolean;
  /** What is attached to which learner field (see fieldKey). */
  attachments: Map<string, Attachment>;
  previews: Map<string, { signature: string; preview?: string }>;
}
interface OpenPanel {
  board: SessionBoard;
  controller: AbortController;
  handle?: PluginWidgetHandle<PluginSessionPanelProps>;
  mounted?: MountedPanel;
  onMounted?: () => void;
  closed: boolean;
}

export async function activate(ctx: PluginFrontendContext): Promise<() => void> {
  let disposed = false, open: OpenPanel | undefined, current: Settings | undefined, palette: Palette | undefined;
  let settings: PluginWidgetHandle<PluginSettingsSchema> | undefined;
  const cleanups: (() => void)[] = [];
  const boards = new Map<string, SessionBoard>();
  const departed = new WeakSet<MountedPanel>();
  const storage = (): Storage | undefined => { try { return window.localStorage; } catch { return undefined; } };
  const tools: ToolState = { tool: "pen", color: "ink", size: 4, shape: "square", fingerDraw: storage()?.getItem(FINGER_KEY) === "1" };
  const active = () => !disposed && !ctx.signal.aborted;
  const report = (error: unknown) => { if (active()) console.error("Drawing Pad:", error); };
  const currentPalette = (): Palette => palette ??= readPalette(current!);

  // Everything the host reads from this plugin (attach controls, pending input).
  // Refresh only when that actually changed: a stroke with nothing attached and
  // ink already on the board changes nothing the host shows.
  let hostKey = "";
  function publish(): void {
    if (!active()) return;
    const key = [...boards.values()].map(board => `${board.id}:${board.status}:${board.model.strokes.length ? 1 : 0}:${board.model.unsent().length ? 1 : 0}:` +
      (board.attachments.size ? `${board.model.revision}:${[...board.attachments].map(([field, attachment]) => `${field}=${attachment.kind === "new" ? "n" : Object.values(attachment.box).join(",")}`).join(";")}` : "")).join("|") + `#${palette?.key ?? ""}`;
    if (key === hostKey) return;
    hostKey = key;
    ctx.refreshSubmissions();
  }

  function boardOf(sessionId: string): SessionBoard {
    const existing = boards.get(sessionId);
    if (existing) return existing;
    const model = new BoardModel();
    const board: SessionBoard = {
      id: sessionId, model, view: { scale: 1, x: 0, y: 0 }, status: "loading", inking: false, attachments: new Map(), previews: new Map(),
      sync: new BoardSync({
        write: (strokes, options) => ctx.boards.write(sessionId, strokes, options),
        encode: () => encodeBoard(model),
        inking: () => board.inking,
        journal: localJournal(sessionId, storage()),
        onError: report,
      }),
      ready: Promise.resolve(),
    };
    boards.set(sessionId, board);
    board.ready = (async () => {
      try {
        const saved = await ctx.boards.read(sessionId);
        if (!active() || boards.get(sessionId) !== board) return;
        const journal = board.sync.recover(saved);
        const adopted = journal && isSavedStrokes(journal) ? journal : undefined;
        const decoded = decodeBoard(adopted ?? saved?.strokes ?? []);
        model.load(decoded.strokes, decoded.sent);
        board.status = "ready";
        // Only now do changes mean "unsaved": the load itself is not an edit.
        model.subscribe(change => { if (change !== "load") { board.sync.markDirty(); publish(); } });
        if (adopted) board.sync.markDirty();
      } catch (error) {
        // An unreadable board is never replaced: no model, no saves.
        board.status = "error";
        board.error = error instanceof Error ? error.message : "The board could not be opened.";
        board.sync.stop();
      }
      if (!active()) return;
      if (open?.board === board) open.mounted?.refresh();
      publish();
    })();
    return board;
  }

  function close(panel: OpenPanel): void {
    if (panel.closed) return;
    panel.closed = true;
    if (open === panel) open = undefined;
    panel.mounted?.dispose(); panel.controller.abort(); panel.handle?.dispose();
    panel.board.inking = false;
    void panel.board.sync.flush();
  }
  function openPanel(sessionId: string, surfaceTarget: PluginSurfaceTarget): OpenPanel {
    if (open && !open.closed && open.board.id === sessionId) return open;
    if (open) close(open);
    const board = boardOf(sessionId);
    const panel: OpenPanel = { board, controller: new AbortController(), closed: false };
    open = panel;
    try {
      panel.handle = ctx.ui.openSessionPanel(surfaceTarget, {
        title: "Board",
        content(container, signal) {
          if (panel.closed || signal.aborted) return;
          const mounted = mountPanel(container, {
            board, tools, palette: currentPalette,
            setInking: on => { board.inking = on; },
            onTools: () => { try { storage()?.setItem(FINGER_KEY, tools.fingerDraw ? "1" : "0"); } catch { /* not remembered */ } },
          });
          panel.mounted = mounted;
          panel.onMounted?.();
          return () => {
            departed.add(mounted);
            mounted.dispose();
            // Content mounts can be replayed by the host (e.g. development
            // StrictMode). Only the latest, genuinely departed mount owns close.
            queueMicrotask(() => {
              if (panel.mounted !== mounted) return;
              panel.mounted = undefined;
              close(panel);
            });
          };
        },
        onClose: () => close(panel),
      }, { signal: panel.controller.signal });
      if (panel.closed) panel.handle.dispose();
    } catch (error) { close(panel); throw error; }
    return panel;
  }

  const scope = { sessions: ["teaching", "practice"] as ("teaching" | "practice")[] };
  const action: PluginAction = {
    id: "draw", icon: PEN, name: "Draw",
    shortcut: { scope, defaultBinding: "mod+shift+d" },
    run(context) {
      if (context.surface !== "session") return;
      if (open && !open.closed && open.board.id === context.sessionId) close(open);
      else openPanel(context.sessionId, context.surfaceTarget);
    },
  };
  // Editing shortcuts act only while focus is on the board, so the session's own
  // text fields keep their native undo.
  function editing(context: PluginActionContext): OpenPanel | undefined {
    if (!active() || context.surface !== "session" || !open || open.closed || open.board.id !== context.sessionId) return;
    return open.board.status === "ready" && !open.board.inking && open.mounted?.focused() ? open : undefined;
  }
  const undoAction: PluginAction = {
    id: "undo", name: "Undo drawing",
    shortcut: { scope, defaultBinding: "mod+z" },
    disabled: context => !editing(context)?.board.model.canUndo,
    run(context) { editing(context)?.board.model.undo(); },
  };
  const redoAction: PluginAction = {
    id: "redo", name: "Redo drawing",
    shortcut: { scope, defaultBinding: "mod+shift+z" },
    disabled: context => !editing(context)?.board.model.canRedo,
    run(context) { editing(context)?.board.model.redo(); },
  };
  const toggleToolsAction: PluginAction = {
    id: "toggle-pen-eraser", name: "Toggle pen/eraser",
    shortcut: { scope, defaultBinding: "mod+shift+e" },
    disabled: context => !editing(context),
    run(context) {
      const panel = editing(context);
      if (!panel) return;
      tools.tool = tools.tool === "pen" ? "eraser" : "pen";
      panel.mounted?.toolsChanged();
    },
  };

  // ---- attaching ink to a learner field ----
  function render(board: SessionBoard, attachment: Attachment, maxSide?: number): HTMLCanvasElement | undefined {
    const resolved = resolveAttachment(board.model, attachment);
    if (!resolved) return undefined;
    return renderExport(resolved.strokes, exportPlan(resolved.box, maxSide === undefined ? current!.imageScale : 100, maxSide), currentPalette());
  }
  function preview(board: SessionBoard, field: string, attachment: Attachment): string | undefined {
    const signature = `${board.model.revision}|${currentPalette().key}|${attachment.kind === "new" ? "n" : Object.values(attachment.box).join(",")}`;
    const cached = board.previews.get(field);
    if (cached?.signature === signature) return cached.preview;
    let url: string | undefined;
    try { url = render(board, attachment, PREVIEW_MAX_SIDE)?.toDataURL("image/png"); } catch (error) { report(error); }
    board.previews.set(field, { signature, ...(url ? { preview: url } : {}) });
    return url;
  }
  function attach(board: SessionBoard, field: string, attachment: Attachment | undefined): void {
    if (attachment) board.attachments.set(field, attachment);
    else board.attachments.delete(field);
    board.previews.delete(field);
    publish();
  }
  function selectArea(target: PluginSubmissionTarget, channel: PluginSubmissionChannel): void {
    const board = boardOf(target.sessionId), field = fieldKey(target, channel);
    const wasOpen = !!open && !open.closed && open.board === board;
    const panel = openPanel(target.sessionId, target.surfaceTarget);
    // The host may replay a content mount (development StrictMode); the request
    // outlives a mount that merely departed and ends when the learner picks an
    // area or cancels.
    const start = () => {
      const mounted = panel.mounted;
      if (panel.closed || !mounted) return;
      mounted.selectRegion(box => {
        if (!active() || (!box && departed.has(mounted))) return;
        if (panel.onMounted === start) panel.onMounted = undefined;
        if (box) attach(board, field, { kind: "region", box });
        // A pane opened only to pick the area gets out of the way again, so the
        // learner is back at the field with its thumbnail.
        if (box && !wasOpen && !panel.closed) close(panel);
      });
    };
    panel.onMounted = start;
    if (panel.mounted) start();
  }

  const rows = (value: Settings): PluginSettingsSchema["rows"] => [...([
    { key: "darkInkColor", label: "Dark mode ink color", theme: "dark" },
    { key: "lightInkColor", label: "Light mode ink color", theme: "light" },
  ] as const).map(({ key, label, theme }) => ({
    key, type: "text" as const, label, value: value[key],
    description: `Six-digit hex color of the main ink while the app uses its ${theme} theme. The red, blue and green inks are fixed.`, validate: colorError,
    async onChange(color: string) { applySettings(await ctx.call("set-ink-color", { [key]: color })); },
  })), {
    key: "imageScale", type: "number", label: "Image scale", value: value.imageScale, min: 0, max: 100,
    description: "Resolution of attached board images: 100% is 4 pixels per board unit (default 50%). Images are always capped at 2000 pixels on their longest side. Does not change the board.",
    validate: imageScaleError,
    async onChange(imageScale) { applySettings(await ctx.call("set-image-scale", { imageScale })); },
  }];
  function refreshPalette(): void {
    if (!active() || !current) return;
    const next = readPalette(current);
    if (next.key === palette?.key) return;
    palette = next;
    open?.mounted?.paletteChanged();
    publish();
  }
  function applySettings(value: unknown): void {
    if (!active()) return;
    const next = parseSettings(value);
    if (current && next.revision <= current.revision) return;
    current = next;
    refreshPalette();
    if (settings) settings.update({ rows: rows(next) });
    else settings = ctx.registerSettings({ rows: rows(next) });
  }
  let settingsRead: Promise<void> = Promise.resolve();
  function refreshSettings(): Promise<void> {
    settingsRead = settingsRead.catch(() => {}).then(async () => { if (active()) applySettings(await ctx.call("get-settings")); });
    return settingsRead;
  }

  const leave = () => { for (const board of boards.values()) board.sync.leave(); };
  const onVisibility = () => { if (document.visibilityState === "hidden") leave(); };
  const dispose = () => {
    if (disposed) return;
    // Give every unsaved board its last save while the activation is still live.
    leave();
    disposed = true;
    if (open) close(open);
    for (const cleanup of cleanups.splice(0)) cleanup();
    for (const board of boards.values()) board.sync.stop();
    settings?.dispose(); boards.clear();
  };
  ctx.cleanup(dispose);
  cleanups.push(ctx.onNotification(event => {
    if (event.pluginId === ctx.manifest.id && event.topic === "settings-changed") applySettings(event.data);
  }));
  cleanups.push(ctx.onResync(() => { void refreshSettings().catch(report); }));
  if (typeof document !== "undefined") {
    if (typeof MutationObserver !== "undefined") {
      const observer = new MutationObserver(refreshPalette);
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
      cleanups.push(() => observer.disconnect());
    }
    document.addEventListener("visibilitychange", onVisibility);
    cleanups.push(() => document.removeEventListener("visibilitychange", onVisibility));
  }
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", leave);
    cleanups.push(() => window.removeEventListener("pagehide", leave));
  }
  try {
    await refreshSettings();
    if (!active()) return dispose;
    for (const item of [action, undoAction, redoAction, toggleToolsAction]) cleanups.push(ctx.registerAction(item));
    cleanups.push(ctx.placeAction({ id: "session-draw", actionId: "draw", location: "top-bar", sessions: ["teaching", "practice"] }));
    cleanups.push(ctx.registerSubmissionAttachment({
      id: "board", label: "Attach board", icon: BOARD,
      state(target, channel) {
        const board = boardOf(target.sessionId);
        const ready = board.status === "ready";
        const attachment = ready ? board.attachments.get(fieldKey(target, channel)) : undefined;
        const empty = attachment ? !resolveAttachment(board.model, attachment) : false;
        return {
          options: [
            { id: OPTION_NEW, label: "New ink since last submission", ...(ready && board.model.unsent().length ? {} : { disabled: true }) },
            { id: OPTION_REGION, label: "Select area…", ...(ready && board.model.strokes.length ? {} : { disabled: true }) },
          ],
          ...(attachment ? { attached: {
            label: attachment.kind === "new" ? (empty ? "No new ink" : "New ink") : (empty ? "Empty area" : "Selected area"),
            ...(empty ? {} : (url => url ? { preview: url } : {})(preview(board, fieldKey(target, channel), attachment))),
          } } : {}),
        };
      },
      select(target, channel, optionId) {
        const board = boardOf(target.sessionId);
        if (board.status !== "ready") return;
        if (optionId === OPTION_NEW) attach(board, fieldKey(target, channel), { kind: "new" });
        else if (optionId === OPTION_REGION) selectArea(target, channel);
      },
      remove(target, channel) { attach(boardOf(target.sessionId), fieldKey(target, channel), undefined); },
    }));
    cleanups.push(ctx.registerSubmissionInterceptor({
      id: "drawing", priority: 0,
      // An attached image can stand in for typed text; ink that is merely on the
      // board never does, because nothing is sent unless it is attached.
      hasPendingInput(target) {
        const board = boards.get(target.sessionId);
        if (!board || board.status !== "ready") return false;
        return target.channels.some(channel => {
          const attachment = board.attachments.get(fieldKey(target, channel));
          return !!attachment && allowsImageOnly(target, channel) && !!resolveAttachment(board.model, attachment);
        });
      },
      async intercept(input, context) {
        const board = boardOf(context.sessionId);
        await board.ready;
        context.signal.throwIfAborted();
        if (board.status !== "ready") return;
        const images = new Map<PluginSubmissionChannel, BoardImage>();
        const fields = context.channels.map(channel => [channel, fieldKey(context, channel)] as const);
        const sending = new Map<string, Attachment>();
        for (const [channel, field] of fields) {
          const attachment = board.attachments.get(field);
          if (!attachment) continue;
          sending.set(field, attachment);
          const canvas = render(board, attachment);
          if (canvas) images.set(channel, toBoardImage(canvas));
        }
        // Whatever is on the board when a submission is accepted counts as sent
        // from then on, attached or not: "new ink" restarts at every submission.
        const present = board.model.strokes.map(stroke => stroke.id);
        context.onAccepted(() => {
          if (!active()) return;
          for (const [field, attachment] of sending) if (board.attachments.get(field) === attachment) { board.attachments.delete(field); board.previews.delete(field); }
          board.model.markSent(present);
          publish();
        });
        return images.size ? appendImages(input, images) : undefined;
      },
    }));
  } catch (error) { dispose(); throw error; }
  return dispose;
}
