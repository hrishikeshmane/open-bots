/**
 * Shortcuts: one chord like "mod+k", "mod+shift+l", "alt+h", "ctrl+tab" or "?", or a short
 * sequence of plain chords pressed one after another, like "g h" (go home).
 *
 * Matching is T3's (`@t3tools/shared/keybindings` through the adapter): a letter matches the key
 * the layout types, or its physical key when Option types something else ("alt+h" types "˙");
 * digits and punctuation match the physical key, so "?" is Shift+Slash. `mod` is ⌘ on macOS and
 * Ctrl elsewhere; `ctrl` is Control everywhere (Grok's ⌃Tab).
 */
import { matchesKeybindingShortcut, type parseKeybindingShortcut } from "@open-bots/t3-adapter/shared/keybindings";
import * as Schema from "effect/Schema";

type KeybindingShortcut = NonNullable<ReturnType<typeof parseKeybindingShortcut>>;

export interface Chord {
  /** KeyboardEvent.code, e.g. "KeyK", "Digit1", "Slash", "Escape": the chord's identity. */
  readonly code: string;
  readonly mod: boolean;
  readonly ctrl: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
  /** Printable label of the key itself, e.g. "K", "?", "\\", "Esc". */
  readonly label: string;
  /** The same chord as T3 matches it. */
  readonly shortcut: KeybindingShortcut;
}

/** Named keys: [code, label, T3's key]. */
const NAMED: Readonly<Record<string, readonly [code: string, label: string, key: string]>> = {
  enter: ["Enter", "Enter", "enter"],
  return: ["Enter", "Enter", "enter"],
  escape: ["Escape", "Esc", "escape"],
  esc: ["Escape", "Esc", "escape"],
  tab: ["Tab", "Tab", "tab"],
  space: ["Space", "Space", " "],
  backspace: ["Backspace", "⌫", "backspace"],
  delete: ["Delete", "Del", "delete"],
  up: ["ArrowUp", "↑", "arrowup"],
  down: ["ArrowDown", "↓", "arrowdown"],
  left: ["ArrowLeft", "←", "arrowleft"],
  right: ["ArrowRight", "→", "arrowright"],
  arrowup: ["ArrowUp", "↑", "arrowup"],
  arrowdown: ["ArrowDown", "↓", "arrowdown"],
  arrowleft: ["ArrowLeft", "←", "arrowleft"],
  arrowright: ["ArrowRight", "→", "arrowright"],
  home: ["Home", "Home", "home"],
  end: ["End", "End", "end"],
  pageup: ["PageUp", "PgUp", "pageup"],
  pagedown: ["PageDown", "PgDn", "pagedown"],
};

/** Punctuation → [code, needs shift, the unshifted key T3 matches]. */
const PUNCTUATION: Readonly<Record<string, readonly [code: string, shift: boolean, key: string]>> = {
  ",": ["Comma", false, ","],
  "<": ["Comma", true, ","],
  ".": ["Period", false, "."],
  ">": ["Period", true, "."],
  "/": ["Slash", false, "/"],
  "?": ["Slash", true, "/"],
  "\\": ["Backslash", false, "\\"],
  "|": ["Backslash", true, "\\"],
  ";": ["Semicolon", false, ";"],
  ":": ["Semicolon", true, ";"],
  "'": ["Quote", false, "'"],
  '"': ["Quote", true, "'"],
  "[": ["BracketLeft", false, "["],
  "{": ["BracketLeft", true, "["],
  "]": ["BracketRight", false, "]"],
  "}": ["BracketRight", true, "]"],
  "-": ["Minus", false, "-"],
  _: ["Minus", true, "-"],
  "=": ["Equal", false, "="],
  "+": ["Equal", true, "="],
  "`": ["Backquote", false, "`"],
  "~": ["Backquote", true, "`"],
};

export class ShortcutError extends Schema.TaggedError<ShortcutError>()("ShortcutError", { message: Schema.String }) {}

