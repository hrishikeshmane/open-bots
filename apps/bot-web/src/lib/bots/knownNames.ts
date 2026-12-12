/**
 * The names Bots last showed, per slug, in this browser: a load names each Bot from here until its
 * bot.json is read, instead of the folder's slug ("level-check" for a moment, then "Level Check").
 * Every place that names a Bot goes through `botName`. The faces keep their own last look
 * (roster parts.tsx).
 */
import { anySignedOut } from "../../connection/keptData";

const NAMES_KEY = "openbots:roster-names";
/** The looks the sidebar's rows last showed, per slug (roster parts.tsx keeps them; they go with the names). */
export const LOOKS_KEY = "openbots:roster-looks";
let names: Record<string, string> | null = null;

function storedNames(): Record<string, string> {
  if (names !== null) return names;
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(NAMES_KEY) ?? "{}");
    names = parsed !== null && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    names = {}; // storage unavailable or unreadable: start empty
  }
  return names;
}

export function knownName(slug: string): string | null {
  const name = storedNames()[slug];
  return typeof name === "string" ? name : null;
}

export function rememberName(slug: string, name: string): void {
  const all = storedNames();
  if (all[slug] === name) return;
  all[slug] = name;
  // A signed-out browser writes no Bot's name down (a page still open behind the signed-out screen would put them back).
  if (anySignedOut()) return;
  try {
    window.localStorage.setItem(NAMES_KEY, JSON.stringify(all));
  } catch {
    // storage full or unavailable: this tab still has it
  }
}

/** Forgets every remembered name and look (this browser was signed out, or kept them too long: keptDataGuard.ts). */
export function forgetKnownNames(): void {
  names = {};
  try {
    window.localStorage.removeItem(NAMES_KEY);
    window.localStorage.removeItem(LOOKS_KEY);
  } catch {
    // storage unavailable: nothing was kept
  }
}

/**
 * What to call a Bot: its spec's name; until its bot.json is read, the name this browser last
 * showed for it; a slug only for a Bot this browser has never seen named.
 */
export function botName(record: { readonly slug: string; readonly spec: { readonly name: string } | null } | null, slug: string = record?.slug ?? ""): string {
  if (record?.spec) {
    rememberName(record.slug, record.spec.name);
    return record.spec.name;
  }
  return knownName(slug) ?? slug;
}
