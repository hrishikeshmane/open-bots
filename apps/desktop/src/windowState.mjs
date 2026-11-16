/**
 * Where the main window was: read back on open, written as it moves. Its rule is T3 Code's
 * (apps/desktop/src/window/DesktopWindow.ts `resolveInitialMainWindowBounds`): saved bounds come
 * back only when they still fit inside one display, so a window from an unplugged monitor opens
 * at the default size instead of off screen.
 */
import * as fs from "node:fs";
import * as path from "node:path";

export const DEFAULT_SIZE = { width: 1280, height: 820 };
export const MIN_SIZE = { width: 420, height: 520 };

const isRect = (value) => value !== null && typeof value === "object" && ["x", "y", "width", "height"].every((key) => Number.isFinite(value[key]));

// A window snapped to a display edge can be reported 1px past that edge (T3's SAVED_BOUNDS_EDGE_TOLERANCE_PX).
const EDGE_TOLERANCE_PX = 1;

const fits = (bounds, display) =>
  bounds.x >= display.x - EDGE_TOLERANCE_PX &&
  bounds.y >= display.y - EDGE_TOLERANCE_PX &&
  bounds.x + bounds.width <= display.x + display.width + EDGE_TOLERANCE_PX &&
  bounds.y + bounds.height <= display.y + display.height + EDGE_TOLERANCE_PX;

/** The bounds to open with: the saved ones while they fit a display, else the default size (centred by Electron). */
export function initialBounds(saved, displays) {
  if (saved !== null && isRect(saved.bounds) && displays.some((display) => fits(saved.bounds, display))) return { ...saved.bounds };
  return { ...DEFAULT_SIZE };
}

export function readWindowState(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    return isRect(value?.bounds) ? { bounds: value.bounds, maximized: value.maximized === true } : null;
  } catch {
    return null;
  }
}

export function writeWindowState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(state)}\n`);
  fs.renameSync(temp, file);
}

/** Saves a window's bounds (its normal ones while maximized) shortly after it stops moving. */
export function trackWindowState(window, file, delayMs = 400) {
  let timer = null;
  const save = () => {
    timer = null;
    if (window.isDestroyed() || window.isMinimized() || window.isFullScreen()) return;
    writeWindowState(file, { bounds: window.getNormalBounds(), maximized: window.isMaximized() });
  };
  const soon = () => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(save, delayMs);
  };
  for (const event of ["resize", "move", "maximize", "unmaximize"]) window.on(event, soon);
  window.on("close", () => {
    if (timer !== null) clearTimeout(timer);
    save();
  });
}
