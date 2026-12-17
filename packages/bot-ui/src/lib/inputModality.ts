import { prefersReducedMotion } from "./reducedMotion";

/**
 * How the latest input arrived, on `<html data-modality="pointer" | "keyboard">`: a pointer press
 * (mouse, touch, pen) or a key. theme.css lets the overlays (dialogs, menus, selects, popovers)
 * and `[data-pointer-motion]` surfaces move only under "pointer": a keyboard open or close is
 * instant (Emil's frequency rule), and so is anything shown before the first input (a page load).
 * Code that times its own motion asks lastInputWasPointer().
 */
export function trackInputModality(): void {
  const root = document.documentElement;
  const mark = (modality: "pointer" | "keyboard") => {
    if (root.dataset.modality !== modality) root.dataset.modality = modality;
  };
  window.addEventListener("keydown", () => mark("keyboard"), true);
  window.addEventListener("pointerdown", () => mark("pointer"), true);
}

export function lastInputWasPointer(): boolean {
  return document.documentElement.dataset.modality === "pointer";
}

/**
 * How a scroll the app makes for a person travels (`scrollIntoView`, `scrollTo`): smooth after a
 * pointer press, at once after a key (a keyboard action never animates) or under reduced motion
 * (the computer's setting or Settings › Motion › Reduced: the place changes, nothing travels).
 */
export function scrollTravel(): ScrollBehavior {
  return lastInputWasPointer() && !prefersReducedMotion() ? "smooth" : "auto";
}
