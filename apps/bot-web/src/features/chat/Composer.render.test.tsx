// @vitest-environment jsdom
/**
 * The composer is only for writing (docs/design/simplify-v04.md changes 2 and 3): no approval-mode
 * menu in a Bot's chat (a Bot always asks first, and the menu could change nothing), while a raw
 * chat keeps its mode menu because there it is a real choice. Dictate (Voice M1): a mic beside
 * Send only where the browser has speech recognition; what it hears lands in the draft and nothing
 * is ever sent; a draft edited while it listened is left alone.
 */
import { act, createElement, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const toasts = vi.hoisted(() => [] as Array<{ title: string; description?: string }>);
vi.mock("../../lib/toast", () => ({ toast: (options: { title: string; description?: string }) => (toasts.push(options), "toast") }));

const { Composer } = await import("./Composer");
type Handle = import("./Composer").ComposerHandle;

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= Observer as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The browser's speech recognition, as a test drives it. */
class FakeRecognition {
  static instances: Array<FakeRecognition> = [];
  static available: ((options: { langs: ReadonlyArray<string>; processLocally: boolean }) => Promise<string>) | undefined = undefined;
  static install: ((options: { langs: ReadonlyArray<string>; processLocally: boolean }) => Promise<boolean>) | undefined = undefined;
  lang = "";
  continuous = false;
  interimResults = true;
  processLocally = false;
  started = false;
  onresult: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() {
    FakeRecognition.instances.push(this);
  }
  start() {
    this.started = true;
  }
  stop() {
    queueMicrotask(() => this.onend?.());
  }
  abort() {
    this.onend?.();
  }
  say(transcript: string) {
    this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, length: 1, 0: { transcript } }] });
  }
}

let root: Root | null = null;
let drafts = 0;
let host: HTMLElement | null = null;
const scope = globalThis as { SpeechRecognition?: unknown };
// jsdom says it is Apple's ("Apple Computer, Inc."): here, a Chrome, whose cloud is Google's.
Object.defineProperty(navigator, "vendor", { value: "Google Inc.", configurable: true });
beforeEach(() => {
  localStorage.clear();
  FakeRecognition.instances = [];
  FakeRecognition.available = undefined;
  FakeRecognition.install = undefined;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  delete scope.SpeechRecognition;
});

function render(props: { readonly phone: boolean; readonly runtimeLocked: boolean; readonly onSend?: () => Promise<boolean>; readonly ref?: React.Ref<Handle>; readonly extra?: Record<string, unknown> }) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      createElement(Composer, {
        botName: "Chief of Staff",
        phone: props.phone,
        running: false,
        canSteer: false,
        canAttachImages: true,
        userTexts: [],
        onSend: props.onSend ?? (async () => true),
        onStop: () => undefined,
        model: { label: "Sonnet", provider: "Bots (Claude)", choices: [], current: "claude-bots/sonnet" },
        runtimeMode: "approval-required",
        runtimeLocked: props.runtimeLocked,
        onRuntimeMode: () => undefined,
        draftKey: `test:draft:${++drafts}`,
        ...(props.ref ? { ref: props.ref } : {}),
        // A raw chat picks its model; a Bot's is its own.
        ...(props.runtimeLocked ? {} : { onModel: () => undefined }),
        ...props.extra,
      }),
    ),
  );
  return host;
}

const settle = async () => {
  for (let round = 0; round < 6; round += 1) await act(async () => await new Promise((resolve) => setTimeout(resolve, 0)));
};
const click = async (element: Element | null) => {
  expect(element).not.toBeNull();
  await act(async () => (element as HTMLElement).click());
  await settle();
};
const field = (view: HTMLElement) => view.querySelector<HTMLTextAreaElement>("[data-testid=composer-input]")!;
const recognition = () => FakeRecognition.instances.at(-1)!;

