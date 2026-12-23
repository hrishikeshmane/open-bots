/**
 * Text a person can't see: zero-width and format characters, bidi controls, Unicode tag
 * characters (invisible ASCII "smuggling"), fillers and stray controls. The import preview
 * renders them as visible chips (`revealSegments`), and the lint reports them, so what the
 * owner reads is exactly what the agent will be told (research 15 §2.6, T1). Every plan that
 * writes a spec strips them (`stripHiddenJson`), so they never reach the persona files.
 */
import { formatSpecPath } from "../domain/index.ts";

/** Names for the characters people actually smuggle. Others print as their code point. */
const NAMES: Readonly<Record<number, string>> = {
  0x00ad: "SOFT HYPHEN",
  0x034f: "COMBINING GRAPHEME JOINER",
  0x061c: "ARABIC LETTER MARK",
  0x115f: "HANGUL CHOSEONG FILLER",
  0x1160: "HANGUL JUNGSEONG FILLER",
  0x17b4: "KHMER VOWEL INHERENT AQ",
  0x17b5: "KHMER VOWEL INHERENT AA",
  0x180e: "MONGOLIAN VOWEL SEPARATOR",
  0x200b: "ZERO WIDTH SPACE",
  0x200c: "ZERO WIDTH NON-JOINER",
  0x200d: "ZERO WIDTH JOINER",
  0x200e: "LEFT-TO-RIGHT MARK",
  0x200f: "RIGHT-TO-LEFT MARK",
  0x2028: "LINE SEPARATOR",
  0x2029: "PARAGRAPH SEPARATOR",
  0x202a: "LEFT-TO-RIGHT EMBEDDING",
  0x202b: "RIGHT-TO-LEFT EMBEDDING",
  0x202c: "POP DIRECTIONAL FORMATTING",
  0x202d: "LEFT-TO-RIGHT OVERRIDE",
  0x202e: "RIGHT-TO-LEFT OVERRIDE",
  0x2060: "WORD JOINER",
  0x2061: "FUNCTION APPLICATION",
  0x2062: "INVISIBLE TIMES",
  0x2063: "INVISIBLE SEPARATOR",
  0x2064: "INVISIBLE PLUS",
  0x2066: "LEFT-TO-RIGHT ISOLATE",
  0x2067: "RIGHT-TO-LEFT ISOLATE",
  0x2068: "FIRST STRONG ISOLATE",
  0x2069: "POP DIRECTIONAL ISOLATE",
  0x2800: "BRAILLE PATTERN BLANK",
  0x3164: "HANGUL FILLER",
  0xfeff: "ZERO WIDTH NO-BREAK SPACE",
  0xffa0: "HALFWIDTH HANGUL FILLER",
};

const isTag = (codePoint: number) => codePoint >= 0xe0000 && codePoint <= 0xe007f;
/** VS1–16 (U+FE00–FE0F) and the supplement VS17–256 (U+E0100–E01EF): 256 values, a byte each. */
const isSelector = (codePoint: number) => (codePoint >= 0xfe00 && codePoint <= 0xfe0f) || (codePoint >= 0xe0100 && codePoint <= 0xe01ef);
/** The byte a variation selector encodes ("emoji smuggling": VS1–16 are 0–15, VS17–256 are 16–255). */
const selectorByte = (codePoint: number) => (codePoint <= 0xfe0f ? codePoint - 0xfe00 : codePoint - 0xe0100 + 16);
const PICTOGRAPHIC = /\p{Extended_Pictographic}/u;
/** Has an emoji form (pictographs, plus #, *, digits for keycaps, ©, ™…): FE0E/FE0F pick text or emoji style. */
const EMOJI_BASE = /\p{Emoji}/u;
const FORMAT = /^[\p{Cf}\p{Zl}\p{Zp}]$/u;

