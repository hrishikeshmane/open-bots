/**
 * The names rows last showed, per slug, in this browser: a load names each row from here until its
 * bot.json is read, instead of the folder's slug ("level-check" for a moment, then "Level Check").
 * The faces keep their own last look (parts.tsx).
 */
const NAMES_KEY = "openbots:roster-names";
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
  try {
    window.localStorage.setItem(NAMES_KEY, JSON.stringify(all));
  } catch {
    // storage full or unavailable: this tab still has it
  }
}
