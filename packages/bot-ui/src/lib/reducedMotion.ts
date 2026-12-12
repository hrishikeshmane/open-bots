/**
 * Whether motion should be reduced right now: Settings › Motion › Reduced (`<html data-motion="reduced">`,
 * written by bot-web's prefs) or this computer's own setting (`prefers-reduced-motion`). Either one
 * wins: the system's reduced setting still applies under "System". The CSS side is theme.css's
 * `motion-reduce` variant, which matches the same two things.
 *
 * Read it when the motion starts, not once at module load: both can change while the page is open.
 */
export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

export function prefersReducedMotion(): boolean {
  if (typeof document === "undefined") return false;
  if (document.documentElement.dataset.motion === "reduced") return true;
  return typeof window !== "undefined" && window.matchMedia?.(REDUCED_MOTION_QUERY).matches === true;
}

/**
 * Calls `listener` when either source changes (the media query, or the attribute on <html>), for
 * code that holds the answer (a running animation, a `useSyncExternalStore`). Returns the unsubscribe.
 */
export function watchReducedMotion(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  const media = window.matchMedia?.(REDUCED_MOTION_QUERY) ?? null;
  media?.addEventListener("change", listener);
  const observer = typeof MutationObserver === "undefined" ? null : new MutationObserver(listener);
  observer?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-motion"] });
  return () => {
    media?.removeEventListener("change", listener);
    observer?.disconnect();
  };
}
