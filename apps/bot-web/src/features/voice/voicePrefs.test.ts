/**
 * This device's voice settings: read back as written, anything unreadable falls back field by
 * field, the speeds are the spec's rates, and a storage that refuses writes keeps them for the page.
 */
import { describe, expect, it } from "vite-plus/test";

import { decodeVoicePrefs, DEFAULT_VOICE_PREFS, encodeVoicePrefs, readVoicePrefs, speechRate, VOICE_PREFS_KEY, writeVoicePrefs } from "./voicePrefs";

function memory() {
  const map = new Map<string, string>();
  return { map, getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value) };
}

describe("voice prefs", () => {
  it("defaults: the browser's voice, normal speed, auto language, the default microphone, release-send off", () => {
    expect(decodeVoicePrefs(null)).toEqual(DEFAULT_VOICE_PREFS);
    expect(DEFAULT_VOICE_PREFS.releaseSend).toBe(false);
  });

  it("round-trips, beside the consent document's key", () => {
    const prefs = { voice: { name: "Ava", lang: "en-US" }, speed: "faster" as const, language: "pt-BR", microphone: { id: "abc", label: "USB mic" }, releaseSend: true };
    expect(decodeVoicePrefs(encodeVoicePrefs(prefs))).toEqual(prefs);
    expect(VOICE_PREFS_KEY).toBe("openbots.voice-prefs.v1");
  });

  it("falls back field by field on anything unreadable", () => {
    expect(decodeVoicePrefs("{nope")).toEqual(DEFAULT_VOICE_PREFS);
    expect(decodeVoicePrefs(JSON.stringify({ v: 2, speed: "faster" }))).toEqual(DEFAULT_VOICE_PREFS);
    expect(decodeVoicePrefs(JSON.stringify({ v: 1, speed: "warp", voice: { name: 3 }, language: "", releaseSend: "yes", microphone: { id: "" } }))).toEqual(DEFAULT_VOICE_PREFS);
  });

  it("speeds are 0.85, 1 and 1.2", () => {
    expect([speechRate("slower"), speechRate("normal"), speechRate("faster")]).toEqual([0.85, 1, 1.2]);
  });

  it("writes merge into what is there", () => {
    const store = memory();
    writeVoicePrefs({ speed: "slower" }, store);
    writeVoicePrefs({ releaseSend: true }, store);
    expect(readVoicePrefs(store)).toMatchObject({ speed: "slower", releaseSend: true, language: "auto" });
  });
});
