import { fuzzyScore } from "@open-bots/bot-kit/search";

import type { Command as RegistryCommand, CommandContext } from "../registry/types";
import { matchesChord, parseChord, type KeyEventLike } from "./shortcuts";

export interface PaletteItem {
  readonly value: string;
  readonly command: RegistryCommand;
}

export interface PaletteGroup {
  readonly value: string;
  readonly items: ReadonlyArray<PaletteItem>;
}

/**
 * The palette's list: commands that apply now (`when`) and are listed (`palette !== false`),
 * fuzzy-matched on title, then keywords, then group (bot-kit `fuzzyScore`). With a query, the
 * best matches come first and groups follow their best match; without one, registration order.
 */
export function filterCommands(
  commands: ReadonlyArray<RegistryCommand>,
  query: string,
  context: CommandContext,
): ReadonlyArray<PaletteGroup> {
  const scored: Array<{ readonly command: RegistryCommand; readonly score: number; readonly position: number }> = [];
  commands.forEach((command, position) => {
    if (command.palette === false) return;
    if (command.when && !command.when(context)) return;
    const score = fuzzyScore(query, [command.title, (command.keywords ?? []).join(" "), command.group ?? ""]);
    if (score !== null) scored.push({ command, score, position });
  });
  const empty = query.trim() === "";
  const ranked = empty ? scored : scored.toSorted((a, b) => b.score - a.score || a.position - b.position);
  const groups = new Map<string, Array<PaletteItem>>();
  for (const { command } of ranked) {
    const group = command.group ?? "Commands";
    groups.set(group, [...(groups.get(group) ?? []), { value: command.id, command }]);
  }
  const list = [...groups].map(([value, items]) => ({ value, items }));
  if (!empty) return list;
  // Nothing typed: the first screen leads with where to go and what needs doing, then the rest.
  const rank = (group: string) => {
    const index = EMPTY_GROUP_ORDER.indexOf(group);
    return index === -1 ? EMPTY_GROUP_ORDER.length : index;
  };
  return list.toSorted((a, b) => rank(a.value) - rank(b.value));
}

/**
 * Entries of sources that match the query themselves (message search): kept in their order, grouped,
 * after everything ranked; `when` and `palette: false` still apply.
 */
export function matchedGroups(commands: ReadonlyArray<RegistryCommand>, context: CommandContext): ReadonlyArray<PaletteGroup> {
  const groups = new Map<string, Array<PaletteItem>>();
  for (const command of commands) {
    if (command.palette === false || (command.when && !command.when(context))) continue;
    const group = command.group ?? "Commands";
    groups.set(group, [...(groups.get(group) ?? []), { value: command.id, command }]);
  }
  return [...groups].map(([value, items]) => ({ value, items }));
}

/**
 * The whole list (T3 #24343's rules): the ranked commands, then the self-matching sources'
 * entries (messages) strictly below them, so late message results never move a row above;
 * a quoted query (`messagesOnly`) lists only those.
 */
export function paletteGroups(
  ranked: ReadonlyArray<RegistryCommand>,
  matched: ReadonlyArray<RegistryCommand>,
  query: { readonly raw: string; readonly messagesOnly: boolean },
  context: CommandContext,
): ReadonlyArray<PaletteGroup> {
  return [...(query.messagesOnly ? [] : filterCommands(ranked, query.raw, context)), ...matchedGroups(matched, context)];
}

/** Group order of the empty palette; groups not listed follow in registration order. */
export const EMPTY_GROUP_ORDER: ReadonlyArray<string> = ["Bots", "Actions", "Settings"];

/**
 * Everything the palette ranks: "top" sources (the Bots) before the registered commands, the
 * other sources after. Until the user types, the palette is Grok's short list: the top sources,
 * then only the commands that say `rest`, in that order (the rest appear once typed).
 */
export function listedCommands(input: {
  readonly top: ReadonlyArray<RegistryCommand>;
  readonly registered: ReadonlyArray<RegistryCommand>;
  readonly bottom: ReadonlyArray<RegistryCommand>;
  readonly typing: boolean;
}): ReadonlyArray<RegistryCommand> {
  if (input.typing) return [...input.top, ...input.registered, ...input.bottom];
  const atRest = input.registered.filter((command) => command.rest !== undefined).toSorted((a, b) => a.rest! - b.rest!);
  return [...input.top, ...atRest];
}

/**
 * A key the palette answers itself: a source command's shortcut (⌘1…⌘9 on the Bots), which the
 * global shortcuts never see while the palette's field has the focus. Null for any other key.
 */
export function commandForKey(event: KeyEventLike, commands: ReadonlyArray<RegistryCommand>, mac?: boolean): RegistryCommand | null {
  return commands.find((command) => command.shortcut !== undefined && !command.shortcut.includes(" ") && matchesChord(event, parseChord(command.shortcut), mac)) ?? null;
}
