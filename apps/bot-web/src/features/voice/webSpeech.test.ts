/**
 * The browser's speech recognition as T3's recorder and transcriber: where dictation runs (on this
 * device, after a speech pack, or the browser's cloud), and what the controller gets back.
 */
import { VoiceInputController, type VoiceDraftSnapshot } from "@open-bots/t3-adapter/voice";
import { describe, expect, it, vi } from "vite-plus/test";

import { dictationSupported, microphonePermission, speechAvailability, WebSpeechBinding, type SpeechScope } from "./webSpeech";

class Fake {
  static last: Fake | null = null;
  lang = "";
  continuous = false;
  interimResults = true;
  processLocally = false;
  started = 0;
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() {
    Fake.last = this;
  }
  start() {
    this.started += 1;
  }
  stop() {
    queueMicrotask(() => this.onend?.());
  }
  abort() {}
  hear(...finals: Array<string>) {
    this.onresult?.({ resultIndex: 0, results: finals.map((transcript) => ({ isFinal: true, length: 1, 0: { transcript } })) });
  }
}

const chrome = { userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36", vendor: "Google Inc.", language: "en-GB" };
const safari = { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15", vendor: "Apple Computer, Inc.", language: "en-US" };

function withStatics(statics: { available?: () => Promise<string>; install?: () => Promise<boolean> }) {
  return Object.assign(class extends Fake {}, statics);
}

describe("where dictation runs", () => {
  it("has no mic without SpeechRecognition (Firefox)", async () => {
    expect(dictationSupported({ navigator: chrome })).toBe(false);
    expect(await speechAvailability("en-GB", { navigator: chrome })).toBeNull();
    expect(dictationSupported({ webkitSpeechRecognition: Fake, navigator: safari })).toBe(true);
  });

  it("on this device when the browser says so, without consent", async () => {
    const available = vi.fn(async () => "available");
    expect(await speechAvailability("en-GB", { SpeechRecognition: withStatics({ available }), navigator: chrome })).toEqual({ route: "on-device", local: true, consent: null, install: false });
    expect(available).toHaveBeenCalledWith({ langs: ["en-GB"], processLocally: true });
  });

  it("asks before downloading a speech pack", async () => {
    const scope = { SpeechRecognition: withStatics({ available: async () => "downloadable", install: async () => true }), navigator: chrome };
    expect(await speechAvailability("en-GB", scope)).toEqual({ route: "on-device", local: true, consent: "pack-google", install: true });
  });

  it("falls back to the browser's cloud, named by vendor", async () => {
    expect(await speechAvailability("en-GB", { SpeechRecognition: withStatics({ available: async () => "unavailable" }), navigator: chrome })).toMatchObject({ route: "google", local: false, consent: "cloud-google" });
    expect(await speechAvailability("en-GB", { SpeechRecognition: Fake, navigator: chrome })).toMatchObject({ route: "google", consent: "cloud-google" });
    expect(await speechAvailability("en-US", { webkitSpeechRecognition: Fake, navigator: safari })).toMatchObject({ route: "apple", consent: "cloud-apple" });
    expect(await speechAvailability("en-GB", { SpeechRecognition: withStatics({ available: async () => Promise.reject(new Error("no")) }), navigator: chrome })).toMatchObject({ route: "google" });
  });

  it("reads a denied microphone without opening it", async () => {
    const denied: SpeechScope = { navigator: { permissions: { query: async () => ({ state: "denied" }) } } };
    expect(await microphonePermission(denied)).toEqual({ granted: false, canAskAgain: false });
    expect(await microphonePermission({ navigator: {} })).toEqual({ granted: true, canAskAgain: true });
  });
});

describe("the binding under T3's controller", () => {
  function setup(local: boolean) {
    let draft: VoiceDraftSnapshot = { ownerKey: "draft", text: "Note: ", selection: { start: 6, end: 6 }, revision: 0 };
    const commits: Array<string> = [];
    let controller: VoiceInputController | null = null;
    const binding = new WebSpeechBinding({ scope: { SpeechRecognition: Fake, navigator: chrome }, onStatus: (status) => void controller?.handleRecorderStatus(status) });
    binding.configure({ lang: "en-GB", local });
    controller = new VoiceInputController({
      recorder: binding.recorder,
      getTranscriber: () => binding.transcriber,
      requestPermission: async () => ({ granted: true, canAskAgain: true }),
      configureRecording: async () => undefined,
      releaseRecording: async () => undefined,
      deleteRecording: (uri) => binding.forget(uri),
      readDraft: () => draft,
      commitDraft: (text) => {
        commits.push(text);
        draft = { ...draft, text, revision: draft.revision + 1 };
      },
      onStateChange: () => undefined,
    });
    return { controller, binding, commits, edit: (text: string) => (draft = { ...draft, text, revision: draft.revision + 1 }) };
  }

  it("a transcript lands in the draft (and only there)", async () => {
    const { controller, commits } = setup(true);
    await controller.start();
    expect(controller.currentState.phase).toBe("recording");
    const recognition = Fake.last!;
    expect(recognition).toMatchObject({ lang: "en-GB", continuous: true, interimResults: false, processLocally: true, started: 1 });
    recognition.hear("plan my week", "starting Monday");
    await controller.stop();
    expect(commits).toEqual(["Note: plan my week starting Monday"]);
    expect(controller.currentState.phase).toBe("idle");
  });

  it("a draft edited while listening isn't overwritten", async () => {
    const { controller, commits, edit } = setup(false);
    await controller.start();
    expect(Fake.last!.processLocally).toBe(false);
    Fake.last!.hear("never mind");
    edit("Typed meanwhile");
    await controller.stop();
    expect(commits).toEqual([]);
    expect(controller.currentState).toMatchObject({ phase: "error" });
  });

  it("recognition ending by itself finishes with what it heard; an error says why", async () => {
    const first = setup(true);
    await first.controller.start();
    Fake.last!.hear("all done");
    Fake.last!.onend?.();
    await vi.waitFor(() => expect(first.commits).toEqual(["Note: all done"]));

    const second = setup(true);
    await second.controller.start();
    Fake.last!.onerror?.({ error: "not-allowed" });
    Fake.last!.onend?.();
    await vi.waitFor(() => expect(second.controller.currentState).toMatchObject({ phase: "error", error: expect.stringMatching(/Microphone access is blocked/) }));
    expect(second.commits).toEqual([]);
  });

  it("silence is \"No speech was detected\", nothing written", async () => {
    const { controller, commits } = setup(true);
    await controller.start();
    await controller.stop();
    expect(commits).toEqual([]);
    expect(controller.currentState).toMatchObject({ phase: "error", error: "No speech was detected." });
    controller.cancel();
  });
});
