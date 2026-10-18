import { fuzzyScore } from "@open-bots/bot-kit/search";

import type { Command as RegistryCommand, CommandContext } from "../registry/types";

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

/** Group order of the empty palette; groups not listed follow in registration order. */
export const EMPTY_GROUP_ORDER: ReadonlyArray<string> = ["Jump to", "Actions", "Bots", "Navigation", "Settings"];