describe("the composer at rest", () => {
  for (const phone of [false, true]) {
    it(`has no mic without speech recognition (${phone ? "phone" : "desktop"})`, () => {
      const view = render({ phone, runtimeLocked: true });
      expect(view.querySelector("[data-testid=composer-dictate]")).toBeNull();
      expect(view.textContent ?? "").not.toMatch(/Voice|Dictate/);
      expect(view.querySelector("[data-testid=composer-send]")).not.toBeNull();
    });

    it(`shows the mic beside Send where the browser can listen (${phone ? "phone" : "desktop"})`, () => {
      scope.SpeechRecognition = FakeRecognition;
      const view = render({ phone, runtimeLocked: true });
      const mic = view.querySelector("[data-testid=composer-dictate]");
      expect(mic?.getAttribute("aria-label")).toBe("Dictate");
      expect(mic?.getAttribute("data-phase")).toBe("idle");
      expect(view.querySelector("[data-testid=composer-send]")).not.toBeNull();
    });
  }

  it("shows the mic in a raw chat's two-row layout too", () => {
    scope.SpeechRecognition = FakeRecognition;
    const view = render({ phone: false, runtimeLocked: false });
    expect(view.querySelector("[data-testid=composer-dictate]")).not.toBeNull();
  });

  it("has no approval-mode menu in a Bot's chat (it always asks first)", () => {
    const view = render({ phone: false, runtimeLocked: true });
    expect(view.querySelector("[data-testid=mode-chip]")).toBeNull();
    expect(view.textContent ?? "").not.toMatch(/Ask first|Supervised/);
    // Nor a model control that can't change it (calm-ui §1.6): the Bot panel names its model.
    expect(view.querySelector("[data-testid=model-chip]")).toBeNull();
    expect(view.querySelector("[data-testid=composer]")?.getAttribute("data-model")).toMatch(/^Sonnet/);
  });

  it("keeps the mode menu in a raw chat, where it changes something", () => {
    const view = render({ phone: false, runtimeLocked: false });
    const chip = view.querySelector("[data-testid=mode-chip]");
    expect(chip).not.toBeNull();
    expect(chip!.getAttribute("aria-label")).toBe("Approvals: Asks first");
  });

  it("draws the model as T3's ghost composer control, not a filled chip", () => {
    const chip = render({ phone: false, runtimeLocked: false }).querySelector("[data-testid=model-chip]")!;
    expect(chip.getAttribute("aria-label")?.startsWith("Model: Sonnet")).toBe(true);
    expect(chip.querySelector("[data-composer-control-icon]")).not.toBeNull();
  });
});

