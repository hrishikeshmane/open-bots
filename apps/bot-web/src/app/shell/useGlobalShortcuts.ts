import { useEffect } from "react";

import { registry } from "../../features";
import type { Command, CommandContext } from "../registry/types";
import { composerField, keyTarget, typesCharacter } from "./composerFocus";
import { createShortcutMatcher, parseShortcut } from "./shortcuts";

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

/**
 * Runs registered command shortcuts (chords and "g h" sequences). Plain-key shortcuts never fire while
 * typing. A character typed with nothing focused, that no shortcut takes, goes to the open chat's
 * message box (focused during keydown, the field receives the character).
 */
export function useGlobalShortcuts(context: CommandContext): void {
  useEffect(() => {
    const match = createShortcutMatcher<Command>(bindings);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const modalOpen = document.querySelector("[data-app-modal]") !== null;
      let outcome = match(event, keyTarget(event.target), (command) => allowedNow(command, modalOpen) && (!command.when || command.when(context)));
      // A character typed on the page while a chat is open starts a message, never "g h": the
      // message box gets it ("good" stays "good"; "gh…" doesn't go Home mid-word).
      const forComposer = event.target === document.body && typesCharacter(event) && composerField() !== null;
      if (forComposer && outcome?.kind === "pending") {
        match.cancel();
        outcome = null;
      }
      if (outcome === null && forComposer) composerField()?.focus({ preventScroll: true });
      // A sequence's first key ("g") off a chat does nothing else on the page, so it is not swallowed.
      if (outcome === null || outcome.kind === "pending") return;
      event.preventDefault();
      void outcome.value.run(context);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [context]);
}
