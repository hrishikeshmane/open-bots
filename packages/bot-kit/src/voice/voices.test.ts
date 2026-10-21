import { describe, expect, it } from "vite-plus/test";

import { resolveBotVoice, sortVoices, voiceLabel, voiceListNote, type DeviceVoice } from "./voices.ts";

const voice = (name: string, lang: string, localService = true, isDefault = false): DeviceVoice => ({ name, lang, localService, default: isDefault });
const VOICES = [voice("Samantha", "en-US", true, true), voice("Daniel", "en-GB"), voice("Google US English", "en-US", false), voice("Samantha", "en-AU")];

describe("resolveBotVoice", () => {
  it("is the default voice when none is chosen", () => {
    expect(resolveBotVoice(VOICES, null)).toEqual({ voice: null, missing: false });
  });
  it("matches name and language first, then the name alone", () => {
    expect(resolveBotVoice(VOICES, { name: "Samantha", lang: "en-AU" }).voice).toBe(VOICES[3]);
    expect(resolveBotVoice(VOICES, { name: "Daniel", lang: "en-IE" })).toEqual({ voice: VOICES[1], missing: false });
  });
  it("says missing when the chosen voice isn't on this device", () => {
    expect(resolveBotVoice(VOICES, { name: "Karen", lang: "en-AU" })).toEqual({ voice: null, missing: true });
    expect(resolveBotVoice([], { name: "Karen", lang: "en-AU" })).toEqual({ voice: null, missing: true });
  });
});

describe("voiceListNote", () => {
  it("notes no voices and few voices", () => {
    expect(voiceListNote(0)).toBe("This device has no voices to read aloud with.");
    expect(voiceListNote(1)).toBe("This device has only 1 voice. Phones and Macs have more.");
    expect(voiceListNote(2)).toBe("This device has only 2 voices. Phones and Macs have more.");
    expect(voiceListNote(3)).toBeNull();
  });
});

describe("sortVoices and voiceLabel", () => {
  it("puts local voices first, then by language and name, without changing the input", () => {
    const sorted = sortVoices(VOICES);
    expect(sorted.map(voiceLabel)).toEqual(["Samantha · en-AU", "Daniel · en-GB", "Samantha · en-US", "Google US English · en-US"]);
    expect(VOICES[0]!.name).toBe("Samantha");
    expect(voiceLabel({ name: "Alex", lang: "" })).toBe("Alex");
  });
});
