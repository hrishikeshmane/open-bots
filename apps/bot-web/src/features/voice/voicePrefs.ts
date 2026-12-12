/**
 * This device's voice settings (Settings › Voice), in localStorage `openbots.voice-prefs.v1`, beside
 * the consent document (`openbots.voice.v1`, consentStore.ts). Never sent to the server: voices and
 * microphones are this browser's own, so another device keeps its own.
 *
 *   voice        the reading voice when a Bot has none of its own (null: the browser's default)
 *   speed        Slower, Normal, Faster: the utterance rate 0.85, 1, 1.2 (settings-plus #21)
 *   language     what you speak when you dictate: "auto" (the browser's language) or a BCP 47 tag
 *   microphone   the chosen input's deviceId and its label ("" : the browser's default). One that
 *                isn't plugged in falls back to the default without an error (microphones.ts)
 *   releaseSend  after a held ⌘D, letting go sends the message (releaseSend.ts); off by default
 *
 * A leaf: bot-kit types and React only (importGuard.test.ts).
 */
import type { BotVoice } from "@open-bots/bot-kit/voice";
import { useSyncExternalStore } from "react";

export const VOICE_PREFS_KEY = "openbots.voice-prefs.v1";

export type ReadingSpeed = "slower" | "normal" | "faster";

export const READING_SPEEDS: ReadonlyArray<readonly [ReadingSpeed, string]> = [
  ["slower", "Slower"],
  ["normal", "Normal"],
  ["faster", "Faster"],
];

const RATES: Readonly<Record<ReadingSpeed, number>> = { slower: 0.85, normal: 1, faster: 1.2 };

/** The utterance rate for a speed. */
export function speechRate(speed: ReadingSpeed): number {
  return RATES[speed];
}

export interface VoicePrefs {
  readonly voice: BotVoice | null;
  readonly speed: ReadingSpeed;
  readonly language: string;
  readonly microphone: { readonly id: string; readonly label: string };
  readonly releaseSend: boolean;
}

export const DEFAULT_VOICE_PREFS: VoicePrefs = { voice: null, speed: "normal", language: "auto", microphone: { id: "", label: "" }, releaseSend: false };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number): string | null => (typeof value === "string" && value.length <= max ? value : null);

/** The stored document (its JSON text); anything unreadable falls back field by field. */
export function decodeVoicePrefs(raw: string | null): VoicePrefs {
  let value: unknown = null;
  try {
    value = raw === null ? null : JSON.parse(raw);
  } catch {
    return DEFAULT_VOICE_PREFS;
  }
  if (!isRecord(value) || value.v !== 1) return DEFAULT_VOICE_PREFS;
  const voice = isRecord(value.voice) && text(value.voice.name, 200) !== null && text(value.voice.lang, 64) !== null ? { name: value.voice.name as string, lang: value.voice.lang as string } : null;
  const speed = READING_SPEEDS.some(([id]) => id === value.speed) ? (value.speed as ReadingSpeed) : "normal";
  const language = text(value.language, 64)?.trim() || "auto";
  const microphone = isRecord(value.microphone) ? { id: text(value.microphone.id, 512) ?? "", label: text(value.microphone.label, 200) ?? "" } : DEFAULT_VOICE_PREFS.microphone;
  return { voice, speed, language, microphone: microphone.id === "" ? DEFAULT_VOICE_PREFS.microphone : microphone, releaseSend: value.releaseSend === true };
}

export function encodeVoicePrefs(prefs: VoicePrefs): string {
  return JSON.stringify({ v: 1, ...prefs });
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function storage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

let cachedRaw: string | null | undefined;
let cached: VoicePrefs = DEFAULT_VOICE_PREFS;
// Where storage refuses a write (private mode, full): this page keeps them in memory.
let unsaved: VoicePrefs | null = null;
const listeners = new Set<() => void>();

/** This device's voice settings now (tests pass their own storage). */
export function readVoicePrefs(store: StorageLike | null = storage()): VoicePrefs {
  if (unsaved !== null) return unsaved;
  let raw: string | null = null;
  try {
    raw = store?.getItem(VOICE_PREFS_KEY) ?? null;
  } catch {
    raw = null;
  }
  // The same object while nothing changed (useSyncExternalStore compares it).
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cached = decodeVoicePrefs(raw);
  }
  return cached;
}

export function writeVoicePrefs(change: Partial<VoicePrefs>, store: StorageLike | null = storage()): VoicePrefs {
  const next = { ...readVoicePrefs(store), ...change };
  try {
    store?.setItem(VOICE_PREFS_KEY, encodeVoicePrefs(next));
    unsaved = null;
  } catch {
    // Private mode or full storage: it holds for this page only.
    unsaved = next;
  }
  for (const listener of [...listeners]) listener();
  return readVoicePrefs(store);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab of this browser changed them.
  const onStorage = (event: StorageEvent) => {
    if (event.key === VOICE_PREFS_KEY) listener();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

export function useVoicePrefs(): VoicePrefs {
  return useSyncExternalStore(subscribe, () => readVoicePrefs(), () => DEFAULT_VOICE_PREFS);
}
