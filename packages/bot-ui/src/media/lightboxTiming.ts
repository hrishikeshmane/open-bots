/**
 * The lightbox's open and close times, read from theme.css's tokens when each starts (a person's
 * Motion setting and the tokens decide them, never a number typed in the dialog).
 */

/** A CSS time token in ms (`280ms`, or `.28s` as the minified CSS spells it); `fallback` when unset or unreadable. */
export function readMs(token: string, fallback: number): number {
  const text = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  const number = Number.parseFloat(text);
  if (!Number.isFinite(number)) return fallback;
  return text.endsWith("ms") ? number : text.endsWith("s") ? number * 1000 : fallback;
}

/** The open morph's time (`--duration-lightbox`). */
export const openMs = (): number => readMs("--duration-lightbox", 280);
/** The close morph's time (`--duration-lightbox-exit`). */
export const closeMs = (): number => readMs("--duration-lightbox-exit", 240);
