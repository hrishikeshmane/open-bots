/**
 * The `?` sheet's rows, generated from the registered commands (pure, so it is tested without
 * React): grouped by palette group; one row per title (a second key for the same command, like
 * "g h" beside ⌥H for Go home, joins its row); numbered series ("Open pinned Bot 1"…"9" on
 * ⌘1…⌘9) collapse into one row; chords browsers keep for themselves carry a note.
 */
import type { Command } from "../registry/types";
import { canonicalChord } from "./shortcuts";

export interface SheetRow {
  readonly id: string;
  readonly title: string;
  /** Every shortcut of the row; a series lists its first and last. */
  readonly shortcuts: ReadonlyArray<string>;
  /** "1–9" for a collapsed series, else null. */
  readonly range: string | null;
  /** Why a browser tab never delivers it (works in an app window), or null. */
  readonly reserved: string | null;
}

export interface SheetGroup {
  readonly title: string;
  readonly rows: ReadonlyArray<SheetRow>;
}

/**
 * Chords browsers handle before the page sees them (Chrome's reserved accelerators, and the same
 * keys in Firefox and Safari): a tab never receives them, an installed app window does.
 */
const RESERVED: ReadonlyArray<readonly [pattern: RegExp, what: string]> = [
  [/^mod\+Digit[1-9]$/, "switches browser tabs"],
  [/^mod\+KeyN$/, "opens a browser window"],
  [/^mod\+shift\+KeyN$/, "opens a private window"],
  [/^mod\+KeyT$/, "opens a browser tab"],
  [/^mod\+shift\+KeyT$/, "reopens a closed tab"],
  [/^mod\+KeyW$/, "closes the tab"],
  [/^mod\+shift\+KeyW$/, "closes the window"],
  [/^mod\+KeyQ$/, "quits the browser"],
  [/^mod\+(shift\+)?Tab$/, "switches browser tabs"],
];

/** What the browser does with this shortcut instead, or null when the page gets it. */
export function browserReserved(shortcut: string): string | null {
  let canonical: string;
  try {
    canonical = canonicalChord(shortcut);
  } catch {
    return null;
  }
  return RESERVED.find(([pattern]) => pattern.test(canonical))?.[1] ?? null;
}

const SERIES = /^(.*\S)\s+(\d)$/;

interface Draft extends SheetRow {
  /** A numbered command ("Open pinned Bot 3" on "mod+3"): its title base, key prefix and range. */
  readonly series: { readonly base: string; readonly prefix: string; readonly first: number; readonly last: number } | null;
}

export function shortcutSheetGroups(commands: ReadonlyArray<Command>): ReadonlyArray<SheetGroup> {
  const groups = new Map<string, Array<Draft>>();
  for (const command of commands) {
    const shortcut = command.shortcut;
    if (!shortcut) continue;
    const rows = groups.get(command.group ?? "General") ?? [];
    groups.set(command.group ?? "General", rows);
    const reserved = browserReserved(shortcut);
    // The same title again: another key for the same thing.
    const same = rows.findIndex((row) => row.title === command.title && row.series === null);
    if (same !== -1) {
      const row = rows[same]!;
      rows[same] = { ...row, shortcuts: [...row.shortcuts, shortcut], reserved: row.reserved ?? reserved };
      continue;
    }
    const numbered = SERIES.exec(command.title);
    if (numbered && shortcut.endsWith(numbered[2]!)) {
      const base = numbered[1]!;
      const n = Number(numbered[2]);
      const prefix = shortcut.slice(0, -1);
      const previous = rows.at(-1);
      if (previous?.series && previous.series.base === base && previous.series.prefix === prefix && previous.series.last + 1 === n) {
        const series = { ...previous.series, last: n };
        rows[rows.length - 1] = {
          ...previous,
          title: base,
          shortcuts: [previous.shortcuts[0]!, shortcut],
          range: `${series.first}–${n}`,
          reserved: previous.reserved ?? reserved,
          series,
        };
        continue;
      }
      rows.push({ id: command.id, title: command.title, shortcuts: [shortcut], range: null, reserved, series: { base, prefix, first: n, last: n } });
      continue;
    }
    rows.push({ id: command.id, title: command.title, shortcuts: [shortcut], range: null, reserved, series: null });
  }
  return [...groups].map(([title, rows]) => ({ title, rows: rows.map(({ series: _series, ...row }) => row) }));
}
