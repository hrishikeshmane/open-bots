/**
 * Where dictated audio goes, and this device's consent to send it. On-device recognition needs no
 * consent; a browser that sends audio to Google or Apple, or downloads Google's speech pack, asks
 * once per device and kind. bot-web keeps the document in localStorage under `VOICE_CONSENT_KEY`
 * (never on the server); this file is the document and its words.
 */
export type SpeechRoute = "on-device" | "google" | "apple";

export function speechRouteLabel(route: SpeechRoute): string {
  switch (route) {
    case "on-device":
      return "On this device";
    case "google":
      return "Sent to Google";
    case "apple":
      return "Sent to Apple";
  }
}

/** Whose servers a browser's cloud speech recognition uses: Safari and every iOS browser (WebKit) use Apple's; the rest Google's. */
export function cloudVendorOf(userAgent: string, vendor: string): "google" | "apple" {
  if (/apple/i.test(vendor)) return "apple";
  if (/\b(iPhone|iPad|iPod)\b/.test(userAgent)) return "apple";
  if (/Safari\//.test(userAgent) && !/(Chrome|Chromium|CriOS|Edg|OPR|Android|SamsungBrowser)\//.test(userAgent)) return "apple";
  return "google";
}

/** What a person agrees to: cloud recognition by Google or Apple, or a speech-pack download (from Google). */
export type ConsentKind = "cloud-google" | "cloud-apple" | "pack-google";
const KINDS: ReadonlyArray<ConsentKind> = ["cloud-google", "cloud-apple", "pack-google"];

export const VOICE_CONSENT_KEY = "openbots.voice.v1";

export interface VoiceConsent {
  readonly v: 1;
  readonly allowed: ReadonlyArray<{ readonly kind: ConsentKind; readonly at: string }>;
}

const EMPTY: VoiceConsent = { v: 1, allowed: [] };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The stored document (its JSON text, or already parsed); anything unreadable is the empty one. */
export function decodeVoiceConsent(raw: unknown): VoiceConsent {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return EMPTY;
    }
  }
  if (!isRecord(value) || value.v !== 1 || !Array.isArray(value.allowed)) return EMPTY;
  const allowed: Array<{ kind: ConsentKind; at: string }> = [];
  for (const entry of value.allowed) {
    if (!isRecord(entry) || typeof entry.at !== "string" || entry.at.length > 64) continue;
    const kind = KINDS.find((k) => k === entry.kind);
    if (kind === undefined || allowed.some((a) => a.kind === kind)) continue;
    allowed.push({ kind, at: entry.at });
  }
  return { v: 1, allowed };
}

export function encodeVoiceConsent(doc: VoiceConsent): string {
  return JSON.stringify({ v: 1, allowed: doc.allowed.map(({ kind, at }) => ({ kind, at })) });
}

export function hasConsent(doc: VoiceConsent, kind: ConsentKind): boolean {
  return doc.allowed.some((entry) => entry.kind === kind);
}

/** `at`: an ISO time. Allowing again keeps one entry, with the new time. */
export function withConsent(doc: VoiceConsent, kind: ConsentKind, at: string): VoiceConsent {
  return { v: 1, allowed: [...doc.allowed.filter((entry) => entry.kind !== kind), { kind, at }] };
}

export function withoutConsent(doc: VoiceConsent, kind: ConsentKind): VoiceConsent {
  return { v: 1, allowed: doc.allowed.filter((entry) => entry.kind !== kind) };
}

export interface ConsentCopy {
  readonly title: string;
  readonly body: string;
  readonly allow: string;
}

/** The consent sheet's words. `language`: the speech pack's language, by name. */
export function consentCopy(kind: ConsentKind, language = "English"): ConsentCopy {
  switch (kind) {
    case "cloud-google":
      return { title: "Dictate with Google", body: "This browser sends your voice to Google to turn it into text. Sent to Google.", allow: "Allow on this device" };
    case "cloud-apple":
      return { title: "Dictate with Apple", body: "This browser sends your voice to Apple to turn it into text. Sent to Apple.", allow: "Allow on this device" };
    case "pack-google":
      return {
        title: `Download speech for ${language}`,
        body: "This browser downloads its speech pack from Google once. After that, your voice stays on this device.",
        allow: "Download",
      };
  }
}