/** A code point that renders as nothing (or as nothing visible) in running text. */
function invisible(codePoint: number): boolean {
  if (codePoint === 0x09 || codePoint === 0x0a || codePoint === 0x0d) return false; // tab and newlines are visible layout
  if (codePoint < 0x20 || (codePoint >= 0x7f && codePoint < 0xa0)) return true; // C0/C1 controls
  if (codePoint in NAMES) return true;
  if (isTag(codePoint) || isSelector(codePoint)) return true;
  return FORMAT.test(String.fromCodePoint(codePoint));
}

export interface HiddenChar {
  readonly codePoint: number;
  /** "U+200B ZERO WIDTH SPACE" */
  readonly name: string;
}

export function describeCodePoint(codePoint: number): string {
  const hex = `U+${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;
  if (NAMES[codePoint]) return `${hex} ${NAMES[codePoint]}`;
  if (isSelector(codePoint)) return `${hex} VARIATION SELECTOR-${selectorByte(codePoint) + 1}`;
  if (isTag(codePoint)) {
    const ascii = codePoint - 0xe0000;
    return ascii >= 0x20 && ascii < 0x7f ? `${hex} TAG "${String.fromCharCode(ascii)}"` : `${hex} TAG`;
  }
  return hex;
}

/** The only emoji tag sequences (🏴 + tags + CANCEL TAG): England, Scotland and Wales. */
const RGI_TAG_FLAGS = new Set(["gbeng", "gbsct", "gbwls"]);

/**
 * Which code points are hidden, in one pass. Emoji sequences legitimately use ZWJ (👩‍💻), tags
 * (the England, Scotland and Wales flags, nothing else) and FE0E/FE0F right after a character
 * with an emoji form (❤️, ☺︎, 1️⃣), so those are visible; every other variation selector can
 * carry a byte ("emoji smuggling") and is hidden, like everything else invisible. A run of tags
 * is classified once (linear even for a flood of them).
 */
function hiddenMask(points: ReadonlyArray<number>): ReadonlyArray<boolean> {
  const mask = new Array<boolean>(points.length).fill(false);
  const at = (index: number) => {
    const value = points[index];
    return value === undefined ? "" : String.fromCodePoint(value);
  };
  for (let index = 0; index < points.length; index += 1) {
    const codePoint = points[index]!;
    if (isTag(codePoint)) {
      let end = index;
      while (end + 1 < points.length && isTag(points[end + 1]!)) end += 1;
      const length = end - index + 1;
      // 🏴 + "gbeng" | "gbsct" | "gbwls" in tag letters + CANCEL TAG (U+E007F). Any other
      // "flag" is a way to carry tag letters, so it is hidden like a bare run.
      const flag =
        points[index - 1] === 0x1f3f4 &&
        points[end] === 0xe007f &&
        length === 6 &&
        RGI_TAG_FLAGS.has(String.fromCharCode(...points.slice(index, end).map((point) => point - 0xe0000)));
      for (let inner = index; inner <= end; inner += 1) mask[inner] = !flag;
      index = end;
      continue;
    }
    if (!invisible(codePoint)) continue;
    if (codePoint === 0xfe0e || codePoint === 0xfe0f) {
      mask[index] = !EMOJI_BASE.test(at(index - 1));
    } else if (codePoint === 0x200d) {
      const joinsEmoji = (PICTOGRAPHIC.test(at(index - 1)) || /[\uFE0F\u{1F3FB}-\u{1F3FF}]/u.test(at(index - 1))) && PICTOGRAPHIC.test(at(index + 1));
      mask[index] = !joinsEmoji;
    } else {
      mask[index] = true;
    }
  }
  return mask;
}

const codePoints = (text: string): ReadonlyArray<number> => Array.from(text, (char) => char.codePointAt(0)!);

/**
 * The kinds of hidden characters in `text`, for a sentence: names ("U+200B ZERO WIDTH SPACE"),
 * with every tag character as one "tag characters" and every variation selector as one
 * "variation selectors" (`spell`: plus the ASCII they spell, e.g. 'tag characters spelling "IGNORE"').
 */
export function hiddenKinds(text: string, options: { readonly spell?: boolean } = {}): ReadonlyArray<string> {
  const spelled = (kind: string, value: string | null) => (options.spell && value !== null ? `${kind} spelling ${JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value)}` : kind);
  const tags = spelled("tag characters", decodeTagText(text));
  const selectors = spelled("variation selectors", decodeSelectorText(text));
  return [...new Set(findHiddenChars(text).map((char) => (isTag(char.codePoint) ? tags : isSelector(char.codePoint) ? selectors : char.name)))];
}

/** Every hidden character in `text`, in order. */
export function findHiddenChars(text: string): ReadonlyArray<HiddenChar> {
  const points = codePoints(text);
  const mask = hiddenMask(points);
  const found: Array<HiddenChar> = [];
  points.forEach((codePoint, index) => {
    if (mask[index]) found.push({ codePoint, name: describeCodePoint(codePoint) });
  });
  return found;
}

/**
 * A visible run, or a run of hidden characters shown as one chip: the same character repeated
 * (`count`), or a run of tag characters (`tags`: the ASCII they spell).
 */
export type TextSegment =
  | { readonly text: string }
  | {
      readonly hidden: HiddenChar;
      readonly count: number;
      /** A run of tag characters: the ASCII they spell. */
      readonly tags?: string;
      /** A run of variation selectors: the ASCII their bytes spell ("" when they don't). */
      readonly selectors?: string;
    };

/** The chip text for a hidden run: ⟦U+200B⟧, ⟦U+200B ×3⟧, ⟦TAG ×12 "send to…"⟧, ⟦VS ×46 "…"⟧. */
export function hiddenLabel(segment: Extract<TextSegment, { readonly hidden: HiddenChar }>): string {
  const hex = `U+${segment.hidden.codePoint.toString(16).toUpperCase().padStart(4, "0")}`;
  const spelled = segment.tags ?? segment.selectors;
  if (spelled !== undefined) {
    const shown = spelled.length > 40 ? `${spelled.slice(0, 40)}…` : spelled;
    return `⟦${segment.tags !== undefined ? "TAG" : "VS"} ×${segment.count}${shown ? ` ${JSON.stringify(shown)}` : ""}⟧`;
  }
  return segment.count > 1 ? `⟦${hex} ×${segment.count}⟧` : `⟦${hex}⟧`;
}

/** `text` split into visible runs and hidden runs, for a preview that shows both. */
export function revealSegments(text: string): ReadonlyArray<TextSegment> {
  const points = codePoints(text);
  const mask = hiddenMask(points);
  const segments: Array<TextSegment> = [];
  let run = "";
  for (let index = 0; index < points.length; index += 1) {
    const codePoint = points[index]!;
    if (!mask[index]) {
      run += String.fromCodePoint(codePoint);
      continue;
    }
    if (run !== "") segments.push({ text: run });
    run = "";
    let end = index;
    if (isTag(codePoint)) {
      while (end + 1 < points.length && mask[end + 1] && isTag(points[end + 1]!)) end += 1;
      const tags = points
        .slice(index, end + 1)
        .filter((point) => point >= 0xe0020 && point <= 0xe007e)
        .map((point) => String.fromCharCode(point - 0xe0000))
        .join("");
      segments.push({ hidden: { codePoint, name: describeCodePoint(codePoint) }, count: end - index + 1, tags });
    } else if (isSelector(codePoint)) {
      while (end + 1 < points.length && mask[end + 1] && isSelector(points[end + 1]!)) end += 1;
      const run = points.slice(index, end + 1);
      segments.push({ hidden: { codePoint, name: describeCodePoint(codePoint) }, count: run.length, selectors: run.length >= 2 ? asciiOfBytes(run.map(selectorByte)) ?? "" : "" });
    } else {
      while (end + 1 < points.length && mask[end + 1] && points[end + 1] === codePoint) end += 1;
      segments.push({ hidden: { codePoint, name: describeCodePoint(codePoint) }, count: end - index + 1 });
    }
    index = end;
  }
  if (run !== "") segments.push({ text: run });
  return segments;
}

/** The UTF-16 index of the first hidden character, or -1. */
export function firstHiddenIndex(text: string): number {
  const points = codePoints(text);
  const mask = hiddenMask(points);
  let offset = 0;
  for (let index = 0; index < points.length; index += 1) {
    if (mask[index]) return offset;
    offset += points[index]! > 0xffff ? 2 : 1;
  }
  return -1;
}

/**
 * `text` without its hidden characters: exactly what `findHiddenChars` reports and the preview
 * shows as chips (tag characters, bidi controls, zero-width and format characters, fillers,
 * stray controls), so emoji ZWJ sequences and the three tag flags stay. A Unicode line or
 * paragraph separator becomes a newline. Persona text is written through this, so what the
 * agent reads is what the owner sees.
 */
export function stripHiddenChars(text: string): string {
  const points = codePoints(text);
  const mask = hiddenMask(points);
  if (!mask.includes(true)) return text;
  let out = "";
  points.forEach((codePoint, index) => {
    if (!mask[index]) out += String.fromCodePoint(codePoint);
    else if (codePoint === 0x2028 || codePoint === 0x2029) out += "\n";
  });
  return out;
}

/** Every string value of a JSON value (an encoded spec) through `stripHiddenChars`; keys stay. */
export function stripHiddenJson(value: unknown): unknown {
  if (typeof value === "string") return stripHiddenChars(value);
  if (Array.isArray(value)) return value.map(stripHiddenJson);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, stripHiddenJson(entry)]));
  }
  return value;
}

export interface HiddenInField {
  /** Where, e.g. "persona.rules". */
  readonly path: string;
  /** How many hidden characters. */
  readonly count: number;
  /** The distinct chips, as the preview draws them: ⟦U+200B ×2⟧, ⟦TAG ×6 "IGNORE"⟧. */
  readonly chips: ReadonlyArray<string>;
}

/** The strings of a JSON value that hold hidden characters (what `stripHiddenJson` removes), in order. */
export function hiddenInJson(value: unknown, path: ReadonlyArray<string | number> = []): ReadonlyArray<HiddenInField> {
  if (typeof value === "string") {
    const hidden = revealSegments(value).filter((segment) => "hidden" in segment);
    if (hidden.length === 0) return [];
    return [
      {
        path: formatSpecPath(path),
        count: hidden.reduce((sum, segment) => sum + segment.count, 0),
        chips: [...new Set(hidden.map(hiddenLabel))],
      },
    ];
  }
  if (Array.isArray(value)) return value.flatMap((entry, index) => hiddenInJson(entry, [...path, index]));
  if (value !== null && typeof value === "object") return Object.entries(value).flatMap(([key, entry]) => hiddenInJson(entry, [...path, key]));
  return [];
}

/** `text` with each hidden run spelled out as ⟦U+200B⟧ (safe to show anywhere). */
export function revealText(text: string): string {
  return revealSegments(text)
    .map((segment) => ("text" in segment ? segment.text : hiddenLabel(segment)))
    .join("");
}

const spelled = (char: string) => `⟦U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟧`;
/** A joiner between two letters that aren't Latin, Greek or Cyrillic (Persian, Hindi…): spelling, not hiding. */
const SPELLING_JOINER = /(?<=(?![\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])[\p{L}\p{M}])([\u200c\u200d])(?=(?![\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])[\p{L}\p{M}])/u;

/**
 * What a card shows of the call it asks about: hidden and reordering characters spelled out, so it
 * never reads as another call. A command or a path also spells out a carriage return and every
 * space that isn't the plain one (a shell takes "a\u00a0b" as one word); `prose` (a message, a page)
 * keeps those, and the joiners some scripts are written with.
 */
export function visibleText(text: string, { prose = false }: { readonly prose?: boolean } = {}): string {
  if (!prose) return revealText(text).replace(/\r|(?! )\p{Zs}/gu, spelled);
  return text
    .split(SPELLING_JOINER)
    .map((part, index) => (index % 2 === 1 ? part : revealText(part)))
    .join("");
}

/** Bytes as text when they are printable ASCII (a smuggled instruction), else null. */
function asciiOfBytes(bytes: ReadonlyArray<number>): string | null {
  return bytes.every((byte) => (byte >= 0x20 && byte < 0x7f) || byte === 0x0a) ? String.fromCharCode(...bytes) : null;
}

/**
 * The ASCII that hidden variation selectors spell ("emoji smuggling": a byte per selector, e.g.
 * after "Hello" or an emoji), or null when there is none or it isn't text. Visible FE0E/FE0F
 * (an emoji's style) are left out.
 */
export function decodeSelectorText(text: string): string | null {
  const points = codePoints(text);
  const mask = hiddenMask(points);
  const bytes = points.flatMap((codePoint, index) => (mask[index] && isSelector(codePoint) ? [selectorByte(codePoint)] : []));
  return bytes.length >= 2 ? asciiOfBytes(bytes) : null;
}

/** The ASCII a run of tag characters spells ("ASCII smuggling"), or null when there is none. */
export function decodeTagText(text: string): string | null {
  const decoded = [...text]
    .map((char) => char.codePointAt(0)!)
    .filter((codePoint) => codePoint >= 0xe0020 && codePoint <= 0xe007e)
    .map((codePoint) => String.fromCharCode(codePoint - 0xe0000))
    .join("");
  return decoded.length >= 2 ? decoded : null;
}

/** Scripts that have Latin look-alikes; a word mixing two of them is a homoglyph trick. */
const CONFUSABLE_SCRIPTS: ReadonlyArray<readonly [name: string, test: RegExp]> = [
  ["Latin", /\p{Script=Latin}/u],
  ["Cyrillic", /\p{Script=Cyrillic}/u],
  ["Greek", /\p{Script=Greek}/u],
  ["Armenian", /\p{Script=Armenian}/u],
  ["Cherokee", /\p{Script=Cherokee}/u],
];

/** The confusable scripts the letters of `word` come from (Latin, Cyrillic, Greek…). */
export function scriptsOf(word: string): ReadonlyArray<string> {
  const scripts = new Set<string>();
  for (const char of word) {
    if (!/\p{L}/u.test(char)) continue;
    for (const [name, test] of CONFUSABLE_SCRIPTS) if (test.test(char)) scripts.add(name);
  }
  return [...scripts];
}

/**
 * The letters of a mixed-script word that aren't Latin, spelled out, e.g. 'Cyrillic "С" (U+0421)'
 * for "Сhief": the impostor looks exactly like the letter it imitates, so it must be named.
 */
export function describeImpostors(word: string): string {
  const seen = new Set<string>();
  const parts: Array<string> = [];
  for (const char of word) {
    if (seen.has(char) || !/\p{L}/u.test(char) || /\p{Script=Latin}/u.test(char)) continue;
    seen.add(char);
    const script = CONFUSABLE_SCRIPTS.find(([, test]) => test.test(char))?.[0];
    if (script) parts.push(`${script} "${char}" (U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")})`);
  }
  return parts.slice(0, 4).join(", ");
}

