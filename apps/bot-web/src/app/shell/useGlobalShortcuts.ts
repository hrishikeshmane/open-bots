import { useEffect } from "react";

import { registry } from "../../features";
import type { Command, CommandContext } from "../registry/types";
import { composerField, keyTarget, typesCharacter } from "./composerFocus";
import { createShortcutMatcher, MODIFIER_KEYS, parseShortcut } from "./shortcuts";

const bindings = registry.commands
  .filter((command) => command.shortcut)
  .map((command) => ({ value: command, chords: parseShortcut(command.shortcut!), ...(command.whileTyping === undefined ? {} : { whileTyping: command.whileTyping }) }));

/**
 * While the Settings modal is open (`[data-app-modal]`, T3's AppRouteModal) only the commands that
 * say `inModal` fire: the palette, the theme, the shortcut sheet. Everything else would act on the
 * page behind it; an allowlist keeps a command added later out by default.
 */
export function allowedNow(command: Pick<Command, "inModal">, modalOpen: boolean): boolean {
  return !modalOpen || command.inModal === true;
}

/** Puts text at the message box's caret, as typing would (its onChange hears it). */
function typeInto(field: HTMLTextAreaElement, text: string): void {
  field.setRangeText(text, field.selectionStart, field.selectionEnd, "end");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Runs registered command shortcuts (chords and "g h" sequences). Plain-key shortcuts never fire while
 * typing. A character typed with nothing focused, that no shortcut takes, goes to the open chat's
 * message box (focused during keydown, the field receives the character).
 *
 * This listens on `window` (bubble), the last stop of a key: a card that offers letter keys (the
 * first run's jobs, a question's A, B, C) listens on `document`, so it always hears the key first
 * and takes it (preventDefault) before the message box can (QA a-02, b-06).
 */
export function useGlobalShortcuts(context: CommandContext): void {
  useEffect(() => {
    const match = createShortcutMatcher<Command>(bindings);
    // The keys of a sequence typed on a chat ("g"): typed into the message box if no shortcut follows.
    let held = "";
    const onKeyDown = (event: KeyboardEvent) => {
      // Shift on its way to "G" changes nothing: a held "g" still waits.
      if (event.isComposing || MODIFIER_KEYS.has(event.key)) return;
      if (event.defaultPrevented) {
        match.cancel();
        held = "";
        return;
      }
      const modalOpen = document.querySelector("[data-app-modal]") !== null;
      const outcome = match(event, keyTarget(event.target), (command) => allowedNow(command, modalOpen) && (!command.when || command.when(context)));
      const forComposer = event.target === document.body && typesCharacter(event) && composerField() !== null;
      // "g" on a chat waits for its next key, as the shortcut sheet promises ("G then H" goes Home);
      // a key that finishes no shortcut sends both to the message box ("go" stays "go").
      if (outcome?.kind === "pending") {
        held = forComposer ? held + event.key : "";
        return;
      }
      const before = held;
      held = "";
      if (outcome === null) {
        if (!forComposer) return;
        const field = composerField()!;
        field.focus({ preventScroll: true });
        if (before !== "") typeInto(field, before);
        return;
      }
      event.preventDefault();
      void outcome.value.run(context);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [context]);
}
