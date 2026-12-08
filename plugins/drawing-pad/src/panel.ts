// The board pane's content: a toolbar over the drawing surface. Plain DOM; the
// pane's frame, divider, full-page toggle and close button belong to the host.
import { mountBoardCanvas, type BoardCanvas, type ToolState, type View } from "./canvas.ts";
import { CIRCLE, ERASER, FINGER, HOME, PEN, REDO, SELECT, SQUARE, TRIANGLE, UNDO } from "./icons.ts";
import { INKS, PEN_SIZES, type BoardModel, type Box, type Ink, type ShapeKind, type Tool } from "./model.ts";
import type { Palette } from "./render.ts";

export interface PanelBoard {
  model: BoardModel;
  view: View;
  /** `loading` until the saved board was read; `error` when it could not be. */
  status: "loading" | "ready" | "error";
  error?: string;
}
export interface PanelOptions {
  board: PanelBoard;
  tools: ToolState;
  palette(): Palette;
  setInking(on: boolean): void;
  /** The learner changed a tool choice (so it can be remembered). */
  onTools(): void;
}
export interface MountedPanel {
  /** Board status, theme or history changed: redraw the chrome. */
  refresh(): void;
  paletteChanged(): void;
  /** A tool choice was changed from outside the toolbar. */
  toolsChanged(): void;
  /** True while focus is on the board, so its keyboard shortcuts apply. */
  focused(): boolean;
  selectRegion(done: (box: Box | undefined) => void): () => void;
  dispose(): void;
}

const INK_NAMES: Record<Ink, string> = { ink: "Ink", red: "Red", blue: "Blue", green: "Green" };
const SHAPE_ICONS: Record<ShapeKind, string> = { square: SQUARE, triangle: TRIANGLE, circle: CIRCLE };
const SHAPE_NAMES: Record<ShapeKind, string> = { square: "Square", triangle: "Triangle", circle: "Circle" };

