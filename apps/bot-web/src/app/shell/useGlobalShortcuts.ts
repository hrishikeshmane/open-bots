import { useEffect } from "react";

import { registry } from "../../features";
import type { Command, CommandContext } from "../registry/types";
import { createShortcutMatcher, parseShortcut } from "./shortcuts";

const bindings = registry.commands
  .filter((command) => command.shortcut)
  .map((command) => ({ value: command, chords: parseShortcut(command.shortcut!), ...(command.whileTyping === undefined ? {} : { whileTyping: command.whileTyping }) }));

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/**
 * While the Settings modal is open (`[data-app-modal]`, T3's AppRouteModal) only the commands that
 * say `inModal` fire: the palette, the theme, the shortcut sheet. Everything else would act on the
 * page behind it; an allowlist keeps a command added later out by default.
 */
export function allowedNow(command: Pick<Command, "inModal">, modalOpen: boolean): boolean {
  return !modalOpen || command.inModal === true;
}

/** Runs registered command shortcuts (chords and "g h" sequences). Plain-key shortcuts never fire while typing. */
export function useGlobalShortcuts(context: CommandContext): void {
  useEffect(() => {
    const match = createShortcutMatcher<Command>(bindings);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const modalOpen = document.querySelector("[data-app-modal]") !== null;
      const outcome = match(event, isTyping(event.target), (command) => allowedNow(command, modalOpen) && (!command.when || command.when(context)));
      // A sequence's first key ("g") does nothing else on the page, so it is not swallowed.
      if (outcome === null || outcome.kind === "pending") return;
      event.preventDefault();
      void outcome.value.run(context);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [context]);
}
