import type { KeyTarget } from "./shortcuts";

/** The open chat's message box (the main pane's, never one in a dialog). */
export const composerField = (): HTMLTextAreaElement | null => document.querySelector<HTMLTextAreaElement>('[data-testid="main-pane"] [data-testid="composer-input"]');

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/** Where a key lands, for the shortcut matcher: a text field with nothing in it counts as empty. */
export function keyTarget(target: EventTarget | null): KeyTarget {
  if (!isTypingTarget(target)) return "page";
  return (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) && target.value === "" ? "empty-field" : "field";
}

/** A key that types a character: no ⌘, ⌃ or ⌥, and not Space (it scrolls a list or presses a button). */
export function typesCharacter(event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey">): boolean {
  return event.key.length === 1 && event.key !== " " && !event.metaKey && !event.ctrlKey && !event.altKey;
}

/** Puts text at the message box's caret, as typing would (its onChange hears it). */
export function typeInto(field: HTMLTextAreaElement, text: string): void {
  field.setRangeText(text, field.selectionStart, field.selectionEnd, "end");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * A chat just opened: its message box takes the focus as soon as it takes text (a chat can still be
 * loading: the main pane's changes wake the check), unless you press somewhere first or type in
 * another field. Returns the cancel.
 */
export function focusComposerWhenReady(): () => void {
  const pane = document.querySelector('[data-testid="main-pane"]');
  const observer = new MutationObserver(() => attempt());
  const stop = () => {
    observer.disconnect();
    window.removeEventListener("pointerdown", stop, true);
  };
  const attempt = () => {
    const field = composerField();
    const active = document.activeElement;
    if (active !== field && isTypingTarget(active)) return stop();
    // A docked question that took the focus keeps it: its letters pick (QA Q-10).
    if (active instanceof Element && active.closest('[data-testid="decision-dock"]') !== null) return stop();
    if (field === null || field.disabled) return;
    field.focus({ preventScroll: true });
    stop();
  };
  window.addEventListener("pointerdown", stop, true);
  if (pane !== null) observer.observe(pane, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled"] });
  attempt();
  return stop;
}
