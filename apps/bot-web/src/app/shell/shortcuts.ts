/**
 * Shortcuts: one chord like "mod+k", "mod+shift+l", "alt+h" or "?", or a short
 * sequence of plain chords pressed one after another, like "g h" (go home).
 *
 * Matching uses `KeyboardEvent.code` (the physical key), not `key`: on macOS
 * Option changes `key` ("alt+h" types "˙") and shifted keys change it too
 * ("?" is shift+Slash), so `key` comparisons silently never fire. `mod` is ⌘
 * on macOS and Ctrl elsewhere. Layout note: codes follow the US layout.
 */
export interface Chord {
  /** KeyboardEvent.code, e.g. "KeyK", "Digit1", "Slash", "Escape". */
  readonly code: string;
  readonly mod: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
  /** Printable label of the key itself, e.g. "K", "?", "\\", "Esc". */
  readonly label: string;
}

const NAMED: Readonly<Record<string, readonly [code: string, label: string]>> = {
  enter: ["Enter", "Enter"],
  return: ["Enter", "Enter"],
  escape: ["Escape", "Esc"],
  esc: ["Escape", "Esc"],
  tab: ["Tab", "Tab"],
  space: ["Space", "Space"],
  backspace: ["Backspace", "⌫"],
  delete: ["Delete", "Del"],
  up: ["ArrowUp", "↑"],
  down: ["ArrowDown", "↓"],
  left: ["ArrowLeft", "←"],
  right: ["ArrowRight", "→"],
  arrowup: ["ArrowUp", "↑"],
  arrowdown: ["ArrowDown", "↓"],
  arrowleft: ["ArrowLeft", "←"],
  arrowright: ["ArrowRight", "→"],
  home: ["Home", "Home"],
  end: ["End", "End"],
  pageup: ["PageUp", "PgUp"],
  pagedown: ["PageDown", "PgDn"],
};

/** Punctuation → [code, needs shift]. */
const PUNCTUATION: Readonly<Record<string, readonly [code: string, shift: boolean]>> = {
  ",": ["Comma", false],
  "<": ["Comma", true],
  ".": ["Period", false],
  ">": ["Period", true],
  "/": ["Slash", false],
  "?": ["Slash", true],
  "\\": ["Backslash", false],
  "|": ["Backslash", true],
  ";": ["Semicolon", false],
  ":": ["Semicolon", true],
  "'": ["Quote", false],
  '"': ["Quote", true],
  "[": ["BracketLeft", false],
  "{": ["BracketLeft", true],
  "]": ["BracketRight", false],
  "}": ["BracketRight", true],
  "-": ["Minus", false],
  _: ["Minus", true],
  "=": ["Equal", false],
  "+": ["Equal", true],
  "`": ["Backquote", false],
  "~": ["Backquote", true],
};

export class ShortcutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShortcutError";
  }
}

export function parseChord(shortcut: string): Chord {
  // "+" alone (or "mod++") means the plus key.
  const raw = shortcut.trim();
  const parts = raw === "+" ? ["+"] : raw.endsWith("++") ? [...raw.slice(0, -2).split("+"), "+"] : raw.split("+");
  const keyPart = (parts.pop() ?? "").trim();
  const modifiers = new Set(parts.map((part) => part.trim().toLowerCase()));
  for (const modifier of modifiers) {
    if (!["mod", "shift", "alt"].includes(modifier)) {
      throw new ShortcutError(`unknown modifier "${modifier}" in "${shortcut}" (use mod, shift, alt)`);
    }
  }
  let code: string;
  let shift = modifiers.has("shift");
  let label: string;
  const lower = keyPart.toLowerCase();
  if (/^[a-z]$/.test(lower)) {
    code = `Key${lower.toUpperCase()}`;
    label = lower.toUpperCase();
  } else if (/^[0-9]$/.test(lower)) {
    code = `Digit${lower}`;
    label = lower;
  } else if (/^f([1-9]|1[0-2])$/.test(lower)) {
    code = lower.toUpperCase();
    label = code;
  } else if (keyPart in PUNCTUATION) {
    const [punctuationCode, needsShift] = PUNCTUATION[keyPart]!;
    code = punctuationCode;
    shift = shift || needsShift;
    label = keyPart;
  } else if (lower in NAMED) {
    [code, label] = NAMED[lower]!;
  } else {
    throw new ShortcutError(`unsupported key "${keyPart}" in "${shortcut}"`);
  }
  return { code, mod: modifiers.has("mod"), shift, alt: modifiers.has("alt"), label };
}

/** How long the next key of a sequence ("g" then "h") may take. */
export const SEQUENCE_TIMEOUT_MS = 1200;

/**
 * A shortcut's chords: one, or up to three for a sequence ("g h"). Sequence
 * steps are plain keys (no mod/alt), so they never fire while typing.
 */
export function parseShortcut(shortcut: string): ReadonlyArray<Chord> {
  const parts = shortcut.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return [parseChord(shortcut)];
  if (parts.length > 3) throw new ShortcutError(`a key sequence has at most 3 steps: "${shortcut}"`);
  const chords = parts.map(parseChord);
  if (chords.some((chord) => chord.mod || chord.alt)) {
    throw new ShortcutError(`key sequences use plain keys only (no mod/alt): "${shortcut}"`);
  }
  return chords;
}

