/**
 * What Settings › Voice offers, from what this browser has (pure; tests pass the lists):
 *   - the four voice tiles: the best voices for the speech language, this device's own first, then
 *     the browser's default, then the rest; the chosen voice always among them;
 *   - every voice, grouped by language;
 *   - the dictation languages: the server model's when it says, else the browser's own.
 */
import { sortVoices, type BotVoice, type DeviceVoice } from "@open-bots/bot-kit/voice";

export const TILE_COUNT = 4;

/** A voice's key in the tiles and the list. */
export const voiceKey = (voice: BotVoice) => `${voice.lang}|${voice.name}`;

const base = (tag: string) => tag.toLowerCase().replace(/_/gu, "-").split("-")[0] ?? "";

/** "en_US" → "en-US" (Android reports underscores). */
export const normalizeTag = (tag: string) => tag.replace(/_/gu, "-");

/** Does this voice speak `language` ("auto" resolved by the caller; a base code matches any region)? */
export function speaks(voice: Pick<DeviceVoice, "lang">, language: string): boolean {
  const lang = normalizeTag(voice.lang).toLowerCase();
  const wanted = normalizeTag(language).toLowerCase();
  return lang === wanted || base(lang) === base(wanted);
}

/**
 * The tiles: up to four voices for `language`, this device's own before online ones, an exact
 * region match before another region, the browser's default before the rest. Fewer than four
 * speak it: the rest of the list fills in (`matched` says how many speak it). The chosen voice,
 * when it is on this browser, takes the last tile if it isn't already shown.
 */
export function tileVoices<V extends DeviceVoice>(voices: ReadonlyArray<V>, language: string, chosen: BotVoice | null): { readonly tiles: ReadonlyArray<V>; readonly matched: number } {
  const wanted = normalizeTag(language).toLowerCase();
  const rank = (voice: V) => (speaks(voice, language) ? 0 : 4) + (voice.localService ? 0 : 2) + (normalizeTag(voice.lang).toLowerCase() === wanted ? 0 : 1) - (voice.default ? 0.5 : 0);
  const ordered = sortVoices(voices)
    .map((voice, index) => ({ voice, index }))
    .sort((a, b) => rank(a.voice) - rank(b.voice) || a.index - b.index)
    .map(({ voice }) => voice);
  const tiles = ordered.slice(0, TILE_COUNT);
  const picked = chosen === null ? null : (voices.find((voice) => voice.name === chosen.name && voice.lang === chosen.lang) ?? null);
  if (picked !== null && !tiles.includes(picked)) tiles.splice(Math.min(tiles.length, TILE_COUNT - 1), 1, picked);
  return { tiles, matched: voices.filter((voice) => speaks(voice, language)).length };
}

const languageNames = new Intl.DisplayNames(["en"], { type: "language" });
const regionNames = new Intl.DisplayNames(["en"], { type: "region", style: "short" });

/** "en-US" → "English (US)", "pt-BR" → "Portuguese (Brazil)", "de" → "German". */
export function languageName(tag: string): string {
  const normalized = normalizeTag(tag);
  if (normalized === "") return "Unknown language";
  try {
    const locale = new Intl.Locale(normalized);
    const name = languageNames.of(locale.language) ?? normalized;
    const region = locale.region ? (regionNames.of(locale.region) ?? locale.region) : null;
    return region ? `${name} (${region})` : name;
  } catch {
    return normalized;
  }
}

/** Every voice under its language, the languages in name order, each one's own voices first. */
export function voicesByLanguage<V extends DeviceVoice>(voices: ReadonlyArray<V>): ReadonlyArray<{ readonly language: string; readonly voices: ReadonlyArray<V> }> {
  const groups = new Map<string, Array<V>>();
  for (const voice of sortVoices(voices)) {
    const name = languageName(voice.lang);
    groups.set(name, [...(groups.get(name) ?? []), voice]);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b, "en")).map(([language, list]) => ({ language, voices: list }));
}

/**
 * The browser's dictation languages: its own first (`navigator.language`, then the others it
 * lists), then the languages its voices speak. One entry per tag.
 */
export function browserSpeechLanguages(navigatorLanguages: ReadonlyArray<string>, voiceLanguages: ReadonlyArray<string>): ReadonlyArray<string> {
  const seen = new Set<string>();
  const out: Array<string> = [];
  for (const raw of [...navigatorLanguages, ...voiceLanguages]) {
    const tag = normalizeTag(raw.trim());
    if (tag === "" || seen.has(tag.toLowerCase())) continue;
    try {
      new Intl.Locale(tag);
    } catch {
      continue;
    }
    seen.add(tag.toLowerCase());
    out.push(tag);
  }
  return out;
}