describe("dictation", () => {
  it("asks once where the audio goes, then writes what it heard into the draft and sends nothing", async () => {
    scope.SpeechRecognition = FakeRecognition;
    const onSend = vi.fn(async () => true);
    const view = render({ phone: false, runtimeLocked: true, onSend });
    await click(view.querySelector("[data-testid=composer-dictate]"));
    // No on-device recognition here: the browser's cloud, which needs a yes first.
    const sheet = document.querySelector("[data-testid=voice-consent]");
    expect(sheet?.getAttribute("data-kind")).toBe("cloud-google");
    expect(document.querySelector("[data-testid=voice-consent-where]")?.textContent).toBe("Sent to Google");
    expect(FakeRecognition.instances).toHaveLength(0);
    await click(document.querySelector("[data-testid=voice-consent-allow]"));
    expect(JSON.parse(localStorage.getItem("openbots.voice.v1") ?? "{}").allowed[0].kind).toBe("cloud-google");

    // Listening: read-only field, no Send, Cancel · status · Done.
    expect(recognition().started).toBe(true);
    expect(recognition().processLocally).toBe(false);
    expect(field(view).readOnly).toBe(true);
    expect(view.querySelector("[data-testid=composer-send]")).toBeNull();
    expect(view.querySelector("[aria-label=Dictate]")).toBeNull();
    expect(view.querySelector("[data-testid=composer-dictate]")?.getAttribute("data-phase")).toBe("recording");
    expect(view.querySelector("[data-testid=dictate-cancel]")).not.toBeNull();
    expect(view.querySelector("[data-testid=dictate-status]")?.textContent).toMatch(/^Listening 0:0\d$/);
    expect(view.querySelector("[data-testid=dictate-confirm]")?.getAttribute("data-phase")).toBe("recording");
    expect(view.querySelector("[data-testid=composer]")?.getAttribute("data-dictation")).toBe("recording");

    act(() => recognition().say("buy oat milk"));
    await click(view.querySelector("[data-testid=dictate-confirm]"));
    expect(field(view).value).toBe("buy oat milk");
    expect(field(view).readOnly).toBe(false);
    expect(view.querySelector("[data-testid=composer-send]")).not.toBeNull();
    expect(onSend).not.toHaveBeenCalled();

    // Allowed on this device: the next dictation doesn't ask again, and adds at the caret.
    await click(view.querySelector("[data-testid=composer-dictate]"));
    expect(document.querySelector("[data-testid=voice-consent]")).toBeNull();
    act(() => recognition().say("and bread"));
    await click(view.querySelector("[data-testid=dictate-confirm]"));
    expect(field(view).value).toBe("buy oat milk and bread");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("leaves a draft that changed while it listened alone", async () => {
    scope.SpeechRecognition = FakeRecognition;
    localStorage.setItem("openbots.voice.v1", JSON.stringify({ v: 1, allowed: [{ kind: "cloud-google", at: "2026-10-21T00:00:00.000Z" }] }));
    const onSend = vi.fn(async () => true);
    const ref = createRef<Handle>();
    const view = render({ phone: true, runtimeLocked: true, onSend, ref });
    await click(view.querySelector("[data-testid=composer-dictate]"));
    expect(recognition().started).toBe(true);
    act(() => recognition().say("never lands"));
    // Edit as a new message, say, puts other text in while it listens.
    act(() => ref.current!.setText("written by hand"));
    await click(view.querySelector("[data-testid=dictate-confirm]"));
    expect(field(view).value).toBe("written by hand");
    const status = view.querySelector("[data-testid=dictate-status]");
    expect(status?.getAttribute("data-kind")).toBe("error");
    expect(status?.textContent).toMatch(/draft changed/);
    expect(view.querySelector("[data-testid=composer-dictate]")?.getAttribute("data-phase")).toBe("error");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("Cancel drops what it heard", async () => {
    scope.SpeechRecognition = FakeRecognition;
    localStorage.setItem("openbots.voice.v1", JSON.stringify({ v: 1, allowed: [{ kind: "cloud-google", at: "2026-10-21T00:00:00.000Z" }] }));
    const view = render({ phone: false, runtimeLocked: true });
    await click(view.querySelector("[data-testid=composer-dictate]"));
    act(() => recognition().say("not this"));
    await click(view.querySelector("[data-testid=dictate-cancel]"));
    expect(field(view).value).toBe("");
    expect(view.querySelector("[data-testid=composer-dictate]")?.getAttribute("data-phase")).toBe("idle");
  });

  it("listens on this device without asking when the browser offers it", async () => {
    scope.SpeechRecognition = FakeRecognition;
    FakeRecognition.available = async () => "available";
    const view = render({ phone: false, runtimeLocked: true });
    await click(view.querySelector("[data-testid=composer-dictate]"));
    expect(document.querySelector("[data-testid=voice-consent]")).toBeNull();
    expect(recognition().processLocally).toBe(true);
    await click(view.querySelector("[data-testid=dictate-cancel]"));
  });

  it("asks before downloading a speech pack, and downloads it from the tap", async () => {
    scope.SpeechRecognition = FakeRecognition;
    FakeRecognition.available = async () => "downloadable";
    const install = vi.fn(async () => true);
    FakeRecognition.install = install;
    const view = render({ phone: false, runtimeLocked: true });
    await click(view.querySelector("[data-testid=composer-dictate]"));
    expect(document.querySelector("[data-testid=voice-consent]")?.getAttribute("data-kind")).toBe("pack-google");
    expect(install).not.toHaveBeenCalled();
    await click(document.querySelector("[data-testid=voice-consent-allow]"));
    expect(install).toHaveBeenCalledWith({ langs: [navigator.language || "en-US"], processLocally: true });
    expect(recognition().processLocally).toBe(true);
    await click(view.querySelector("[data-testid=dictate-cancel]"));
  });

  it("Not now starts nothing and asks again next time", async () => {
    scope.SpeechRecognition = FakeRecognition;
    const view = render({ phone: false, runtimeLocked: true });
    await click(view.querySelector("[data-testid=composer-dictate]"));
    await click(document.querySelector("[data-testid=voice-consent-not-now]"));
    expect(FakeRecognition.instances).toHaveLength(0);
    expect(localStorage.getItem("openbots.voice.v1")).toBeNull();
    await click(view.querySelector("[data-testid=composer-dictate]"));
    expect(document.querySelector("[data-testid=voice-consent]")).not.toBeNull();
    await click(document.querySelector("[data-testid=voice-consent-not-now]"));
  });
});

describe("attachments", () => {
  const urls = { created: 0, revoked: 0 };
  beforeEach(() => {
    toasts.length = 0;
    urls.created = 0;
    urls.revoked = 0;
    URL.createObjectURL = () => `blob:test/${++urls.created}`;
    URL.revokeObjectURL = () => void (urls.revoked += 1);
  });
  const file = (name: string, type: string, size = 64) => new File([new Uint8Array(size).fill(1)], name, { type });
  const pick = async (view: HTMLElement, list: ReadonlyArray<File>) => {
    const input = view.querySelector<HTMLInputElement>("[data-testid=composer-file-input]")!;
    Object.defineProperty(input, "files", { configurable: true, value: list });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    await settle();
  };
  const bot = { onUploadFile: async () => ({ ok: false, error: "not in this test" }) };
  const held = (view: HTMLElement) => view.querySelectorAll("[data-testid=composer-image], [data-testid=composer-file]").length;

  it("shows a thumbnail per image, a poster for a video and a chip for anything else, each removable", async () => {
    const view = render({ phone: false, runtimeLocked: true, extra: bot });
    await pick(view, [file("a.png", "image/png"), file("clip.mp4", "video/mp4"), file("take.mov", ""), file("Q3.pdf", "application/pdf")]);
    expect(view.querySelectorAll("[data-testid=composer-image] img")).toHaveLength(1);
    const videos = view.querySelectorAll<HTMLVideoElement>("[data-testid=composer-video]");
    expect(videos).toHaveLength(2);
    for (const video of videos) {
      expect(video.getAttribute("preload")).toBe("metadata");
      expect(video.autoplay).toBe(false);
      expect(video.muted).toBe(true);
      expect(video.getAttribute("src")).toMatch(/^blob:test\/\d+#t=0\.1$/);
    }
    const chips = [...view.querySelectorAll("[data-testid=composer-file][data-kind=file]")];
    expect(chips.map((chip) => chip.textContent)).toEqual(["Q3.pdf64 B"]);
    expect(view.querySelectorAll("[aria-label^=Remove]")).toHaveLength(4);
    await click(view.querySelector("[aria-label='Remove clip.mp4']"));
    expect(held(view)).toBe(3);
    expect(urls.revoked).toBe(1);
    expect(toasts).toEqual([]);
  });

  it("keeps the first 20 and says so in a quiet toast, not inline", async () => {
    const view = render({ phone: false, runtimeLocked: true, extra: bot });
    await pick(view, [file("a.png", "image/png"), file("clip.mp4", "video/mp4"), ...Array.from({ length: 19 }, (_, index) => file(`note-${index + 1}.txt`, "text/plain"))]);
    expect(held(view)).toBe(20);
    expect(view.querySelector("[title^='note-18.txt']")).not.toBeNull();
    expect(view.querySelector("[title^='note-19.txt']")).toBeNull();
    expect(toasts).toEqual([{ title: "Up to 20 files a message", description: "Kept the first 20." }]);
    expect(view.querySelector("[data-testid=composer-attach-error]")).toBeNull();
    // A drop or a paste past the cap: the same rule, nothing more held.
    const input = view.querySelector<HTMLTextAreaElement>("[data-testid=composer-input]")!;
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: { files: [file("late.png", "image/png")] } });
    await act(async () => input.dispatchEvent(paste));
    await settle();
    expect(held(view)).toBe(20);
    expect(toasts).toHaveLength(2);
  });

  it("outside a Bot's chat takes images only, and says why inline", async () => {
    const view = render({ phone: false, runtimeLocked: true });
    await pick(view, [file("a.png", "image/png"), file("clip.mp4", "video/mp4")]);
    expect(held(view)).toBe(1);
    expect(view.querySelector("[data-testid=composer-attach-error]")?.textContent).toBe("Only images can be attached here.");
  });
});
