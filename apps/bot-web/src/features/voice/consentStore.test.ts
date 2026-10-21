import { describe, expect, it } from "vite-plus/test";

import { allowVoiceConsent, readVoiceConsent, revokeVoiceConsent, voiceConsentGiven } from "./consentStore";

function memory() {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value), data };
}

describe("this device's voice consent", () => {
  it("is empty at first and for junk", () => {
    const store = memory();
    expect(readVoiceConsent(store).allowed).toEqual([]);
    store.setItem("openbots.voice.v1", "{not json");
    expect(voiceConsentGiven("cloud-google", store)).toBe(false);
  });

  it("keeps each kind under openbots.voice.v1, apart", () => {
    const store = memory();
    allowVoiceConsent("cloud-google", "2026-10-21T10:00:00.000Z", store);
    expect(voiceConsentGiven("cloud-google", store)).toBe(true);
    expect(voiceConsentGiven("cloud-apple", store)).toBe(false);
    expect(voiceConsentGiven("pack-google", store)).toBe(false);
    expect(JSON.parse(store.data.get("openbots.voice.v1")!)).toEqual({ v: 1, allowed: [{ kind: "cloud-google", at: "2026-10-21T10:00:00.000Z" }] });
    revokeVoiceConsent("cloud-google", store);
    expect(voiceConsentGiven("cloud-google", store)).toBe(false);
  });

  it("works without storage (asks every time)", () => {
    expect(voiceConsentGiven("cloud-google", null)).toBe(false);
    expect(() => allowVoiceConsent("cloud-google", "2026-10-21T10:00:00.000Z", null)).not.toThrow();
  });
});
