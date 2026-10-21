// @vitest-environment jsdom
/**
 * Edit Bot's Voice row: this device's voices with "Default voice" first, a Preview, and one quiet
 * note only when it matters (the chosen voice missing here, or a device with fewer than three).
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { stopReading } from "./readAloud";
import { VoiceRow, voiceNote } from "./VoiceRow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const voice = (name: string, lang: string, localService = true) => ({ name, lang, localService, default: false });
const THREE = [voice("Alex", "en-US"), voice("Samantha", "en-US"), voice("Google UK English Female", "en-GB", false)];

class Utterance {
  text: string;
  lang = "";
  voice: { name: string } | null = null;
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
  act(() => root!.render(createElement(VoiceRow, { botName: "Chief of Staff", value, onChange })));
  return { view: host, spoken, onChange, voicesChanged: (next: ReadonlyArray<ReturnType<typeof voice>>) => act(() => (list.splice(0, list.length, ...next), listeners.forEach((listener) => listener()))) };
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  stopReading();
  delete scope.speechSynthesis;
  delete scope.SpeechSynthesisUtterance;
});

describe("the Voice row's note", () => {
  it("says nothing with three voices and the default chosen", () => {
    expect(voiceNote(THREE, null)).toBeNull();
    const { view } = render(THREE, null);
    expect(view.querySelector("[data-testid=bot-voice]")).not.toBeNull();
    expect(view.querySelector("[data-testid=bot-voice-note]")).toBeNull();
    expect(view.querySelector("[data-testid=bot-voice-select]")?.textContent).toContain("Default voice");
  });

  it("says when the chosen voice isn't on this device", () => {
    const { view } = render(THREE, { name: "Daniel", lang: "en-GB" });
    const note = view.querySelector("[data-testid=bot-voice-note]");
    expect(note?.getAttribute("data-reason")).toBe("missing");
    expect(note?.textContent).toBe("Daniel isn't on this device. Reading with the default voice.");
    // It stays the choice (shown in the select) until another is picked.
    expect(view.querySelector("[data-testid=bot-voice-select]")?.textContent).toContain("Daniel · en-GB");
  });

  it("says when this device has only one or two voices, once the list has loaded", () => {
    const { view, voicesChanged } = render([], null);
    // Chrome fills the list after load: no note before it has had its chance.
    expect(view.querySelector("[data-testid=bot-voice-note]")).toBeNull();
    voicesChanged([voice("Alex", "en-US")]);
    const note = view.querySelector("[data-testid=bot-voice-note]");
    expect(note?.getAttribute("data-reason")).toBe("short");
    expect(note?.textContent).toBe("This device has only 1 voice. Phones and Macs have more.");
    expect(voiceNote([], null)).toEqual({ reason: "short", text: "This device has no voices to read aloud with." });
  });

  it("previews in the chosen voice, and stops on a second tap", () => {
    const { view, spoken } = render(THREE, { name: "Samantha", lang: "en-US" });
    const preview = () => view.querySelector<HTMLButtonElement>("[data-testid=bot-voice-preview]")!;
    act(() => preview().click());
    expect(spoken.length).toBeGreaterThan(0);
    expect(spoken[0]!.text).toContain("Chief of Staff");
    expect(spoken[0]!.voice?.name).toBe("Samantha");
    expect(preview().getAttribute("aria-pressed")).toBe("true");
    act(() => preview().click());
    expect(preview().getAttribute("aria-pressed")).toBe("false");
  });
});