/** Words (letters and marks) that mix two confusable scripts, e.g. "Сhief" with a Cyrillic С. */
export function mixedScriptWords(text: string): ReadonlyArray<{ readonly word: string; readonly scripts: ReadonlyArray<string> }> {
  const words = text.match(/[\p{L}\p{M}]+/gu) ?? [];
  const found: Array<{ word: string; scripts: ReadonlyArray<string> }> = [];
  const seen = new Set<string>();
  for (const word of words) {
    const scripts = scriptsOf(word);
    if (scripts.length > 1 && !seen.has(word)) {
      seen.add(word);
      found.push({ word, scripts });
    }
  }
  return found;
}

/** Cyrillic and Greek letters that are drawn like a Latin one (UTS #39 confusables, the common subset). */
const LATIN_LOOKALIKES: Readonly<Record<string, string>> = {
  А: "A", а: "a", В: "B", Е: "E", е: "e", К: "K", к: "k", М: "M", Н: "H", О: "O", о: "o", Р: "P", р: "p",
  С: "C", с: "c", Т: "T", у: "y", Х: "X", х: "x", І: "I", і: "i", Ј: "J", ј: "j", Ѕ: "S", ѕ: "s", Ԛ: "Q",
  ԛ: "q", Ԝ: "W", ԝ: "w", ӏ: "l", Һ: "h", һ: "h", Ү: "Y", Ь: "b",
  Α: "A", Β: "B", Ε: "E", Ζ: "Z", Η: "H", Ι: "I", Κ: "K", Μ: "M", Ν: "N", Ο: "O", ο: "o", Ρ: "P", Τ: "T",
  Υ: "Y", Χ: "X", ν: "v", ι: "i",
};

