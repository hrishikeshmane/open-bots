/**
 * This device's voice consent (localStorage `openbots.voice.v1`, bot-kit's document): which ways
 * of sending audio out the person allowed here. Never sent to the server; another browser asks again.
 */
import { decodeVoiceConsent, encodeVoiceConsent, hasConsent, VOICE_CONSENT_KEY, withConsent, withoutConsent, type ConsentKind, type VoiceConsent } from "@open-bots/bot-kit/voice";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function storage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readVoiceConsent(store: StorageLike | null = storage()): VoiceConsent {
  try {
    return decodeVoiceConsent(store?.getItem(VOICE_CONSENT_KEY) ?? null);
  } catch {
    return decodeVoiceConsent(null);
  }
}

export function voiceConsentGiven(kind: ConsentKind, store: StorageLike | null = storage()): boolean {
  return hasConsent(readVoiceConsent(store), kind);
}

function write(doc: VoiceConsent, store: StorageLike | null): void {
  try {
    store?.setItem(VOICE_CONSENT_KEY, encodeVoiceConsent(doc));
  } catch {
    // Private mode or full storage: it asks again next time.
  }
}

export function allowVoiceConsent(kind: ConsentKind, at: string = new Date().toISOString(), store: StorageLike | null = storage()): void {
  write(withConsent(readVoiceConsent(store), kind, at), store);
}

export function revokeVoiceConsent(kind: ConsentKind, store: StorageLike | null = storage()): void {
  write(withoutConsent(readVoiceConsent(store), kind), store);
}