export function parseChord(shortcut: string): Chord {
  // "+" alone (or "mod++") means the plus key.
  const raw = shortcut.trim();
  const parts = raw === "+" ? ["+"] : raw.endsWith("++") ? [...raw.slice(0, -2).split("+"), "+"] : raw.split("+");
  const keyPart = (parts.pop() ?? "").trim();
  const modifiers = new Set(parts.map((part) => part.trim().toLowerCase()));
  for (const modifier of modifiers) {
    if (!["mod", "ctrl", "shift", "alt"].includes(modifier)) {
      throw new ShortcutError({ message: `unknown modifier "${modifier}" in "${shortcut}" (use mod, ctrl, shift, alt)` });
    }
  }
  let code: string;
  let shift = modifiers.has("shift");
  let label: string;
  let key: string;
  const lower = keyPart.toLowerCase();
  if (/^[a-z]$/.test(lower)) {
    code = `Key${lower.toUpperCase()}`;
    label = lower.toUpperCase();
    key = lower;
  } else if (/^[0-9]$/.test(lower)) {
    code = `Digit${lower}`;
    label = lower;
    key = lower;
  } else if (/^f([1-9]|1[0-2])$/.test(lower)) {
    code = lower.toUpperCase();
    label = code;
    key = lower;
  } else if (keyPart in PUNCTUATION) {
    const [punctuationCode, needsShift, unshifted] = PUNCTUATION[keyPart]!;
    code = punctuationCode;
    shift = shift || needsShift;
    label = keyPart;
    key = unshifted;
  } else if (lower in NAMED) {
    [code, label, key] = NAMED[lower]!;
  } else {
    throw new ShortcutError({ message: `unsupported key "${keyPart}" in "${shortcut}"` });
  }
  const mod = modifiers.has("mod");
  const ctrl = modifiers.has("ctrl");
  const alt = modifiers.has("alt");
  return { code, mod, ctrl, shift, alt, label, shortcut: { key, modKey: mod, ctrlKey: ctrl, metaKey: false, shiftKey: shift, altKey: alt } };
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
  if (parts.length > 3) throw new ShortcutError({ message: `a key sequence has at most 3 steps: "${shortcut}"` });
  const chords = parts.map(parseChord);
  if (chords.some((chord) => chord.mod || chord.ctrl || chord.alt)) {
    throw new ShortcutError({ message: `key sequences use plain keys only (no mod/alt): "${shortcut}"` });
  }
  return chords;
}

function canonicalOne(chord: Chord): string {
  return [chord.mod && "mod", chord.ctrl && "ctrl", chord.alt && "alt", chord.shift && "shift", chord.code].filter(Boolean).join("+");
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

/** T3's matcher (`matchesKeybindingShortcut`); `mac` picks what `mod` means. */
export function matchesChord(event: KeyEventLike, chord: Chord, mac = isMac()): boolean {
  return matchesKeybindingShortcut(event, chord.shortcut, mac ? "MacIntel" : "Win32");
}

function formatOne(chord: Chord, mac: boolean): string {
  // A shifted punctuation key is shown as its symbol ("?"), not "⇧/".
  const shiftShown = chord.shift && !(chord.label in PUNCTUATION && PUNCTUATION[chord.label]![1]);
  if (mac) return `${chord.ctrl ? "⌃" : ""}${chord.mod ? "⌘" : ""}${chord.alt ? "⌥" : ""}${shiftShown ? "⇧" : ""}${chord.label}`;
  return [chord.mod || chord.ctrl ? "Ctrl" : null, chord.alt ? "Alt" : null, shiftShown ? "Shift" : null, chord.label].filter(Boolean).join("+");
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
  /** false: never while typing in a field with text, even a mod/alt chord (Command.whileTyping). */
  readonly whileTyping?: boolean;
}

/**
 * Where the key was pressed: on the page, in an empty text field (a chat's message box takes the
 * focus when it opens, so ⌘1…9 and ⌥↑ must still work from it), or in a field with text in it.
 */
export type KeyTarget = "page" | "empty-field" | "field";

export type ShortcutOutcome<T> = { readonly kind: "run"; readonly value: T } | { readonly kind: "pending" } | null;

/** Keys that only modify the next one: they never start, break or finish a sequence. */
export const MODIFIER_KEYS: ReadonlySet<string> = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Fn", "OS"]);

/**
 * The key → shortcut state machine (pure, so tests drive it with plain events). Single chords
 * win at once; a sequence's first key arms it and each next key must follow within
 * SEQUENCE_TIMEOUT_MS (any other key disarms it). Plain keys and sequences fire only on the page,
 * never in a field; a `whileTyping: false` chord not in a field with text; `enabled` is the
 * command's `when`. "pending": the key started or continued a sequence; `cancel()` disarms it.
 */
export function createShortcutMatcher<T>(bindings: ReadonlyArray<ShortcutBinding<T>>, mac?: boolean) {
  let pending: { readonly step: number; readonly candidates: ReadonlyArray<ShortcutBinding<T>>; readonly at: number } | null = null;
  const matches = (event: KeyEventLike, chord: Chord) => matchesChord(event, chord, mac);
  const match = (event: KeyEventLike & { readonly timeStamp: number }, target: KeyTarget, enabled: (value: T) => boolean = () => true): ShortcutOutcome<T> => {
    if (MODIFIER_KEYS.has(event.key)) return null;
    const typing = target !== "page";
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
      if (typing && !chord.mod && !chord.ctrl && !chord.alt) continue;
      if (target === "field" && binding.whileTyping === false) continue;
      if (!enabled(binding.value)) continue;
      return { kind: "run", value: binding.value };
    }
    if (typing) return null;
    const starts = bindings.filter((binding) => binding.chords.length > 1 && matches(event, binding.chords[0]!));
    if (starts.length === 0) return null;
    pending = { step: 1, candidates: starts, at: event.timeStamp };
    return { kind: "pending" };
  };
  return Object.assign(match, { cancel: () => void (pending = null) });
}
