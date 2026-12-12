/**
 * Read aloud: one `speechSynthesis` queue for the whole app. A reply is spoken as bot-kit's
 * `speakableChunks(speakableText(text))` (cards, code and tables as one short sentence; Chrome cuts
 * long utterances, so chunks of 200 characters), in the Bot's voice resolved on this device
 * (BotState `voice`), else this device's reading voice (Settings › Voice, voicePrefs), else the
 * browser's default, at this device's reading speed. A second tap on the same message stops it;
 * another message (or an audition) replaces it; a route change or a hidden tab stops it (stopSignal).
 *
 * A leaf: bot-kit and React only (features/voice/importGuard.test.ts).
 */
import { resolveBotVoice, speakableChunks, speakableText, type BotVoice, type DeviceVoice } from "@open-bots/bot-kit/voice";
import { useEffect, useState, useSyncExternalStore } from "react";

import { onVoiceStop } from "./stopSignal";
import { readVoicePrefs, speechRate } from "./voicePrefs";

/** The parts of `speechSynthesis` used here (tests pass a fake). */
export interface SynthesisLike {
  speak(utterance: UtteranceLike): void;
  cancel(): void;
  getVoices(): ReadonlyArray<VoiceLike>;
  addEventListener?(type: "voiceschanged", listener: () => void): void;
  removeEventListener?(type: "voiceschanged", listener: () => void): void;
}
export interface VoiceLike {
  readonly name: string;
  readonly lang: string;
  readonly localService: boolean;
  readonly default: boolean;
}
export interface UtteranceLike {
  text: string;
  lang: string;
  voice: VoiceLike | null;
  rate?: number;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

type SpeechScope = { readonly speechSynthesis?: unknown; readonly SpeechSynthesisUtterance?: unknown };

const scope = (): SpeechScope => globalThis as unknown as SpeechScope;

function synthesis(from: SpeechScope = scope()): SynthesisLike | null {
  const synth = from.speechSynthesis as SynthesisLike | undefined;
  return synth && typeof synth.speak === "function" && typeof from.SpeechSynthesisUtterance === "function" ? synth : null;
}

/** Read aloud shows only where the browser can speak. */
export function readAloudSupported(from: SpeechScope = scope()): boolean {
  return synthesis(from) !== null;
}

export function deviceVoices(from: SpeechScope = scope()): ReadonlyArray<DeviceVoice> {
  try {
    return (synthesis(from)?.getVoices() ?? []).map((voice) => ({ name: voice.name, lang: voice.lang, localService: voice.localService, default: voice.default }));
  } catch {
    return [];
  }
}

// What is being read: its key (a message's row key, "preview"), or null.
let reading: string | null = null;
// Bumped by every start and stop: a finished queue only clears what it started.
let generation = 0;
const listeners = new Set<() => void>();

function setReading(next: string | null): void {
  if (reading === next) return;
  reading = next;
  for (const listener of [...listeners]) listener();
}

export function readingKey(): string | null {
  return reading;
}

export function stopReading(from: SpeechScope = scope()): void {
  generation += 1;
  if (reading !== null) {
    try {
      synthesis(from)?.cancel();
    } catch {}
  }
  setReading(null);
}

/**
 * Reads `text` (a reply's Markdown) aloud under `key`, or stops when that key is already being
 * read. Returns whether it is reading now.
 */
export function toggleReadAloud(
  key: string,
  text: string,
  voice: BotVoice | null,
  from: SpeechScope = scope(),
  options: { readonly rate?: number; readonly fallback?: BotVoice | null } = {},
): boolean {
  if (reading === key) {
    stopReading(from);
    return false;
  }
  const synth = synthesis(from);
  if (synth === null) return false;
  const chunks = speakableChunks(speakableText(text));
  try {
    synth.cancel();
  } catch {}
  generation += 1;
  const mine = generation;
  if (chunks.length === 0) {
    setReading(null);
    return false;
  }
  const Utterance = from.SpeechSynthesisUtterance as new (text: string) => UtteranceLike;
  const voices = synth.getVoices();
  const prefs = readVoicePrefs();
  const rate = options.rate ?? speechRate(prefs.speed);
  const listed = deviceVoices(from);
  // The Bot's own voice; one missing here falls back to this device's reading voice.
  const resolved = resolveBotVoice(listed, voice).voice ?? resolveBotVoice(listed, options.fallback === undefined ? prefs.voice : options.fallback).voice;
  const chosen = resolved === null ? null : (voices.find((candidate) => candidate.name === resolved.name && candidate.lang === resolved.lang) ?? null);
  const done = () => {
    if (generation === mine) setReading(null);
  };
  setReading(key);
  chunks.forEach((chunk, index) => {
    const utterance = new Utterance(chunk);
    if (rate !== 1) utterance.rate = rate;
    if (chosen !== null) {
      utterance.voice = chosen;
      utterance.lang = chosen.lang;
    }
    utterance.onerror = done;
    if (index === chunks.length - 1) utterance.onend = done;
    synth.speak(utterance);
  });
  return true;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True while `key` is being read. */
export function useReadingAloud(key: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => reading === key,
    () => false,
  );
}

/**
 * This device's voices, kept current (Chrome fills the list after load: `voiceschanged`).
 * `settled`: the list has had its chance to load (a quiet note waits for it).
 */
export function useDeviceVoices(from: SpeechScope = scope()): { readonly voices: ReadonlyArray<DeviceVoice>; readonly settled: boolean } {
  const [voices, setVoices] = useState<ReadonlyArray<DeviceVoice>>(() => deviceVoices(from));
  const [settled, setSettled] = useState(() => voices.length > 0 || synthesis(from) === null);
  useEffect(() => {
    const synth = synthesis(from);
    if (synth === null) return;
    const update = () => {
      setVoices(deviceVoices(from));
      setSettled(true);
    };
    const initial = deviceVoices(from);
    if (initial.length > 0) update();
    synth.addEventListener?.("voiceschanged", update);
    // Linux Chrome may never fire it: after a moment, what is there is the list.
    const timer = setTimeout(() => {
      setVoices(deviceVoices(from));
      setSettled(true);
    }, 1500);
    return () => {
      clearTimeout(timer);
      synth.removeEventListener?.("voiceschanged", update);
    };
  }, [from]);
  return { voices, settled };
}

// Any "stop all voice" (a route change, a hidden tab) stops reading.
onVoiceStop(() => stopReading());

/** What is being read now (its key), or null. */
export function useReadingKey(): string | null {
  return useSyncExternalStore(subscribe, () => reading, () => null);
}

/** Auditions (Settings › Voice): their keys start with this, so closing Settings stops only them. */
export const AUDITION_PREFIX = "audition:";

/**
 * Plays one line in `voice` at `rate` under `audition:<id>`, or stops it when it is the one
 * playing. Another audition (or a reply being read) is replaced: one voice at a time.
 */
export function toggleAudition(id: string, voice: BotVoice, rate: number, from: SpeechScope = scope()): boolean {
  const name = auditionName(voice.name);
  const line = name === null ? "Hi. This is how I'll read replies to you." : `Hi, I'm ${name}. This is how I'll read replies to you.`;
  return toggleReadAloud(`${AUDITION_PREFIX}${id}`, line, voice, from, { rate, fallback: null });
}

/** Stops an audition (Settings closed); a reply being read goes on. */
export function stopAudition(from: SpeechScope = scope()): void {
  if (reading?.startsWith(AUDITION_PREFIX)) stopReading(from);
}

/** "Microsoft Aleksandra Online (Natural)" → "Aleksandra"; null when no short first name is left. */
export function auditionName(name: string): string | null {
  const words = name
    .replace(/\([^)]*\)/gu, " ")
    .split(/\s+/u)
    .filter((word) => word !== "" && !/^(microsoft|google|apple|online|natural|enhanced|premium|neural|desktop|compact|voice|-)$/iu.test(word));
  return words.length === 1 || (words.length === 2 && /^[A-Z]/u.test(words[1]!)) ? words.join(" ") : null;
}