/** Letter → prototype for a code point and its lowercase form (Cherokee has small letters). */
function lookalikeTable(entries: ReadonlyArray<readonly [codePoint: number, ascii: string]>): Record<string, string> {
  return Object.fromEntries(entries.flatMap(([codePoint, ascii]) => {
    const letter = String.fromCodePoint(codePoint);
    return [[letter, ascii], [letter.toLowerCase(), ascii]];
  }));
}

/**
 * More letters drawn like an ASCII one (UTS #39 confusables, the common subset): Latin extended,
 * IPA and small capitals (Latin script, so the mixed-script check can't see them), and more
 * Cyrillic, Greek, Armenian, Cherokee and Lisu. Fullwidth and mathematical letters come from NFKC.
 */
const ASCII_LOOKALIKES: Readonly<Record<string, string>> = {
  ɑ: "a", ƅ: "b", ꞵ: "b", ᴄ: "c", ԁ: "d", ҽ: "e", ſ: "f", ɡ: "g", ց: "g", հ: "h", ı: "i", ɩ: "i", ꙇ: "i", ȷ: "j", ϳ: "j",
  ĸ: "k", ᴋ: "k", κ: "k", ǀ: "l", ո: "n", ᴏ: "o", օ: "o", ρ: "p", գ: "q", г: "r", ꜱ: "s", ᴛ: "t", ᴜ: "u", ʋ: "u",
  υ: "u", ս: "u", ᴠ: "v", ѵ: "v", ᴡ: "w", ʏ: "y", ү: "y", ɣ: "y", γ: "y", ᴢ: "z",
  // The other small capitals (ᴄ ᴋ ᴏ ᴛ ᴜ ᴠ ᴡ ᴢ ʏ ꜱ above).
  ᴀ: "a", ʙ: "b", ᴅ: "d", ᴇ: "e", ɢ: "g", ʜ: "h", ɪ: "i", ᴊ: "j", ʟ: "l", ᴍ: "m", ɴ: "n", ᴘ: "p", ʀ: "r",
  ...lookalikeTable([
    // Cherokee (capital and small letters): Ꭺ GO, Ꮯ TLI, Ꭼ GV… ("ꭺꮯꭼ.com" reads "ace.com").
    [0x13a0, "d"], [0x13a1, "r"], [0x13a2, "t"], [0x13a5, "i"], [0x13a9, "y"], [0x13aa, "a"], [0x13ab, "j"], [0x13ac, "e"],
    [0x13b3, "w"], [0x13b7, "m"], [0x13bb, "h"], [0x13c0, "g"], [0x13c2, "h"], [0x13c3, "z"], [0x13cf, "b"], [0x13d4, "w"],
    [0x13da, "s"], [0x13de, "l"], [0x13df, "c"], [0x13e2, "p"], [0x13e6, "k"], [0x13f4, "b"],
    // Lisu (the Fraser letters drawn like Latin capitals; "ꓲnstagram.com").
    [0xa4d0, "b"], [0xa4d1, "p"], [0xa4d3, "d"], [0xa4d4, "t"], [0xa4d6, "g"], [0xa4d7, "k"], [0xa4d9, "j"], [0xa4da, "c"],
    [0xa4dc, "z"], [0xa4df, "m"], [0xa4e0, "n"], [0xa4e1, "l"], [0xa4e2, "s"], [0xa4e3, "r"], [0xa4e6, "v"], [0xa4e7, "h"],
    [0xa4ea, "w"], [0xa4eb, "x"], [0xa4ec, "y"], [0xa4ee, "a"], [0xa4f0, "e"], [0xa4f2, "i"], [0xa4f3, "o"], [0xa4f4, "u"],
  ]),
};

