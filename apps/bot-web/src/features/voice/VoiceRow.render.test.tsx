// @vitest-environment jsdom
/**
 * A Bot's voice sub-page: Settings' voice tiles with "Same as Settings" first; the Bot's stored
 * voice mapped to its tile; a tile's play auditions through Settings' player (one at a time, stopped
 * when the sub-page goes); Settings' one sentence when this browser has no voices; one quiet note
 * when the chosen voice is missing or the device has very few. The voices are this test's own.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { readingKey, stopReading } from "./readAloud";
import { NO_VOICES, onlineVoiceSentence } from "./voiceChoices";
import { DEFAULT_VOICE_PREFS, writeVoicePrefs } from "./voicePrefs";
import { botVoiceTiles, SAME_AS_SETTINGS, VoiceRow, voiceNote } from "./VoiceRow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const voice = (name: string, lang: string, localService = true, isDefault = false) => ({ name, lang, localService, default: isDefault });
const VOICES = [voice("Ava", "en-US", true, true), voice("Samantha", "en-US"), voice("Daniel", "en-GB"), voice("Google UK English Female", "en-GB", false), voice("Amélie", "fr-CA")];

class Utterance {
  text: string;
  lang = "";
  voice: { name: string } | null = null;
  rate = 1;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

const scope = globalThis as { speechSynthesis?: unknown; SpeechSynthesisUtterance?: unknown };
let root: Root | null = null;
let host: HTMLElement | null = null;

function render(voices: ReadonlyArray<ReturnType<typeof voice>>, value: { name: string; lang: string } | null) {
  const spoken: Array<Utterance> = [];
  const listeners: Array<() => void> = [];
  const list = [...voices];
  scope.speechSynthesis = {
    speak: (u: Utterance) => spoken.push(u),
    cancel: () => undefined,
    getVoices: () => list,
    addEventListener: (_type: string, listener: () => void) => listeners.push(listener),
    removeEventListener: () => undefined,
  };
  scope.SpeechSynthesisUtterance = Utterance;
  const onChange = vi.fn();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const draw = (next: { name: string; lang: string } | null) => act(() => root!.render(createElement(VoiceRow, { botName: "Chief of Staff", value: next, onChange })));
  draw(value);
  const $ = (selector: string) => host!.querySelector<HTMLElement>(selector);
  const $$ = (selector: string) => [...host!.querySelectorAll<HTMLElement>(selector)];
  const tile = (id: string) => $(`[data-voice="${id}"]`);
  return {
    $,
    $$,
    spoken,
    onChange,
    draw,
    tile,
    checked: () => $$("[data-testid=voice-tile][aria-checked=true]").map((node) => node.closest<HTMLElement>("[data-voice]")!.dataset.voice),
    play: (id: string) => act(() => tile(id)!.querySelector<HTMLButtonElement>("[data-testid=voice-tile-play]")!.click()),
    voicesChanged: (next: ReadonlyArray<ReturnType<typeof voice>>) => act(() => (list.splice(0, list.length, ...next), listeners.forEach((listener) => listener()))),
  };
}

beforeEach(() => {
  localStorage.clear();
  writeVoicePrefs(DEFAULT_VOICE_PREFS);
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  stopReading();
  delete scope.speechSynthesis;
  delete scope.SpeechSynthesisUtterance;
});

describe("a Bot's voice sub-page", () => {
  it("with no voice of its own: Same as Settings is chosen, and its line says what Settings reads with", () => {
    writeVoicePrefs({ voice: { name: "Daniel", lang: "en-GB" } });
    const view = render(VOICES, null);
    expect(view.$("[data-testid=bot-voice-tiles]")?.getAttribute("role")).toBe("radiogroup");
    const tiles = view.$$("[data-testid=voice-tile]");
    expect(tiles).toHaveLength(4);
    expect(tiles[0]!.textContent).toBe("Same as SettingsDaniel");
    expect(view.checked()).toEqual([SAME_AS_SETTINGS]);
    expect(view.$("[data-testid=bot-voice]")?.textContent).toContain("How Chief of Staff sounds when you tap Read aloud, on this device.");
    // Every voice stays one tap away.
    expect(view.$("[data-testid=voice-all]")?.textContent).toContain("5 voices");
  });

  it("with a voice of its own: that tile is chosen, and choosing Same as Settings drafts null", () => {
    const view = render(VOICES, { name: "Amélie", lang: "fr-CA" });
    // Amélie isn't in the first three for English: it takes the last tile, as Settings does.
    expect(view.$$("[data-testid=voice-tile]").map((node) => node.closest<HTMLElement>("[data-voice]")!.dataset.voice)).toEqual([SAME_AS_SETTINGS, "en-US|Ava", "en-US|Samantha", "fr-CA|Amélie"]);
    expect(view.checked()).toEqual(["fr-CA|Amélie"]);
    act(() => view.tile(SAME_AS_SETTINGS)!.querySelector<HTMLButtonElement>("[data-testid=voice-tile]")!.click());
    expect(view.onChange).toHaveBeenLastCalledWith(null);
    act(() => view.tile("en-US|Samantha")!.querySelector<HTMLButtonElement>("[data-testid=voice-tile]")!.click());
    expect(view.onChange).toHaveBeenLastCalledWith({ name: "Samantha", lang: "en-US" });
  });

  it("an online voice says what leaves the computer once it is the Bot's", () => {
    const view = render(VOICES, { name: "Google UK English Female", lang: "en-GB" });
    expect(view.$("[data-testid=bot-voice-online]")?.textContent).toBe(onlineVoiceSentence("Google UK English Female"));
  });

  it("plays through Settings' player: at the device's speed, one at a time, and stops when the sub-page goes", () => {
    writeVoicePrefs({ speed: "faster" });
    const view = render(VOICES, null);
    view.play("en-US|Samantha");
    expect(view.spoken.at(-1)?.voice?.name).toBe("Samantha");
    expect(view.spoken.at(-1)?.rate).toBe(1.2);
    expect(view.tile("en-US|Samantha")?.dataset.playing).toBe("true");
    // Same as Settings plays what Settings reads with (here the browser's default, Ava).
    view.play(SAME_AS_SETTINGS);
    expect(view.spoken.at(-1)?.voice?.name).toBe("Ava");
    expect(view.tile("en-US|Samantha")?.dataset.playing).toBeUndefined();
    expect(readingKey()).toBe(`audition:${SAME_AS_SETTINGS}`);
    act(() => root!.unmount());
    root = null;
    expect(readingKey()).toBeNull();
  });

  it("with no voices on this browser: Settings' one sentence, no tiles", () => {
    const view = render([], { name: "Daniel", lang: "en-GB" });
    view.voicesChanged([]);
    // Linux Chrome may never fire voiceschanged: the list settles after a moment either way.
    expect(view.$("[data-testid=bot-voice-none]")?.textContent).toBe(NO_VOICES);
    expect(view.$("[data-testid=voice-tile]")).toBeNull();
    expect(view.$("[data-testid=voice-all]")).toBeNull();
    expect(view.$("[data-testid=bot-voice-note]")).toBeNull();
  });

  it("says when the chosen voice isn't on this device, and chooses no tile", () => {
    const view = render(VOICES.slice(0, 3), { name: "Karen", lang: "en-AU" });
    const note = view.$("[data-testid=bot-voice-note]");
    expect(note?.getAttribute("data-reason")).toBe("missing");
    expect(note?.textContent).toBe("Karen isn't on this device. Reading with the voice in Settings.");
    expect(view.checked()).toEqual([]);
  });

  it("says when this device has only one or two voices, once the list has loaded", () => {
    const view = render([], null);
    expect(view.$("[data-testid=bot-voice-note]")).toBeNull();
    view.voicesChanged([voice("Alex", "en-US")]);
    const note = view.$("[data-testid=bot-voice-note]");
    expect(note?.getAttribute("data-reason")).toBe("short");
    expect(note?.textContent).toBe("This device has only 1 voice. Phones and Macs have more.");
    expect(voiceNote([], null)).toEqual({ reason: "short", text: "This device has no voices to read aloud with." });
  });
});

describe("botVoiceTiles", () => {
  it("maps the stored voice to its tile id, null to Same as Settings, and a missing one to no tile", () => {
    const settings = { voice: null, language: "en-US" };
    expect(botVoiceTiles(VOICES, null, settings).value).toBe(SAME_AS_SETTINGS);
    expect(botVoiceTiles(VOICES, { name: "Daniel", lang: "en-GB" }, settings).value).toBe("en-GB|Daniel");
    expect(botVoiceTiles(VOICES, { name: "Karen", lang: "en-AU" }, settings).value).toBeNull();
    expect(botVoiceTiles(VOICES, null, settings).options[0]).toEqual({ id: SAME_AS_SETTINGS, name: "Same as Settings", detail: "Default voice", kind: "same" });
    expect(botVoiceTiles(VOICES, null, { voice: { name: "Daniel", lang: "en-GB" }, language: "en-US" }).options[0]?.detail).toBe("Daniel");
    expect(botVoiceTiles([], null, settings).options).toHaveLength(1);
  });
});
