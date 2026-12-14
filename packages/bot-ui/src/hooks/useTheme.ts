import { useCallback, useSyncExternalStore } from "react";

/**
 * The look of open-bots surfaces (settings-plus.md §1.2, §2). Four palettes in two families: Light
 * and Warm are light, Dark and Black are dark. "system" is Light or Dark as the computer is set.
 * On <html>: `.dark` for the dark family (Tailwind's `dark:` keys on it), `data-palette` for the
 * palette itself (styles/theme.css), and `color-scheme`. The preference is stored in localStorage
 * under THEME_STORAGE_KEY; apps run `applyStoredTheme()` (and bot-web's index.html its inline
 * twin, which must stay in step) before first paint.
 */
export type ThemePreference = "light" | "dark" | "black" | "warm" | "system";
/** The family: what `.dark` says. */
export type ResolvedTheme = "light" | "dark";
export type Palette = "light" | "dark" | "black" | "warm";

export const THEME_PREFERENCES: ReadonlyArray<ThemePreference> = ["light", "warm", "system", "dark", "black"];
export const THEME_STORAGE_KEY = "openbots:theme";
const listeners = new Set<() => void>();

const FAMILY: Readonly<Record<Palette, ResolvedTheme>> = { light: "light", warm: "light", dark: "dark", black: "dark" };
/**
 * ⌘⇧L: the other side of the pair the look belongs to. Light and Dark swap, and so do Warm and
 * Black, so pressing it twice always comes back to where you were.
 */
const TOGGLED: Readonly<Record<Palette, Palette>> = { light: "dark", dark: "light", warm: "black", black: "warm" };

function systemPrefersDark(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches === true;
}

const isPreference = (value: unknown): value is ThemePreference => typeof value === "string" && (THEME_PREFERENCES as ReadonlyArray<string>).includes(value);

export function readThemePreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isPreference(stored) ? stored : "system";
  } catch {
    return "system";
  }
}

export function resolvePalette(preference: ThemePreference, prefersDark = systemPrefersDark()): Palette {
  if (preference === "system") return prefersDark ? "dark" : "light";
  return preference;
}

export function resolveTheme(preference: ThemePreference, prefersDark = systemPrefersDark()): ResolvedTheme {
  return FAMILY[resolvePalette(preference, prefersDark)];
}

/** What ⌘⇧L switches to from `preference` (from System: the opposite of what shows now). */
export function toggledPreference(preference: ThemePreference, prefersDark = systemPrefersDark()): ThemePreference {
  return TOGGLED[resolvePalette(preference, prefersDark)];
}

/** The class (styles/theme.css) that zeroes every transition and animation during a switch. */
const NO_TRANSITIONS_CLASS = "no-transitions";

/**
 * Applies a preference to <html>. `suppressTransitions` (runtime switches) makes the switch one
 * clean cut, as in T3: without it every `transition-colors` surface would fade on its own clock
 * while the rest of the page cuts. Only when the palette actually changes. Returns the family.
 */
export function applyTheme(preference: ThemePreference, options: { readonly suppressTransitions?: boolean } = {}): ResolvedTheme {
  const palette = resolvePalette(preference);
  const resolved = FAMILY[palette];
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    const shown: Palette = (root.dataset.palette as Palette | undefined) ?? (root.classList.contains("dark") ? "dark" : "light");
    const suppress = options.suppressTransitions === true && shown !== palette;
    if (suppress) root.classList.add(NO_TRANSITIONS_CLASS);
    root.classList.toggle("dark", resolved === "dark");
    root.dataset.palette = palette;
    root.style.colorScheme = resolved;
    syncThemeColor();
    if (suppress) {
      // Restyle now, while transitions are off.
      void root.offsetHeight;
      requestAnimationFrame(() => {
        // Restyle again before turning them back on: React commits what depends on the theme
        // (the chosen tile) after the flush above, and that must cut too.
        void root.offsetHeight;
        root.classList.remove(NO_TRANSITIONS_CLASS);
      });
    }
  }
  return resolved;
}

/** Points the browser chrome (`<meta name="theme-color">`, the phone status bar) at the canvas. */
function syncThemeColor(): void {
  const canvas = getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim();
  if (canvas === "") return;
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) meta.content = canvas;
}

/** Before first paint: no transitions to suppress yet. */
export function applyStoredTheme(): ResolvedTheme {
  return applyTheme(readThemePreference());
}

export function setThemePreference(preference: ThemePreference): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // storage unavailable; still apply for this session
  }
  applyTheme(preference, { suppressTransitions: true });
  for (const listener of listeners) listener();
}

let watching = false;

/**
 * Follows the system's light/dark switch for the "system" preference, once for the whole app
 * (call it at boot, beside `applyStoredTheme()`). Without it the page only followed the system
 * while some component used `useTheme`, which the phone chat doesn't (the sidebar's theme
 * control isn't mounted there). Idempotent; `useTheme` calls it too.
 */
export function watchSystemTheme(media: Pick<MediaQueryList, "addEventListener"> | null = typeof window === "undefined" ? null : (window.matchMedia?.("(prefers-color-scheme: dark)") ?? null)): void {
  if (watching || media === null) return;
  watching = true;
  media.addEventListener("change", () => {
    // A runtime switch: one clean cut, like a switch from the Appearance control.
    if (readThemePreference() === "system") applyTheme("system", { suppressTransitions: true });
    for (const listener of listeners) listener();
  });
}

function subscribe(listener: () => void): () => void {
  watchSystemTheme();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The snapshot is the preference and what the system shows: a system switch leaves the stored
 * preference as it was, so with the preference alone React kept every "system" reader on its old
 * look ("Now Dark" in Settings after the computer turned light).
 */
const snapshot = (): string => `${readThemePreference()}:${systemPrefersDark() ? "dark" : "light"}`;

export function useTheme() {
  const [preference, system] = useSyncExternalStore(subscribe, snapshot, () => "system:light").split(":") as [ThemePreference, ResolvedTheme];
  // From the snapshot, never read again here: a memoizing compiler would keep a live read's first answer.
  const resolved = resolveTheme(preference, system === "dark");
  const palette = resolvePalette(preference, system === "dark");
  const toggle = useCallback(() => {
    setThemePreference(toggledPreference(readThemePreference()));
  }, []);
  return { preference, resolved, palette, setPreference: setThemePreference, toggle };
}
