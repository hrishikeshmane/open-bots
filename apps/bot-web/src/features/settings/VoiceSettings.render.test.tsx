// @vitest-environment jsdom
/**
 * Settings › Voice: four tiles you can hear, the chosen one ringed and stored on this device; an
 * online voice says what leaves the computer the moment it is chosen; an audition plays at the
 * chosen speed, stops when another starts and when the page closes; no voices says so and offers
 * nothing that can't work; a missing microphone falls back quietly; a blocked one says how to
 * allow it. The speech and media devices are this test's own, never the host's.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tanstack/react-router", () => ({ useLocation: () => "" }));
vi.mock("../../connection/hooks", () => ({ useActiveEnvironment: () => null }));
vi.mock("../voice/serverSpeech", () => ({ useServerSpeech: () => ({ status: "unknown", setup: null, setupDeclined: false, cleanupFailed: false }) }));

const { VoiceSettings, onlineVoiceSentence, MICROPHONE_DENIED, voiceSubtitle } = await import("./VoiceSettings");
const { readingKey } = await import("../voice/readAloud");
const { readVoicePrefs, writeVoicePrefs, DEFAULT_VOICE_PREFS, VOICE_PREFS_KEY } = await import("../voice/voicePrefs");
type MediaDevicesLike = import("../voice/microphones").MediaDevicesLike;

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

const voice = (name: string, lang: string, localService = true) => ({ name, lang, localService, default: false });
const FOUR = [voice("Ava", "en-US"), voice("Daniel", "en-GB"), voice("Moira", "en-IE"), voice("Aria", "en-US", false)];

const scope = globalThis as { speechSynthesis?: unknown; SpeechSynthesisUtterance?: unknown };
let root: Root | null = null;
let host: HTMLElement | null = null;
const spoken: Array<Utterance> = [];
let cancels = 0;

function render(voices: ReadonlyArray<ReturnType<typeof voice>>, devices: MediaDevicesLike | null = null) {
  spoken.length = 0;
  cancels = 0;
  scope.speechSynthesis = {
    speak: (u: Utterance) => spoken.push(u),
    cancel: () => void (cancels += 1),
    getVoices: () => voices,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  scope.SpeechSynthesisUtterance = Utterance;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(VoiceSettings, { devices })));
  return host;
}

const $ = (selector: string) => host!.querySelector<HTMLElement>(selector);
const $$ = (selector: string) => [...host!.querySelectorAll<HTMLElement>(selector)];
const click = (element: Element | null) => act(() => (element as HTMLElement).click());
const tile = (name: string) => $$("[data-testid=voice-tile]").find((element) => element.textContent?.includes(name)) ?? null;
const play = (name: string) => $(`[aria-label="Play a sample of ${name}"], [aria-label="Stop ${name}"]`);

beforeEach(() => {
  localStorage.clear();
  writeVoicePrefs(DEFAULT_VOICE_PREFS);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  delete scope.speechSynthesis;
  delete scope.SpeechSynthesisUtterance;
  vi.useRealTimers();
});

describe("Settings › Voice", () => {
  it("has every Voice row a link or the search can land on", () => {
    render(FOUR);
    for (const id of ["voice-default", "voice-speed", "voice-all", "bot-voices", "dictation-language", "microphone", "dictation-key", "release-send"]) expect(document.getElementById(id), id).not.toBeNull();
  });

  it("four tiles; choosing one rings it and keeps it on this device", () => {
    render(FOUR);
    expect($$("[data-testid=voice-tile]")).toHaveLength(4);
    click(tile("Daniel"));
    expect(tile("Daniel")!.getAttribute("aria-checked")).toBe("true");
    expect(readVoicePrefs().voice).toEqual({ name: "Daniel", lang: "en-GB" });
    expect(localStorage.getItem(VOICE_PREFS_KEY)).toContain("Daniel");
    expect($("[data-testid=voice-note]")).not.toBeNull();
  });

  it("an online voice is marked, and choosing it says what leaves the computer before it reads anything", () => {
    render(FOUR);
    expect(tile("Aria")!.textContent).toContain("Online · English (US)");
    click(tile("Aria"));
    expect(spoken).toHaveLength(0);
    expect($("[data-testid=voice-online-note]")?.textContent).toBe(onlineVoiceSentence("Aria"));
  });

  it("an audition plays at the chosen speed, stops when another starts, and stops when Settings closes", () => {
    render(FOUR);
    click($("[data-testid=voice-speed] [data-value=faster]"));
    expect(readVoicePrefs().speed).toBe("faster");
    click(play("Ava"));
    expect(spoken.at(-1)).toMatchObject({ rate: 1.2, text: "Hi, I'm Ava. This is how I'll read replies to you." });
    expect(spoken.at(-1)!.voice?.name).toBe("Ava");
    expect($("[data-voice='en-US|Ava']")?.dataset.playing).toBe("true");
    expect(play("Ava")!.getAttribute("aria-label")).toBe("Stop Ava");
    const before = cancels;
    click(play("Daniel"));
    expect(cancels).toBeGreaterThan(before);
    expect(readingKey()).toBe("audition:en-GB|Daniel");
    expect($("[data-voice='en-US|Ava']")?.dataset.playing).toBeUndefined();
    act(() => root!.unmount());
    root = null;
    expect(readingKey()).toBeNull();
  });

  it("no voices: one plain sentence, Speed dimmed, no list to open; dictation is still there", () => {
    vi.useFakeTimers();
    render([]);
    act(() => vi.advanceTimersByTime(1600));
    expect($("[data-testid=voice-none]")?.textContent).toMatch(/no voices to read aloud with/);
    expect($$("[data-testid=voice-tile]")).toHaveLength(0);
    expect($("[data-testid=voice-all]")).toBeNull();
    expect($("#voice-speed")!.closest("[inert]")).not.toBeNull();
    expect($("#dictation-language")).not.toBeNull();
    expect(voiceSubtitle([], true, DEFAULT_VOICE_PREFS)).toBe("No voices on this browser. Dictation still works.");
  });

  it("60 voices and a 70-character name: four tiles, the long name cut on one line with the full name in its title", () => {
    const long = "Microsoft Aleksandra Online (Natural) - Polish (Poland) Extra Long Vx";
    const many = [voice(long, "en-US"), ...Array.from({ length: 59 }, (_, index) => voice(`Voice ${index}`, "fr-FR"))];
    render(many);
    expect($$("[data-testid=voice-tile]")).toHaveLength(4);
    expect(tile(long)!.getAttribute("title")).toBe(long);
    expect($("[data-testid=voice-all]")!.textContent).toContain("60 voices");
  });

  it("a microphone that isn't plugged in falls back to the default, quietly", async () => {
    writeVoicePrefs({ microphone: { id: "usb-1", label: "USB mic" } });
    render(FOUR, { enumerateDevices: async () => [{ deviceId: "builtin", kind: "audioinput", label: "Built-in" }] });
    await act(async () => await Promise.resolve());
    const note = $("[data-testid=microphone-note]");
    expect(note?.dataset.state).toBe("missing");
    expect(note?.textContent).toBe("USB mic isn't plugged in, so the default is used.");
    expect($("[role=alert]")).toBeNull();
  });

  it("a blocked microphone says how to allow it", async () => {
    const permissions = { query: async () => ({ state: "denied", addEventListener: () => undefined, removeEventListener: () => undefined }) };
    Object.defineProperty(navigator, "permissions", { value: permissions, configurable: true });
    try {
      render(FOUR, { enumerateDevices: async () => [] });
      await act(async () => await Promise.resolve());
      await act(async () => await Promise.resolve());
      expect($("[data-testid=microphone-note]")?.dataset.state).toBe("denied");
      expect($("[data-testid=microphone-note]")?.textContent).toBe(MICROPHONE_DENIED);
    } finally {
      Reflect.deleteProperty(navigator, "permissions");
    }
  });

  it("Send when you let go is off until turned on, and stays on this device", () => {
    render(FOUR);
    const toggle = $("[data-testid=release-send]")!;
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    click(toggle);
    expect(readVoicePrefs().releaseSend).toBe(true);
  });
});