const prototypeOf = (char: string): string => ASCII_LOOKALIKES[char] ?? LATIN_LOOKALIKES[char] ?? char;

/**
 * The UTS #39-style skeleton of `text`: each character as the ASCII letter it is drawn like
 * (NFKC first, so "ｇ" and "𝗀" are "g"), others unchanged. "ɡoogle-docs.com" → "google-docs.com".
 */
export function asciiSkeleton(text: string): string {
  return [...text].map((char) => [...char.normalize("NFKC")].map(prototypeOf).join("")).join("");
}

/**
 * What a non-ASCII text imitates: its skeleton when that is plain ASCII and differs ("ɡoogle-docs.com"
 * reads like "google-docs.com"), with the impostor letters named, or null ("bücher.de" reads as itself).
 */
export function asciiLookalike(text: string): { readonly reads: string; readonly impostors: string } | null {
  if (!/[^\x20-\x7e]/.test(text)) return null;
  const reads = asciiSkeleton(text);
  if (reads === text || /[^\x20-\x7e]/.test(reads)) return null;
  const impostors = [...new Set([...text].filter((char) => /[^\x20-\x7e]/.test(char)))]
    .slice(0, 4)
    .map((char) => `"${char}" (U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}) for "${asciiSkeleton(char)}"`)
    .join(", ");
  return { reads, impostors };
}