export function mountPanel(container: HTMLElement, options: PanelOptions): MountedPanel {
  const { board, tools } = options;
  const root = document.createElement("div"); root.className = "drawing-pad-root";
  const toolbar = document.createElement("div"); toolbar.className = "drawing-pad-tools";
  toolbar.setAttribute("role", "toolbar"); toolbar.setAttribute("aria-label", "Board tools");
  const stage = document.createElement("div"); stage.className = "drawing-pad-stage";
  const canvasElement = document.createElement("canvas"); canvasElement.className = "drawing-pad-canvas";
  canvasElement.tabIndex = 0; canvasElement.dataset.pluginInitialFocus = "";
  canvasElement.setAttribute("aria-label", "Board. Write with a pen or mouse; drag with a finger to move, pinch or scroll to zoom.");
  const status = document.createElement("div"); status.className = "drawing-pad-status";
  const hint = document.createElement("div"); hint.className = "drawing-pad-area-hint"; hint.hidden = true;
  hint.setAttribute("role", "status");
  const hintText = document.createElement("span"); hintText.textContent = "Drag over the area to attach";
  const cancel = document.createElement("button"); cancel.type = "button"; cancel.textContent = "Cancel";
  hint.append(hintText, cancel);
  stage.append(canvasElement, status, hint); root.append(toolbar, stage); container.append(root);

  let disposed = false, cancelRegion: (() => void) | undefined;
  const updates: (() => void)[] = [];
  const group = (label: string) => {
    const element = document.createElement("div"); element.className = "drawing-pad-group";
    element.setAttribute("role", "group"); element.setAttribute("aria-label", label);
    toolbar.append(element);
    return element;
  };
  const button = (parent: HTMLElement, label: string, key: string, content: string, onClick: () => void, state: () => { pressed?: boolean; disabled?: boolean }) => {
    const element = document.createElement("button");
    element.type = "button"; element.className = "drawing-pad-button"; element.dataset.board = key;
    element.title = label; element.setAttribute("aria-label", label);
    element.innerHTML = content;
    element.addEventListener("click", () => { if (!disposed) { onClick(); refresh(); } });
    updates.push(() => {
      const next = state();
      if (next.pressed !== undefined) element.setAttribute("aria-pressed", String(next.pressed));
      element.disabled = next.disabled === true || board.status !== "ready";
    });
    parent.append(element);
    return element;
  };
  const choose = (change: () => void) => () => { change(); canvas?.toolsChanged(); options.onTools(); };
  const setTool = (tool: Tool) => choose(() => { tools.tool = tool; });

  const toolGroup = group("Tool");
  button(toolGroup, "Pen", "pen", PEN, setTool("pen"), () => ({ pressed: tools.tool === "pen" }));
  button(toolGroup, "Eraser", "eraser", ERASER, setTool("eraser"), () => ({ pressed: tools.tool === "eraser" }));
  button(toolGroup, "Select", "select", SELECT, setTool("select"), () => ({ pressed: tools.tool === "select" }));
  for (const shape of ["square", "triangle", "circle"] as const) {
    button(toolGroup, SHAPE_NAMES[shape], shape, SHAPE_ICONS[shape], choose(() => { tools.tool = "shapes"; tools.shape = shape; }),
      () => ({ pressed: tools.tool === "shapes" && tools.shape === shape }));
  }
  const colorGroup = group("Colour");
  const swatches = INKS.map(ink => {
    const element = button(colorGroup, INK_NAMES[ink], `color-${ink}`, '<span class="drawing-pad-swatch"></span>', choose(() => { tools.color = ink; }), () => ({ pressed: tools.color === ink }));
    return { ink, dot: element.firstElementChild as HTMLElement };
  });
  const sizeGroup = group("Width");
  for (const size of PEN_SIZES) {
    const dot = Math.max(3, Math.min(16, size + 2));
    button(sizeGroup, `Width ${size}`, `size-${size}`, `<span class="drawing-pad-dot" style="width:${dot}px;height:${dot}px"></span>`,
      choose(() => { tools.size = size; }), () => ({ pressed: tools.size === size }));
  }
  const editGroup = group("Edit");
  button(editGroup, "Undo", "undo", UNDO, () => { board.model.undo(); }, () => ({ disabled: !board.model.canUndo }));
  button(editGroup, "Redo", "redo", REDO, () => { board.model.redo(); }, () => ({ disabled: !board.model.canRedo }));
  const viewGroup = group("View");
  button(viewGroup, "Draw with a finger", "finger", FINGER, choose(() => { tools.fingerDraw = !tools.fingerDraw; }), () => ({ pressed: tools.fingerDraw }));
  button(viewGroup, "Reset view", "reset-view", HOME, () => canvas?.resetView(), () => ({}));

  let canvas: BoardCanvas | undefined;
  const applyPalette = () => {
    const palette = options.palette();
    for (const { ink, dot } of swatches) dot.style.background = palette.inks[ink];
  };
  function refresh(): void {
    if (disposed) return;
    if (board.status === "ready" && !canvas) {
      canvas = mountBoardCanvas(canvasElement, { model: board.model, tools, view: board.view, palette: options.palette, setInking: options.setInking });
    }
    status.hidden = board.status === "ready";
    status.setAttribute("role", board.status === "error" ? "alert" : "status");
    status.textContent = board.status === "error" ? board.error ?? "The board could not be opened." : board.status === "loading" ? "Opening board…" : "";
    for (const update of updates) update();
  }
  const unsubscribe = board.model.subscribe(() => { for (const update of updates) update(); });
  const endRegion = () => { cancelRegion = undefined; hint.hidden = true; };
  cancel.addEventListener("click", () => cancelRegion?.());
  canvasElement.addEventListener("keydown", event => {
    if (event.key === "Escape" && cancelRegion) { event.preventDefault(); event.stopPropagation(); cancelRegion(); }
    else if ((event.key === "Delete" || event.key === "Backspace") && canvas?.hasSelection()) { event.preventDefault(); event.stopPropagation(); canvas.deleteSelection(); }
  });
  applyPalette(); refresh();

  return {
    refresh,
    paletteChanged() { if (!disposed) { applyPalette(); canvas?.paletteChanged(); } },
    toolsChanged() { if (!disposed) { canvas?.toolsChanged(); refresh(); } },
    focused: () => !disposed && document.activeElement instanceof HTMLElement && root.contains(document.activeElement),
    selectRegion(done) {
      if (!canvas) { done(undefined); return () => {}; }
      cancelRegion?.();
      hint.hidden = false;
      const stop = canvas.selectRegion(box => { endRegion(); done(box); });
      cancelRegion = stop;
      return stop;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      canvas?.dispose();
      root.remove();
    },
  };
}
