/**
 * A Bot's reading voice (BotState `voice`: a name and a language) against the voices this device
 * has. Voices differ per device, so a chosen one may be missing here: the caller then reads with
 * the browser's default voice and says so quietly.
 */
export interface DeviceVoice {
  readonly name: string;
  readonly lang: string;
  readonly localService: boolean;
  readonly default: boolean;
}

export interface BotVoice {
  readonly name: string;
  readonly lang: string;
}

/** Below this many voices, Edit Bot notes that the device has few. */
export const SHORT_VOICE_LIST = 3;

/**
 * The device voice for the Bot's chosen one: the same name and language, else the same name.
 * `voice: null` means the browser's default; `missing` when one was chosen but isn't here.
 */
export function resolveBotVoice(voices: ReadonlyArray<DeviceVoice>, chosen: BotVoice | null): { readonly voice: DeviceVoice | null; readonly missing: boolean } {
  if (chosen === null) return { voice: null, missing: false };
  const voice = voices.find((v) => v.name === chosen.name && v.lang === chosen.lang) ?? voices.find((v) => v.name === chosen.name) ?? null;
  return { voice, missing: voice === null };
}

/** A quiet note when this device has few voices; null when it has enough. */
export function voiceListNote(count: number): string | null {
  if (count <= 0) return "This device has no voices to read aloud with.";
  if (count < SHORT_VOICE_LIST) return `This device has only ${count} ${count === 1 ? "voice" : "voices"}. Phones and Macs have more.`;
  return null;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** This device's own (local) voices first, then by language and name. A new array. */
export function sortVoices<V extends DeviceVoice>(voices: ReadonlyArray<V>): Array<V> {
  return [...voices].sort((a, b) => Number(b.localService) - Number(a.localService) || compare(a.lang, b.lang) || compare(a.name, b.name));
}

/** "Samantha · en-US". */
export function voiceLabel(voice: BotVoice): string {
  return voice.lang ? `${voice.name} · ${voice.lang}` : voice.name;
}
