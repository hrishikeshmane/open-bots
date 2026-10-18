import { useCallback, useSyncExternalStore } from "react";

/**
 * Light/dark appearance for open-bots surfaces. The resolved mode is the
 * `.dark` class on <html> (styles/theme.css). The preference is stored in
 * localStorage under THEME_STORAGE_KEY; apps should run `applyStoredTheme()`
 * (or the inline equivalent in index.html) before first paint.
 */
export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "openbots:theme";
const listeners = new Set<() => void>();

function systemPrefersDark(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches === true;
}

export function readThemePreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return stored === "light" || stored === "dark" || stored === "system" ? stored : "system";
  } catch {
    return "system";
  }
}

export function resolveTheme(preference: ThemePreference, prefersDark = systemPrefersDark()): ResolvedTheme {
  if (preference === "system") return prefersDark ? "dark" : "light";
  return preference;
}

/** The class (styles/theme.css) that zeroes every transition and animation during a switch. */
const NO_TRANSITIONS_CLASS = "no-transitions";

/**
 * Applies a preference to <html>. `suppressTransitions` (runtime switches) makes the switch one
 * clean cut, as in T3: without it every `transition-colors` surface would fade on its own clock
 * while the rest of the page cuts. Only when the resolved theme actually changes.
 */
export function applyTheme(preference: ThemePreference, options: { readonly suppressTransitions?: boolean } = {}): ResolvedTheme {
  const resolved = resolveTheme(preference);
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    const suppress = options.suppressTransitions === true && root.classList.contains("dark") !== (resolved === "dark");
    if (suppress) root.classList.add(NO_TRANSITIONS_CLASS);
    root.classList.toggle("dark", resolved === "dark");
    root.style.colorScheme = resolved;
    syncThemeColor();
    if (suppress) {
      // Restyle now, while transitions are off.
      void root.offsetHeight;
      requestAnimationFrame(() => {
        // Restyle again before turning them back on: React commits what depends on the theme
        // (the selected Appearance button) after the flush above, and that must cut too.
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

export function useTheme() {
  const preference = useSyncExternalStore(subscribe, readThemePreference, () => "system" as const);
  const resolved = resolveTheme(preference);
  const toggle = useCallback(() => {
    setThemePreference(resolveTheme(readThemePreference()) === "dark" ? "light" : "dark");
  }, []);
  return { preference, resolved, setPreference: setThemePreference, toggle };
}
