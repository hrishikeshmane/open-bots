/**
 * Read aloud: one speechSynthesis queue, the reply as speakable chunks, the Bot's voice when this
 * device has it (else the default), and a stop that a late "interrupted" error can't undo.
 */
import { afterEach, describe, expect, it } from "vite-plus/test";

import { auditionName, readAloudSupported, readingKey, stopAudition, stopReading, toggleAudition, toggleReadAloud } from "./readAloud";
import { stopAllVoice } from "./stopSignal";

class Utterance {
  text: string;
  lang = "";
  voice: { name: string; lang: string } | null = null;
  rate = 1;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

function fakeSpeech() {
  const queue: Array<Utterance> = [];
  const log = { cancels: 0 };
  const voices = [
    { name: "Alex", lang: "en-US", localService: true, default: true },
    { name: "Daniel", lang: "en-GB", localService: true, default: false },
  ];
  const speechSynthesis = {
    speak: (utterance: Utterance) => queue.push(utterance),
    cancel: () => {
      log.cancels += 1;
      // The browser's way: the interrupted ones say "error", later.
      const dropped = queue.splice(0);
      queueMicrotask(() => dropped.forEach((utterance) => utterance.onerror?.()));
    },
    getVoices: () => voices,
  };
  return { scope: { speechSynthesis, SpeechSynthesisUtterance: Utterance }, queue, log };
}

afterEach(() => stopReading({}));

describe("read aloud", () => {
  it("needs speechSynthesis and its utterance", () => {
    expect(readAloudSupported({})).toBe(false);
    expect(readAloudSupported(fakeSpeech().scope)).toBe(true);
  });

  it("speaks the reply's words in chunks, in the Bot's voice", () => {
    const { scope, queue } = fakeSpeech();
    const long = `# Plan\n\n${"This sentence is long enough to need splitting soon. ".repeat(8)}\n\n\`\`\`ts\nconst x = 1;\n\`\`\``;
    expect(toggleReadAloud("row:1", long, { name: "Daniel", lang: "en-GB" }, scope)).toBe(true);
    expect(readingKey()).toBe("row:1");
    expect(queue.length).toBeGreaterThan(1);
    expect(queue.every((utterance) => utterance.text.length <= 200)).toBe(true);
    expect(queue.map((utterance) => utterance.text).join(" ")).not.toMatch(/[#`]|const x/);
    expect(queue.at(-1)!.text).toMatch(/code block/);
    expect(queue.every((utterance) => utterance.voice?.name === "Daniel" && utterance.lang === "en-GB")).toBe(true);
    // The last chunk's end is the end.
    queue.at(-1)!.onend?.();
    expect(readingKey()).toBeNull();
  });

  it("falls back to the default voice when the Bot's isn't on this device", () => {
    const { scope, queue } = fakeSpeech();
    toggleReadAloud("row:1", "Hello there.", { name: "Samantha", lang: "en-US" }, scope);
    expect(queue[0]!.voice).toBeNull();
  });

  it("a second tap stops it; a late error from the cancel doesn't touch the next reading", async () => {
    const { scope, log } = fakeSpeech();
    toggleReadAloud("row:1", "First reply.", null, scope);
    expect(toggleReadAloud("row:1", "First reply.", null, scope)).toBe(false);
    expect(readingKey()).toBeNull();
    expect(log.cancels).toBeGreaterThan(0);
    toggleReadAloud("row:1", "First reply.", null, scope);
    toggleReadAloud("row:2", "Second reply.", null, scope);
    expect(readingKey()).toBe("row:2");
    await Promise.resolve();
    await Promise.resolve();
    expect(readingKey()).toBe("row:2");
  });

  it("stops on a route change or a hidden tab (stop all voice)", () => {
    const { scope } = fakeSpeech();
    const global = globalThis as { speechSynthesis?: unknown; SpeechSynthesisUtterance?: unknown };
    Object.assign(global, scope);
    try {
      toggleReadAloud("row:1", "Something to read.", null);
      expect(readingKey()).toBe("row:1");
      stopAllVoice();
      expect(readingKey()).toBeNull();
    } finally {
      delete global.speechSynthesis;
      delete global.SpeechSynthesisUtterance;
    }
  });

  it("a Bot without its own voice reads in this device's reading voice, at its speed", () => {
    const { scope, queue } = fakeSpeech();
    toggleReadAloud("row:1", "Hello there.", null, scope, { rate: 1.2, fallback: { name: "Daniel", lang: "en-GB" } });
    expect(queue[0]!.voice?.name).toBe("Daniel");
    expect(queue[0]!.rate).toBe(1.2);
    // The Bot's own voice wins; one missing here falls back to the reading voice.
    stopReading(scope);
    toggleReadAloud("row:2", "Hello there.", { name: "Alex", lang: "en-US" }, scope, { fallback: { name: "Daniel", lang: "en-GB" } });
    expect(queue.at(-1)!.voice?.name).toBe("Alex");
    stopReading(scope);
    toggleReadAloud("row:3", "Hello there.", { name: "Samantha", lang: "en-US" }, scope, { fallback: { name: "Daniel", lang: "en-GB" } });
    expect(queue.at(-1)!.voice?.name).toBe("Daniel");
  });

  it("an audition plays at the chosen rate, stops when another starts, and closing Settings stops it", () => {
    const { scope, queue, log } = fakeSpeech();
    expect(toggleAudition("en-GB|Daniel", { name: "Daniel", lang: "en-GB" }, 0.85, scope)).toBe(true);
    expect(readingKey()).toBe("audition:en-GB|Daniel");
    expect(queue[0]!).toMatchObject({ rate: 0.85, text: "Hi, I'm Daniel. This is how I'll read replies to you." });
    const cancels = log.cancels;
    toggleAudition("en-US|Alex", { name: "Alex", lang: "en-US" }, 1, scope);
    expect(log.cancels).toBeGreaterThan(cancels);
    expect(readingKey()).toBe("audition:en-US|Alex");
    // Its own play again stops it.
    expect(toggleAudition("en-US|Alex", { name: "Alex", lang: "en-US" }, 1, scope)).toBe(false);
    toggleAudition("en-US|Alex", { name: "Alex", lang: "en-US" }, 1, scope);
    stopAudition(scope);
    expect(readingKey()).toBeNull();
    // A reply being read is not an audition: closing Settings leaves it.
    toggleReadAloud("row:1", "A reply.", null, scope);
    stopAudition(scope);
    expect(readingKey()).toBe("row:1");
  });

  it("a sample names the voice only by a short first name", () => {
    expect(auditionName("Microsoft Aleksandra Online (Natural)")).toBe("Aleksandra");
    expect(auditionName("Bartholomew Fitzgerald (Enhanced)")).toBe("Bartholomew Fitzgerald");
    expect(auditionName("Google português do Brasil")).toBeNull();
    expect(auditionName("Google UK English Female")).toBeNull();
    expect(auditionName("Ava")).toBe("Ava");
  });
});
