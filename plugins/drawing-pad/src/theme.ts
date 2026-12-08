import type { Ink } from "./model.ts";
import type { Palette } from "./render.ts";
import type { Settings } from "./settings.ts";

// The three accent inks are fixed per theme mode so they stay legible on the
// app's dark and light backgrounds; the main ink is the learner's setting.
const ACCENT_INKS: Record<"dark" | "light", Record<Exclude<Ink, "ink">, string>> = {
  dark: { red: "#f87171", blue: "#60a5fa", green: "#4ade80" },
  light: { red: "#dc2626", blue: "#2563eb", green: "#16a34a" },
};
const FALLBACK = { dark: { background: "#111111", border: "#333333", accent: "#60a5fa", danger: "#f87171" },
  light: { background: "#ffffff", border: "#e5e7eb", accent: "#2563eb", danger: "#dc2626" } };

/** The app's selected theme mode, not the operating system's preference. */
export function themeMode(): "dark" | "light" {
  return typeof document !== "undefined" && document.documentElement.classList.contains("light") ? "light" : "dark";
}

/** Resolve the board's colours from the live app theme. A throwaway probe turns
 * the theme's custom properties into colour strings a canvas accepts. */
export function readPalette(settings: Pick<Settings, "darkInkColor" | "lightInkColor">): Palette {
  const mode = themeMode(), fallback = FALLBACK[mode];
  const ink = mode === "light" ? settings.lightInkColor : settings.darkInkColor;
  let { background, border, accent, danger } = fallback;
  if (typeof document !== "undefined" && document.body) {
    const probe = document.createElement("span");
    probe.style.cssText = "position:fixed;left:-9999px;top:0;width:0;height:0;pointer-events:none";
    document.body.append(probe);
    try {
      const root = getComputedStyle(document.documentElement);
      const resolve = (name: string, otherwise: string) => {
        // An undefined property would silently compute to the inherited text colour.
        if (!root.getPropertyValue(name).trim()) return otherwise;
        probe.style.color = "";
        probe.style.color = `var(${name})`;
        const value = probe.style.color ? getComputedStyle(probe).color : "";
        return value && value !== "rgba(0, 0, 0, 0)" ? value : otherwise;
      };
      background = resolve("--background", background);
      border = resolve("--border", border);
      accent = resolve("--lh-accent", resolve("--primary", accent));
      danger = resolve("--lh-error", resolve("--destructive", danger));
    } finally { probe.remove(); }
  }
  const inks = { ink, ...ACCENT_INKS[mode] };
  return { key: JSON.stringify([mode, background, border, accent, danger, ink]), background, grid: border, accent, danger, inks };
}