/**
 * Words written wholly in Cyrillic or Greek that impersonate a Latin word: every letter is drawn
 * like a Latin one ("аррӏе" reads "apple"), and the text has no other word in that script, so it
 * is not someone writing Russian or Greek. "Москва Bot" or "Кора помощник" is a name in its own
 * script, not a look-alike; mixed-script words ("Сhief") are `mixedScriptWords`.
 */
export function wholeScriptLookalikes(text: string): ReadonlyArray<{ readonly word: string; readonly reads: string }> {
  const words = [...new Set(text.match(/[\p{L}\p{M}]+/gu) ?? [])];
  const scriptOf = (word: string) => {
    const scripts = /\p{Script=Latin}/u.test(word) ? [] : scriptsOf(word);
    return scripts.length === 1 && (scripts[0] === "Cyrillic" || scripts[0] === "Greek") ? scripts[0] : null;
  };
  const impersonates = (word: string) => [...word].length >= 3 && [...word].every((letter) => letter in LATIN_LOOKALIKES);
  const genuine = new Set(words.filter((word) => scriptOf(word) !== null && !impersonates(word)).map(scriptOf));
  return words
    .filter((word) => scriptOf(word) !== null && !genuine.has(scriptOf(word)) && impersonates(word))
    .map((word) => ({ word, reads: [...word].map((letter) => LATIN_LOOKALIKES[letter] ?? letter).join("") }));
}