function canonicalOne(chord: Chord): string {
  return [chord.mod && "mod", chord.alt && "alt", chord.shift && "shift", chord.code].filter(Boolean).join("+");
}

/** A stable identity for duplicate detection: "mod+shift+KeyL", "KeyG KeyH". */
export function canonicalChord(shortcut: string): string {
  return parseShortcut(shortcut).map(canonicalOne).join(" ");
}

export function isMac(platform: string = typeof navigator === "undefined" ? "" : navigator.platform): boolean {
  return /mac|iphone|ipad/i.test(platform);
}

export interface KeyEventLike {
  readonly key: string;
  readonly code: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
}

/** Best-effort code for synthetic events that carry only `key`. */
function codeFromKey(key: string): string | null {
  try {
    return parseChord(key === "+" ? "+" : key).code;
  } catch {
    return null;
  }
}

export function matchesChord(event: KeyEventLike, chord: Chord, mac = isMac()): boolean {
  const code = event.code || codeFromKey(event.key);
  if (code !== chord.code) return false;
  const mod = mac ? event.metaKey : event.ctrlKey;
  const otherCtrl = mac ? event.ctrlKey : event.metaKey;
  return mod === chord.mod && !otherCtrl && event.shiftKey === chord.shift && event.altKey === chord.alt;
}

function formatOne(chord: Chord, mac: boolean): string {
  // A shifted punctuation key is shown as its symbol ("?"), not "⇧/".
  const shiftShown = chord.shift && !(chord.label in PUNCTUATION && PUNCTUATION[chord.label]![1]);
  if (mac) return `${chord.mod ? "⌘" : ""}${chord.alt ? "⌥" : ""}${shiftShown ? "⇧" : ""}${chord.label}`;
  return [chord.mod ? "Ctrl" : null, chord.alt ? "Alt" : null, shiftShown ? "Shift" : null, chord.label].filter(Boolean).join("+");
}

/** Each step's label, e.g. ["⌘K"] or ["G", "H"], for one <Kbd> per step. */
export function shortcutSteps(shortcut: string, mac = isMac()): ReadonlyArray<string> {
  return parseShortcut(shortcut).map((chord) => formatOne(chord, mac));
}

/**
 * Label for display, e.g. "⌘⇧L" / "⌥H" on macOS and "Ctrl+Shift+L" / "Alt+H"
 * elsewhere; a sequence reads "G then H".
 */
export function formatChord(shortcut: string, mac = isMac()): string {
  return shortcutSteps(shortcut, mac).join(" then ");
}

/**
 * A keyboard shortcut shown in text (a description, a hint): hidden on a phone-width or touch-only
 * screen, where it means nothing (QA alpha.12 design note: "Ctrl+Shift+L" in Settings at 390).
 */
export const KEY_HINT_CLASS = "max-sm:hidden pointer-coarse:hidden";

export interface ShortcutBinding<T> {
  readonly value: T;
  readonly chords: ReadonlyArray<Chord>;
  /** false: never while typing, even a mod/alt chord (Command.whileTyping). */
  readonly whileTyping?: boolean;
}

export type ShortcutOutcome<T> = { readonly kind: "run"; readonly value: T } | { readonly kind: "pending" } | null;

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Fn", "OS"]);

/**
 * The key → shortcut state machine (pure, so tests drive it with plain events). Single chords
 * win at once; a sequence's first key arms it and each next key must follow within
 * SEQUENCE_TIMEOUT_MS (any other key disarms it). Plain-key chords never fire while typing;
 * `enabled` is the command's `when`. "pending": the key started or continued a sequence.
 */
export function createShortcutMatcher<T>(bindings: ReadonlyArray<ShortcutBinding<T>>, mac?: boolean) {
  let pending: { readonly step: number; readonly candidates: ReadonlyArray<ShortcutBinding<T>>; readonly at: number } | null = null;
  const matches = (event: KeyEventLike, chord: Chord) => matchesChord(event, chord, mac);
  return (event: KeyEventLike & { readonly timeStamp: number }, typing: boolean, enabled: (value: T) => boolean = () => true): ShortcutOutcome<T> => {
    if (MODIFIER_KEYS.has(event.key)) return null;
    if (pending !== null && event.timeStamp - pending.at <= SEQUENCE_TIMEOUT_MS && !typing) {
      const { step } = pending;
      const next = pending.candidates.filter((binding) => matches(event, binding.chords[step]!));
      pending = null;
      const done = next.find((binding) => binding.chords.length === step + 1 && enabled(binding.value));
      if (done) return { kind: "run", value: done.value };
      const longer = next.filter((binding) => binding.chords.length > step + 1);
      if (longer.length > 0) {
        pending = { step: step + 1, candidates: longer, at: event.timeStamp };
        return { kind: "pending" };
      }
    }
    pending = null;
    for (const binding of bindings) {
      const chord = binding.chords[0]!;
      if (binding.chords.length !== 1 || !matches(event, chord)) continue;
      if (typing && ((!chord.mod && !chord.alt) || binding.whileTyping === false)) continue;
      if (!enabled(binding.value)) continue;
      return { kind: "run", value: binding.value };
    }
    if (typing) return null;
    const starts = bindings.filter((binding) => binding.chords.length > 1 && matches(event, binding.chords[0]!));
    if (starts.length === 0) return null;
    pending = { step: 1, candidates: starts, at: event.timeStamp };
    return { kind: "pending" };
  };
}
