/**
 * What Settings › Voice offers: four tiles for the speech language (this device's own first, the
 * chosen one always shown), every voice by language, and the browser's dictation languages. Worst
 * cases from break-ui: 60 voices, a 70-character name, none, a language with no voice.
 */
import type { DeviceVoice } from "@open-bots/bot-kit/voice";
import { describe, expect, it } from "vite-plus/test";

import { browserSpeechLanguages, languageName, speaks, tileVoices, voicesByLanguage } from "./voiceChoices";

const voice = (name: string, lang: string, localService = true, isDefault = false): DeviceVoice => ({ name, lang, localService, default: isDefault });

describe("voice tiles", () => {
  it("four voices for the language, this device's own before online ones", () => {
    const voices = [voice("Aria", "en-US", false), voice("Ava", "en-US"), voice("Daniel", "en-GB"), voice("Anna", "de-DE"), voice("Moira", "en-IE"), voice("Samantha", "en-US")];
    const { tiles, matched } = tileVoices(voices, "en-US", null);
    expect(tiles.map((v) => v.name)).toEqual(["Ava", "Samantha", "Daniel", "Moira"]);
    expect(matched).toBe(5);
  });

  it("the chosen voice is always one of the tiles", () => {
    const voices = [voice("Ava", "en-US"), voice("Samantha", "en-US"), voice("Daniel", "en-GB"), voice("Moira", "en-IE"), voice("Anna", "de-DE")];
    expect(tileVoices(voices, "en-US", { name: "Anna", lang: "de-DE" }).tiles.map((v) => v.name)).toEqual(["Ava", "Samantha", "Daniel", "Anna"]);
  });

  it("60 voices: still four tiles", () => {
    const many = Array.from({ length: 60 }, (_, index) => voice(`Voice ${index}`, index % 3 === 0 ? "en-US" : "fr-FR", index % 2 === 0));
    expect(tileVoices(many, "en-US", null).tiles).toHaveLength(4);
    expect(voicesByLanguage(many).map((group) => [group.language, group.voices.length])).toEqual([
      ["English (US)", 20],
      ["French (France)", 40],
    ]);
  });

  it("a language no voice speaks: the others fill in, and it says none matched", () => {
    const { tiles, matched } = tileVoices([voice("Ava", "en-US"), voice("Anna", "de-DE")], "ja-JP", null);
    expect(tiles).toHaveLength(2);
    expect(matched).toBe(0);
  });

  it("no voices: no tiles", () => {
    expect(tileVoices([], "en-US", null)).toEqual({ tiles: [], matched: 0 });
  });

  it("a base code matches any region; Android's underscores count", () => {
    expect(speaks(voice("x", "pt_BR"), "pt")).toBe(true);
    expect(speaks(voice("x", "pt-PT"), "pt-BR")).toBe(true);
    expect(speaks(voice("x", "es-ES"), "pt-BR")).toBe(false);
  });
});

describe("languages", () => {
  it("names a tag as people read it", () => {
    expect(languageName("en-US")).toBe("English (US)");
    expect(languageName("en-GB")).toBe("English (UK)");
    expect(languageName("pt-BR")).toBe("Portuguese (Brazil)");
    expect(languageName("de")).toBe("German");
    expect(languageName("")).toBe("Unknown language");
  });

  it("the browser's own languages first, then its voices', one each", () => {
    expect(browserSpeechLanguages(["en-US", "en-US", "fr"], ["en-US", "pt_BR", "not a tag!"])).toEqual(["en-US", "fr", "pt-BR"]);
  });
});
