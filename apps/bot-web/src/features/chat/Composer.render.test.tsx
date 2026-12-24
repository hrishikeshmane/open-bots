// @vitest-environment jsdom
/**
 * The composer is only for writing (docs/design/simplify-v04.md changes 2 and 3): no approval-mode
 * menu in a Bot's chat (its permission level decides what asks, and the menu could change nothing), while a raw
 * chat keeps its mode menu because there it is a real choice. Dictate (Voice M1): a mic beside
 * Send only where the browser has speech recognition; what it hears lands in the draft and nothing
 * is ever sent; a draft edited while it listened is left alone.
 */
import { act, createElement, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { until } from "../../lib/until.testing";

const toasts = vi.hoisted(() => [] as Array<{ title: string; description?: string }>);
vi.mock("../../lib/toast", () => ({ toast: (options: { title: string; description?: string }) => (toasts.push(options), "toast") }));
// The on-screen keyboard (T3's detector is tested beside its copy in bot-ui): up or down per test.
const keyboard = vi.hoisted(() => ({ open: false }));
vi.mock("@open-bots/bot-ui/hooks/useSoftwareKeyboardOpen", () => ({ useSoftwareKeyboardOpen: () => keyboard.open }));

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
  keyboard.open = false;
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
/** The dictation pill fades out once it ends (an error's line covers it meanwhile); then the controls are back. */
const afterExit = () =>
  until("the dictation has ended and its pill has gone", () => {
    const phase = document.querySelector("[data-testid=composer]")?.getAttribute("data-dictation");
    return (phase === "idle" || phase === "error") && document.querySelector("[data-testid=composer-dictate][data-leaving]") === null;
  });
const field = (view: HTMLElement) => view.querySelector<HTMLTextAreaElement>("[data-testid=composer-input]")!;
const recognition = () => FakeRecognition.instances.at(-1)!;
const typeIn = async (view: HTMLElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(view), value);
    field(view).dispatchEvent(new Event("input", { bubbles: true }));
  });
};

describe("the composer at rest", () => {
  for (const runtimeLocked of [true, false]) {
    it(`marks the box its docked card is in, which the feed's jump pill keeps clear of (${runtimeLocked ? "a Bot's chat" : "a raw chat"})`, () => {
      const view = render({ phone: false, runtimeLocked, extra: { dock: createElement("p", { "data-testid": "docked" }, "Where should I start?") } });
      expect(view.querySelector("[data-testid=docked]")!.closest("[data-composer-box]")).not.toBeNull();
    });
  }
  for (const phone of [false, true]) {
    it(`has no mic without speech recognition (${phone ? "phone" : "desktop"})`, async () => {
      const view = render({ phone, runtimeLocked: true });
      expect(view.querySelector("[data-testid=composer-dictate]")).toBeNull();
      expect(view.textContent ?? "").not.toMatch(/Voice|Dictate/);
      // Grok's composer: no send arrow until there is something to send.
      expect(view.querySelector("[data-testid=composer-send]")).toBeNull();
      await typeIn(view, "hello");
      expect(view.querySelector("[data-testid=composer-send]")).not.toBeNull();
    });

    it(`shows the mic beside Send where the browser can listen (${phone ? "phone" : "desktop"})`, async () => {
      scope.SpeechRecognition = FakeRecognition;
      const view = render({ phone, runtimeLocked: true });
      const mic = view.querySelector("[data-testid=composer-dictate]");
      expect(mic?.getAttribute("aria-label")).toBe("Dictate");
      expect(mic?.getAttribute("data-phase")).toBe("idle");
      await typeIn(view, "hello");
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

  it("draws no chevron on its chips, and groups the model with Send on the right (T3 #25869)", async () => {
    const view = render({ phone: false, runtimeLocked: false });
    await typeIn(view, "hello");
    expect(view.querySelector("[data-composer-control-chevron]")).toBeNull();
    expect(view.querySelector("[data-testid=mode-chip] svg:nth-of-type(2)")).toBeNull();
    const model = view.querySelector("[data-testid=model-chip]")!;
    const send = view.querySelector("[data-testid=composer-send]")!;
    const group = model.closest(".ms-auto");
    expect(group?.contains(send)).toBe(true);
    expect(group?.contains(view.querySelector("[data-testid=mode-chip]"))).toBe(false);
  });
});

// "Deny and send" (research 29 WP7): only approvals hold the turn, so Enter denies them and steers.
/** What a person can reach: present and not inside an inert (stepped-aside) part. */
const offered = (view: HTMLElement, testId: string) => [...view.querySelectorAll(`[data-testid=${testId}]`)].filter((element) => element.closest("[inert]") === null);

describe("words given back (a failed send)", () => {
  it("go before what is typed, which stays, and are saved as the draft at once (a reload right away keeps them)", async () => {
    const ref = createRef<Handle>();
    const view = render({ phone: false, runtimeLocked: true, ref });
    const key = `test:draft:${drafts}`;
    await typeIn(view, "a half-written thought");
    act(() => ref.current!.giveBack("Plan the offsite"));
    expect(field(view).value).toBe("Plan the offsite\na half-written thought");
    // No debounce wait: it is in the draft now.
    expect(sessionStorage.getItem(key)).toBe("Plan the offsite\na half-written thought");
    // Given back again (a second reload before the first was sent): not doubled.
    act(() => ref.current!.giveBack("Plan the offsite"));
    expect(field(view).value).toBe("Plan the offsite\na half-written thought");
  });
});

describe("the controls at the end of the row (Grok's composer)", () => {
  it("offers the Bot-coloured dictate circle while empty, then the ghost mic and Send once there is a draft", async () => {
    scope.SpeechRecognition = FakeRecognition;
    const view = render({ phone: false, runtimeLocked: true });
    expect(offered(view, "composer-dictate").map((mic) => mic.getAttribute("data-variant"))).toEqual(["accent"]);
    expect(offered(view, "composer-send")).toHaveLength(0);
    await typeIn(view, "hello");
    expect(offered(view, "composer-dictate").map((mic) => mic.getAttribute("data-variant"))).toEqual(["ghost"]);
    expect(offered(view, "composer-send")).toHaveLength(1);
    await typeIn(view, "");
    expect(offered(view, "composer-dictate").map((mic) => mic.getAttribute("data-variant"))).toEqual(["accent"]);
    expect(offered(view, "composer-send")).toHaveLength(0);
  });

  it("keeps every control in the same place: the swapped-out ones stay mounted, inert, in their slots", async () => {
    scope.SpeechRecognition = FakeRecognition;
    const view = render({ phone: true, runtimeLocked: true });
    const slots = () => [...view.querySelectorAll("[data-testid=composer] button")].map((button) => button.closest("[inert]") === null);
    const empty = slots();
    await typeIn(view, "hello");
    // The same buttons, in the same order: only which ones are reachable changed.
    expect(slots()).toHaveLength(empty.length);
    expect(slots()).not.toEqual(empty);
  });

  it("while the Bot works: Stop where Send was, and once you type, Send there and Stop before it", async () => {
    scope.SpeechRecognition = FakeRecognition;
    const onStop = vi.fn();
    const view = render({ phone: false, runtimeLocked: true, extra: { running: true, canSteer: true, onStop } });
    expect(offered(view, "composer-stop")).toHaveLength(1);
    expect(offered(view, "composer-send")).toHaveLength(0);
    expect(offered(view, "composer-dictate").map((mic) => mic.getAttribute("data-variant"))).toEqual(["ghost"]);
    await typeIn(view, "also check the invoice");
    expect(offered(view, "composer-send")).toHaveLength(1);
    expect(offered(view, "composer-stop")).toHaveLength(1);
    const [stop] = offered(view, "composer-stop");
    const [send] = offered(view, "composer-send");
    // Send keeps the far end (where it always is); Stop sits just before it.
    expect(stop!.compareDocumentPosition(send!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await click(stop!);
    expect(onStop).toHaveBeenCalledOnce();
  });

  it("tells the chat how much of its height is its own typed lines (the feed keeps still for those)", async () => {
    const ref = createRef<Handle>();
    const view = render({ phone: false, runtimeLocked: true, ref });
    // jsdom lays nothing out: the field's content height is what a browser would measure.
    let content = 24;
    Object.defineProperty(field(view), "scrollHeight", { configurable: true, get: () => content });
    await typeIn(view, "one line");
    expect(ref.current!.fieldGrowth()).toBe(0);
    content = 96;
    await typeIn(view, "one\ntwo\nthree\nfour");
    expect(ref.current!.fieldGrowth()).toBe(72);
    content = 24;
    await typeIn(view, "");
    expect(ref.current!.fieldGrowth()).toBe(0);
  });

  it("without dictation, an empty composer offers nothing at the end and Send appears with a draft", async () => {
    const view = render({ phone: true, runtimeLocked: true });
    expect(offered(view, "composer-dictate")).toHaveLength(0);
    expect(offered(view, "composer-send")).toHaveLength(0);
    await typeIn(view, "hi");
    expect(offered(view, "composer-send")).toHaveLength(1);
  });
});

describe("while approvals wait", () => {
  const send = (view: HTMLElement) => view.querySelector<HTMLButtonElement>("[data-testid=composer-send]")!;
  for (const phone of [false, true]) {
    it(`says before you type that a send denies (QA Q-02), offers no Stop, and its send button says Deny and send (${phone ? "phone" : "desktop"})`, () => {
      const ref = createRef<Handle>();
      const view = render({ phone, runtimeLocked: true, ref, extra: { running: true, held: true, redirecting: true } });
      // The Bot waits on you: the field says what a send does before you type (QA Q-02), no red Stop (the card has Deny).
      // A phone keeps the whole line short enough for its field (bot-kit PHONE_PLACEHOLDER_CHARS).
      expect(field(view).placeholder).toBe(phone ? "Deny and redirect Chief of…" : "Deny and redirect Chief of Staff…");
      expect(offered(view, "composer-stop")).toHaveLength(0);
      act(() => ref.current!.setText("No, just list them"));
      expect(offered(view, "composer-stop")).toHaveLength(0);
      expect(send(view).getAttribute("aria-label")).toBe("Deny and send");
      expect(send(view).getAttribute("data-dispatch")).toBe("redirect");
      expect(send(view).title).toMatch(/^Deny and send \(↵\) · Queue \((⌘|Ctrl\+)↵\)$/u);
      // The keyboard hint, on a desktop only: ⌘↵ still queues behind the cards.
      if (!phone) expect(view.textContent).toMatch(/↵ deny and send · \S+↵ queue/u);
    });
  }

  it("on a phone (390), once words are typed, a line says the send denies; never on a desktop or without a redirect", () => {
    const ref = createRef<Handle>();
    const view = render({ phone: true, runtimeLocked: true, ref, extra: { running: true, held: true, redirecting: true } });
    const hint = () => view.querySelector("[data-testid=composer-redirect-hint]")?.textContent ?? null;
    // Empty: nothing to deny with yet.
    expect(hint()).toBeNull();
    act(() => ref.current!.setText("No, just list them"));
    expect(hint()).toBe("Sending denies the waiting request");
    act(() => root?.unmount());
    host?.remove();
    const desk = createRef<Handle>();
    const desktop = render({ phone: false, runtimeLocked: true, ref: desk, extra: { running: true, held: true, redirecting: true } });
    act(() => desk.current!.setText("No, just list them"));
    expect(desktop.querySelector("[data-testid=composer-redirect-hint]")).toBeNull();
    act(() => root?.unmount());
    host?.remove();
    const plain = createRef<Handle>();
    const steering = render({ phone: true, runtimeLocked: true, ref: plain, extra: { running: true, canSteer: true } });
    act(() => plain.current!.setText("Also check Porto"));
    expect(steering.querySelector("[data-testid=composer-redirect-hint]")).toBeNull();
  });

  it("with a handoff in front and an approval behind, says which a send denies, on a desktop too (review WP4 r1)", () => {
    const ref = createRef<Handle>();
    const targets = { denies: ["Run a command"], leaves: 1 };
    const view = render({ phone: false, runtimeLocked: true, ref, extra: { running: true, held: true, redirecting: true, redirectTargets: targets } });
    expect(field(view).placeholder).toBe("Deny 1 of 2 and redirect Chief of Staff…");
    act(() => ref.current!.setText("No, just list them"));
    expect(view.querySelector("[data-testid=composer-redirect-hint]")?.textContent).toBe("Sending denies Run a command");
  });

  it("while a question holds the turn: Message, no Stop, and Enter's queue said once (FLOW-WALK A1)", () => {
    const ref = createRef<Handle>();
    const view = render({ phone: false, runtimeLocked: true, ref, extra: { running: true, held: true } });
    expect(field(view).placeholder).toBe("Message Chief of Staff");
    expect(offered(view, "composer-stop")).toHaveLength(0);
    act(() => ref.current!.setText("Also check Porto"));
    const send = view.querySelector<HTMLButtonElement>("[data-testid=composer-send]")!;
    expect(send.title).toBe("Queue (↵)");
    expect(view.textContent).toMatch(/↵ queue/u);
    expect(view.textContent).not.toMatch(/↵ queue · /u);
  });

  it("is the usual steer and queue once no approval waits, or before a run is going", () => {
    expect(field(render({ phone: false, runtimeLocked: true, extra: { running: true, canSteer: true } })).placeholder).toBe("Steer Chief of Staff…");
    act(() => root?.unmount());
    host?.remove();
    expect(field(render({ phone: false, runtimeLocked: true, extra: { running: false, redirecting: true } })).placeholder).toBe("Message Chief of Staff");
  });

  it("gives the words back when the redirect sent nothing, keeping what was typed meanwhile", async () => {
    const ref = createRef<Handle>();
    let finish: (ok: boolean) => void = () => undefined;
    const view = render({ phone: false, runtimeLocked: true, ref, onSend: () => new Promise<boolean>((resolve) => (finish = resolve)), extra: { running: true, redirecting: true } });
    act(() => ref.current!.setText("Stop that"));
    await click(send(view));
    expect(ref.current!.getText()).toBe("");
    act(() => ref.current!.setText("Actually, wait"));
    await act(async () => finish(false));
    await settle();
    expect(ref.current!.getText()).toBe("Stop that\nActually, wait");
  });

  it("while the computer can't be reached mid-reply (running, held): no Stop, and a message that didn't get through comes back", async () => {
    const ref = createRef<Handle>();
    const view = render({ phone: false, runtimeLocked: true, ref, onSend: async () => false, extra: { running: true, held: true, canSteer: true } });
    expect(offered(view, "composer-stop")).toHaveLength(0);
    act(() => ref.current!.setText("also check the invoice"));
    expect(offered(view, "composer-stop")).toHaveLength(0);
    await click(send(view));
    await settle();
    expect(ref.current!.getText()).toBe("also check the invoice");
  });

  it("told no reply is under way, a failed send is not given back (its failed bubble holds it): why the chat never says so mid-reply", async () => {
    const ref = createRef<Handle>();
    const view = render({ phone: false, runtimeLocked: true, ref, onSend: async () => false, extra: { running: false } });
    act(() => ref.current!.setText("also check the invoice"));
    await click(send(view));
    await settle();
    expect(ref.current!.getText()).toBe("");
  });
});

const type = (input: HTMLTextAreaElement, value: string) => {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(input, value);
    input.setSelectionRange(value.length, value.length);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const press = (input: HTMLTextAreaElement, init: KeyboardEventInit) => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  act(() => {
    input.dispatchEvent(event);
  });
  return event;
};
const nextFrame = () => act(async () => await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))));

describe("the phone keyboard (T3 #21763)", () => {
  const sender = () => {
    const sent: Array<string> = [];
    return { sent, onSend: async (text: string) => (sent.push(text), true) };
  };

  it("has no Send label on the keyboard's Return key", () => {
    const view = render({ phone: true, runtimeLocked: true });
    expect(field(view).hasAttribute("enterkeyhint")).toBe(false);
  });

  it("makes Return a new line while the keyboard is up, and leaves the line to the browser", async () => {
    keyboard.open = true;
    const { sent, onSend } = sender();
    const view = render({ phone: true, runtimeLocked: true, onSend: onSend as never });
    const input = field(view);
    type(input, "Line one");
    const enter = press(input, { key: "Enter" });
    await settle();
    expect(enter.defaultPrevented).toBe(false);
    expect(sent).toEqual([]);
  });

  it("sends with ⌘/Ctrl+Return, and folds the keyboard a frame after a send that starts a run", async () => {
    keyboard.open = true;
    const { sent, onSend } = sender();
    const view = render({ phone: true, runtimeLocked: true, onSend: onSend as never });
    const input = field(view);
    input.focus();
    type(input, "Line one\nLine two");
    expect(press(input, { key: "Enter", ctrlKey: true }).defaultPrevented).toBe(true);
    await settle();
    await nextFrame();
    expect(sent).toEqual(["Line one\nLine two"]);
    expect(document.activeElement).not.toBe(input);
  });

  it("folds it after a tap on the send arrow too", async () => {
    keyboard.open = true;
    const { sent, onSend } = sender();
    const view = render({ phone: true, runtimeLocked: true, onSend: onSend as never });
    const input = field(view);
    input.focus();
    type(input, "Hello");
    await click(view.querySelector("[data-testid=composer-send]"));
    await nextFrame();
    expect(sent).toEqual(["Hello"]);
    expect(document.activeElement).not.toBe(input);
  });

  it("keeps the keyboard up for a steer or a queue while the Bot works", async () => {
    keyboard.open = true;
    const { sent, onSend } = sender();
    const view = render({ phone: true, runtimeLocked: true, onSend: onSend as never, extra: { running: true, canSteer: true } });
    const input = field(view);
    input.focus();
    type(input, "Also check the logs");
    await click(view.querySelector("[data-testid=composer-send]"));
    await nextFrame();
    expect(sent).toEqual(["Also check the logs"]);
    expect(document.activeElement).toBe(input);
  });

  it("never sends on Safari's IME commit Enter (keyCode 229, isComposing false)", async () => {
    const { sent, onSend } = sender();
    const view = render({ phone: false, runtimeLocked: true, onSend: onSend as never });
    const input = field(view);
    type(input, "にほんご");
    const commit = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter" });
    Object.defineProperty(commit, "keyCode", { value: 229 });
    act(() => {
      input.dispatchEvent(commit);
    });
    await settle();
    expect(commit.defaultPrevented).toBe(false);
    expect(sent).toEqual([]);
  });

  it("still sends on Return with the keyboard down (a narrow desktop window), and never on a held key's repeat", async () => {
    const { sent, onSend } = sender();
    const view = render({ phone: true, runtimeLocked: true, onSend: onSend as never });
    const input = field(view);
    input.focus();
    type(input, "Hello");
    expect(press(input, { key: "Enter", repeat: true }).defaultPrevented).toBe(false);
    await settle();
    expect(sent).toEqual([]);
    expect(press(input, { key: "Enter" }).defaultPrevented).toBe(true);
    await settle();
    await nextFrame();
    expect(sent).toEqual(["Hello"]);
    // No keyboard to fold: the field keeps focus for the next message.
    expect(document.activeElement).toBe(input);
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
    await afterExit();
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

  it("keeps a draft that changed while it listened, and adds what it heard after it", async () => {
    scope.SpeechRecognition = FakeRecognition;
    localStorage.setItem("openbots.voice.v1", JSON.stringify({ v: 1, allowed: [{ kind: "cloud-google", at: "2026-10-21T00:00:00.000Z" }] }));
    const onSend = vi.fn(async () => true);
    const ref = createRef<Handle>();
    const view = render({ phone: true, runtimeLocked: true, onSend, ref });
    await click(view.querySelector("[data-testid=composer-dictate]"));
    expect(recognition().started).toBe(true);
    act(() => recognition().say("and this"));
    // Edit as a new message, say, puts other text in while it listens.
    act(() => ref.current!.setText("written by hand"));
    await click(view.querySelector("[data-testid=dictate-confirm]"));
    await afterExit();
    expect(field(view).value).toBe("written by hand and this");
    expect(view.querySelector("[data-testid=dictate-status]")).toBeNull();
    expect(view.querySelector("[data-testid=composer-dictate]")?.getAttribute("data-phase")).toBe("idle");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("Cancel drops what it heard", async () => {
    scope.SpeechRecognition = FakeRecognition;
    localStorage.setItem("openbots.voice.v1", JSON.stringify({ v: 1, allowed: [{ kind: "cloud-google", at: "2026-10-21T00:00:00.000Z" }] }));
    const view = render({ phone: false, runtimeLocked: true });
    await click(view.querySelector("[data-testid=composer-dictate]"));
    // An empty draft keeps its one row: "+" and the slots step aside (inert) under the toolbar.
    expect(offered(view, "composer-attach")).toHaveLength(0);
    expect(view.querySelector("[data-testid=composer-attach]")).not.toBeNull();
    expect(field(view).placeholder).toBe("");
    act(() => recognition().say("not this"));
    await click(view.querySelector("[data-testid=dictate-cancel]"));
    await afterExit();
    expect(field(view).value).toBe("");
    expect(view.querySelector("[data-testid=composer-dictate]")?.getAttribute("data-phase")).toBe("idle");
    expect(offered(view, "composer-attach")).toHaveLength(1);
    expect(field(view).placeholder).not.toBe("");
  });

  it("ends with Esc, and an error that stopped it takes the controls' row until Esc or typing, the field keeping the focus", async () => {
    scope.SpeechRecognition = FakeRecognition;
    localStorage.setItem("openbots.voice.v1", JSON.stringify({ v: 1, allowed: [{ kind: "cloud-google", at: "2026-10-21T00:00:00.000Z" }] }));
    const ref = createRef<Handle>();
    const view = render({ phone: false, runtimeLocked: true, ref });
    const escape = () => act(async () => field(view).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    const phase = () => view.querySelector("[data-testid=composer]")?.getAttribute("data-dictation");
    const stopWithError = async (byHand: string) => {
      await click(view.querySelector("[data-testid=composer-dictate]"));
      act(() => ref.current!.setText(byHand));
      act(() => {
        recognition().onerror?.({ error: "not-allowed" });
        recognition().onend?.();
      });
      await afterExit();
      expect(view.querySelector("[data-testid=dictate-status]")?.getAttribute("data-kind")).toBe("error");
      expect(offered(view, "composer-attach")).toHaveLength(0);
      act(() => field(view).focus());
    };

    await click(view.querySelector("[data-testid=composer-dictate]"));
    expect(phase()).toBe("recording");
    act(() => field(view).focus());
    await escape();
    await afterExit();
    expect(phase()).toBe("idle");
    expect(view.querySelector("[data-testid=dictate-status]")).toBeNull();
    expect(document.activeElement).toBe(field(view));

    await stopWithError("written by hand");
    await escape();
    await afterExit();
    expect(view.querySelector("[data-testid=dictate-status]")).toBeNull();
    expect(offered(view, "composer-attach")).toHaveLength(1);
    expect(document.activeElement).toBe(field(view));
    expect(field(view).value).toBe("written by hand");

    await stopWithError("written again");
    await typeIn(view, "written again, then more");
    await afterExit();
    expect(view.querySelector("[data-testid=dictate-status]")).toBeNull();
    expect(offered(view, "composer-attach")).toHaveLength(1);
    expect(field(view).value).toBe("written again, then more");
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

  it("a Bot receives a PDF in its inbox/, named on its own line; an image the model can't take goes there too (research 29 #21358)", async () => {
    const uploaded: Array<string> = [];
    const onUploadFile = async (picked: File) => (uploaded.push(picked.name), { ok: true, entry: { name: picked.name, path: `inbox/${picked.name}`, size: picked.size, modifiedAt: "2026-10-29T09:00:00Z", mime: picked.type || "application/pdf" } });
    const sends: Array<{ text: string; images: ReadonlyArray<{ readonly mimeType: string }> }> = [];
    const onSend = async (text: string, options: { readonly images: ReadonlyArray<{ readonly mimeType: string }> }) => (sends.push({ text, images: options.images }), true);
    const view = render({ phone: false, runtimeLocked: true, onSend: onSend as never, extra: { onUploadFile } });
    expect(view.querySelector<HTMLInputElement>("[data-testid=composer-file-input]")!.accept).toBe("");
    await pick(view, [file("Q3 report.pdf", "application/pdf", 2048), file("logo.svg", "image/svg+xml"), file("drag.png", "")]);
    expect(view.querySelector("[data-testid=composer-attach-error]")).toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(view), "Summarise this");
      field(view).dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(view.querySelector("[data-testid=composer-send]"));
    expect(uploaded).toEqual(["Q3 report.pdf", "logo.svg"]);
    expect(sends).toHaveLength(1);
    expect(sends[0]!.text).toMatch(/^Summarise this\n/);
    expect(sends[0]!.text).toContain("[file] inbox/Q3 report.pdf · PDF · 2 KB");
    // The untyped PNG (a drag from another app) goes to the model as T3's image type.
    expect(sends[0]!.images.map((image) => image.mimeType)).toEqual(["image/png"]);
  });

  it("a Bot's chat on a server that keeps files: both of two files reach its inbox/, a PDF named with a space too", async () => {
    const inbox: Array<string> = [];
    const onUploadFile = async (picked: File) => (inbox.push(picked.name), { ok: true, entry: { name: picked.name === "CLAUDE.md" ? "upload-CLAUDE.md" : picked.name, path: `inbox/${picked.name === "CLAUDE.md" ? "upload-CLAUDE.md" : picked.name}`, size: picked.size, modifiedAt: "2026-11-08T09:00:00Z", mime: picked.type } });
    const toT3: Array<string> = [];
    const attachFiles = { maxBytes: 50 * 1024 * 1024, upload: async (picked: File) => (toT3.push(picked.name), { ok: true, value: { id: "att-1", name: picked.name, mimeType: picked.type, sizeBytes: picked.size } }), discard: () => undefined };
    const sends: Array<{ text: string; files: unknown }> = [];
    const onSend = async (text: string, options: { readonly files?: unknown }) => (sends.push({ text, files: options.files }), true);
    const view = render({ phone: false, runtimeLocked: true, onSend: onSend as never, extra: { onUploadFile, attachFiles } });
    await pick(view, [file("Q3 report.pdf", "application/pdf", 600), file("CLAUDE.md", "text/markdown", 20)]);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(view), "Summarise these");
      field(view).dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(view.querySelector("[data-testid=composer-send]"));
    expect(inbox).toEqual(["Q3 report.pdf", "CLAUDE.md"]);
    expect(toT3).toEqual([]);
    expect(sends).toEqual([{ text: "Summarise these\n\n[file] inbox/Q3 report.pdf · PDF · 600 B\n[file] inbox/upload-CLAUDE.md · Markdown · 20 B", files: undefined }]);
  });

  it("a file the computer didn't take (a restart cut its upload) keeps the words and the file, and Retry sends them on a tap, never by itself", async () => {
    const uploads: Array<string> = [];
    let answers = false;
    const onUploadFile = async (picked: File) => {
      uploads.push(picked.name);
      return answers
        ? { ok: true, entry: { name: picked.name, path: `inbox/${picked.name}`, size: picked.size, modifiedAt: "2026-12-14T09:00:00Z", mime: "application/pdf" } }
        : { ok: false, error: `${picked.name}: OpenBots on your computer didn't answer.`, retry: true };
    };
    const sends: Array<string> = [];
    const onSend = async (text: string) => (sends.push(text), true);
    const view = render({ phone: false, runtimeLocked: true, onSend: onSend as never, extra: { onUploadFile } });
    await pick(view, [file("big-report.pdf", "application/pdf", 2048)]);
    await typeIn(view, "here is the file");
    await click(view.querySelector("[data-testid=composer-send]"));
    expect(view.querySelector("[data-testid=composer-attach-error]")?.textContent).toBe("big-report.pdf: OpenBots on your computer didn't answer. Retry");
    expect(field(view).value).toBe("here is the file");
    expect(held(view)).toBe(1);
    // Nothing goes again by itself, however long the page waits (D135 q7).
    await settle();
    expect(uploads).toEqual(["big-report.pdf"]);
    expect(sends).toEqual([]);
    // The computer is back: one tap sends the words and the file, as Send would.
    answers = true;
    await click(view.querySelector("[data-testid=composer-attach-retry]"));
    expect(uploads).toEqual(["big-report.pdf", "big-report.pdf"]);
    expect(sends).toEqual(["here is the file\n\n[file] inbox/big-report.pdf · PDF · 2 KB"]);
    expect(view.querySelector("[data-testid=composer-attach-error]")).toBeNull();
    expect(held(view)).toBe(0);
  });

  /** An inbox whose uploads wait until the test answers them. */
  const slowInbox = () => {
    const waiting: Array<(ok: boolean) => void> = [];
    const onUploadFile = (picked: File) =>
      new Promise((resolve) =>
        waiting.push((ok) =>
          resolve(
            ok
              ? { ok: true, entry: { name: picked.name, path: `inbox/${picked.name}`, size: picked.size, modifiedAt: "2026-12-22T09:00:00Z", mime: "application/pdf" } }
              : { ok: false, error: `${picked.name}: OpenBots on your computer didn't answer.`, retry: true },
          ),
        ),
      );
    const answer = async (ok: boolean) => {
      await act(async () => waiting.shift()!(ok));
      await settle();
    };
    return { onUploadFile, answer };
  };
  const draftNow = () => sessionStorage.getItem(`test:draft:${drafts}`);

  it("words typed while a sent message's files upload stay, as the next message", async () => {
    const { onUploadFile, answer } = slowInbox();
    const sends: Array<string> = [];
    const onSend = async (text: string) => (sends.push(text), true);
    const view = render({ phone: false, runtimeLocked: true, onSend: onSend as never, extra: { onUploadFile } });
    await pick(view, [file("Q3.pdf", "application/pdf", 2048)]);
    await typeIn(view, "Summarise this");
    await click(view.querySelector("[data-testid=composer-send]"));
    expect(view.querySelector("[data-testid=composer-uploading]")).not.toBeNull();
    await typeIn(view, "Summarise this\nand then the next one");
    await pick(view, [file("Q4.pdf", "application/pdf", 2048), file("chart.png", "image/png")]);
    await answer(true);
    expect(sends).toEqual(["Summarise this\n\n[file] inbox/Q3.pdf · PDF · 2 KB"]);
    expect(field(view).value).toBe("and then the next one");
    // Kept as the draft at once: a reload right away has them, and never the ones that went.
    expect(draftNow()).toBe("and then the next one");
    // Files attached meanwhile are the next message's too.
    expect([...view.querySelectorAll("[data-testid=composer-file], [data-testid=composer-image]")].map((tile) => tile.getAttribute("title"))).toEqual(["chart.png", expect.stringContaining("Q4.pdf")]);
  });

  it("nothing typed meanwhile: the box and its draft are empty once it went", async () => {
    const { onUploadFile, answer } = slowInbox();
    const view = render({ phone: false, runtimeLocked: true, extra: { onUploadFile } });
    await pick(view, [file("Q3.pdf", "application/pdf", 2048)]);
    await typeIn(view, "Summarise this");
    await click(view.querySelector("[data-testid=composer-send]"));
    await answer(true);
    expect(field(view).value).toBe("");
    expect(draftNow()).toBeNull();
    expect(held(view)).toBe(0);
  });

  it("an upload that fails keeps what was typed meanwhile, and Retry sends the box as it shows, once", async () => {
    const { onUploadFile, answer } = slowInbox();
    const sends: Array<string> = [];
    const onSend = async (text: string) => (sends.push(text), true);
    const view = render({ phone: false, runtimeLocked: true, onSend: onSend as never, extra: { onUploadFile } });
    await pick(view, [file("Q3.pdf", "application/pdf", 2048)]);
    await typeIn(view, "Summarise this");
    await click(view.querySelector("[data-testid=composer-send]"));
    await typeIn(view, "Summarise this, shortly");
    await answer(false);
    expect(field(view).value).toBe("Summarise this, shortly");
    expect(sends).toEqual([]);
    await click(view.querySelector("[data-testid=composer-attach-retry]"));
    await answer(true);
    expect(sends).toEqual(["Summarise this, shortly\n\n[file] inbox/Q3.pdf · PDF · 2 KB"]);
    expect(field(view).value).toBe("");
    expect(held(view)).toBe(0);
  });

  it("a steer that fails gives its image back beside one attached since", async () => {
    let answer: (ok: boolean) => void = () => {};
    const onSend = () => new Promise<boolean>((resolve) => (answer = resolve));
    const view = render({ phone: false, runtimeLocked: true, onSend, extra: { ...bot, running: true, canSteer: true } });
    await pick(view, [file("first.png", "image/png")]);
    await typeIn(view, "look");
    await click(view.querySelector("[data-testid=composer-send]"));
    await pick(view, [file("second.png", "image/png")]);
    await act(async () => answer(false));
    await settle();
    expect([...view.querySelectorAll("[data-testid=composer-image]")].map((tile) => tile.getAttribute("title"))).toEqual(["first.png", "second.png"]);
  });

  it("a file the computer refused (too large, its inbox full) offers no Retry: sending it again would only fail again", async () => {
    const onUploadFile = async (picked: File) => ({ ok: false, error: `${picked.name}: The file is too large.` });
    const view = render({ phone: false, runtimeLocked: true, extra: { onUploadFile } });
    await pick(view, [file("huge.pdf", "application/pdf")]);
    await typeIn(view, "this one");
    await click(view.querySelector("[data-testid=composer-send]"));
    expect(view.querySelector("[data-testid=composer-attach-error]")?.textContent).toBe("huge.pdf: The file is too large.");
    expect(view.querySelector("[data-testid=composer-attach-retry]")).toBeNull();
  });

  it("outside a Bot's chat the picker offers T3's image types only, and refuses another image type by name", async () => {
    const view = render({ phone: false, runtimeLocked: true });
    expect(view.querySelector<HTMLInputElement>("[data-testid=composer-file-input]")!.accept).toBe("image/png,image/jpeg,image/gif,image/webp");
    await pick(view, [file("logo.svg", "image/svg+xml"), file("empty.png", "image/png", 0)]);
    expect(held(view)).toBe(0);
    expect(view.querySelector("[data-testid=composer-attach-error]")?.textContent).toBe("empty.png is empty.");
  });
});

describe("the / menu, ↑ history and T3 file attachments", () => {
  const key = async (key: string, init: KeyboardEventInit = {}) => {
    await act(async () => field(document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })));
  };
  const typeAt = async (view: HTMLElement, value: string) => {
    await typeIn(view, value);
    await act(async () => {
      field(view).setSelectionRange(value.length, value.length);
      field(view).dispatchEvent(new Event("select", { bubbles: true }));
    });
  };
  const menuLabels = () => [...document.querySelectorAll("[data-testid=composer-menu-item]")].map((item) => item.textContent);

  it("lists the chat's commands after /, filters as you type, and Enter runs the highlighted one instead of sending", async () => {
    const ran: Array<string> = [];
    const sent: Array<string> = [];
    const commands = [
      { id: "a:fresh", type: "action", label: "Start fresh…", description: "A new home chat", run: () => ran.push("fresh") },
      { id: "p:compact", type: "prompt", kind: "command", name: "compact", label: "/compact", description: "Summarise" },
    ];
    const view = render({ phone: false, runtimeLocked: true, onSend: (async (text: string) => (sent.push(text), true)) as never, extra: { commands } });
    await typeAt(view, "/");
    expect(menuLabels()).toEqual(["Start fresh…A new home chat", "/compactSummarise"]);
    await typeAt(view, "/fre");
    expect(menuLabels()).toEqual(["Start fresh…A new home chat"]);
    await key("Enter");
    expect(ran).toEqual(["fresh"]);
    expect(sent).toEqual([]);
    expect(field(view).value).toBe("");
    // A prompt goes into the field; Esc closes the menu for that word, and Enter then sends it.
    await typeAt(view, "/comp");
    await key("Enter");
    expect(field(view).value).toBe("/compact ");
    await typeAt(view, "/nothing-like-it");
    expect(document.querySelector("[data-testid=composer-menu]")?.textContent).toBe("No matching command.");
    await key("Escape");
    expect(document.querySelector("[data-testid=composer-menu]")).toBeNull();
  });

  it("runs an action typed out in full with its space (\"/start fresh\"), never sends those words to the Bot", async () => {
    const ran: Array<string> = [];
    const sent: Array<string> = [];
    const commands = [
      { id: "a:fresh", type: "action", label: "Start fresh", description: "A new home chat", run: () => ran.push("fresh") },
      { id: "a:routine", type: "action", label: "New routine…", description: "Run something on a schedule", run: () => ran.push("routine") },
    ];
    const view = render({ phone: false, runtimeLocked: true, onSend: (async (text: string) => (sent.push(text), true)) as never, extra: { commands } });
    await typeAt(view, "/start fresh");
    expect(menuLabels()).toEqual(["Start freshA new home chat"]);
    await key("Enter");
    expect(ran).toEqual(["fresh"]);
    expect(sent).toEqual([]);
    expect(field(view).value).toBe("");
  });

  it("Esc keeps the menu shut while that / stays, and once it is deleted a new / opens it again", async () => {
    const commands = [{ id: "p:compact", type: "prompt", kind: "command", name: "compact", label: "/compact", description: "Summarise" }];
    const view = render({ phone: false, runtimeLocked: true, extra: { commands } });
    await typeAt(view, "/");
    expect(menuLabels()).toEqual(["/compactSummarise"]);
    await key("Escape");
    expect(document.querySelector("[data-testid=composer-menu]")).toBeNull();
    await typeAt(view, "/co");
    expect(document.querySelector("[data-testid=composer-menu]")).toBeNull();
    await typeAt(view, "");
    await typeAt(view, "/");
    expect(menuLabels()).toEqual(["/compactSummarise"]);
  });

  it("↑ in an empty field walks back through what you sent, ↓ comes forward", async () => {
    const view = render({ phone: false, runtimeLocked: true, extra: { userTexts: ["first ask", "second ask"] } });
    await act(async () => field(view).focus());
    await key("ArrowUp");
    expect(field(view).value).toBe("second ask");
    await act(async () => field(view).setSelectionRange(0, 0));
    await key("ArrowUp");
    expect(field(view).value).toBe("first ask");
    await act(async () => field(view).setSelectionRange(field(view).value.length, field(view).value.length));
    await key("ArrowDown");
    expect(field(view).value).toBe("second ask");
  });

  it("uploads a PDF to T3 as soon as it is attached and sends it by id with the message", async () => {
    const uploads: Array<string> = [];
    const attachFiles = {
      maxBytes: 50 * 1024 * 1024,
      upload: async (picked: File, events: { readonly onProgress?: (progress: number) => void }) => {
        uploads.push(picked.name);
        events.onProgress?.(0.5);
        return { ok: true, value: { id: "att-1", name: picked.name, mimeType: picked.type, sizeBytes: picked.size } };
      },
      discard: () => undefined,
    };
    const sends: Array<{ text: string; files: unknown }> = [];
    const onSend = async (text: string, options: { readonly files?: unknown }) => (sends.push({ text, files: options.files }), true);
    const view = render({ phone: false, runtimeLocked: true, onSend: onSend as never, extra: { attachFiles } });
    const input = view.querySelector<HTMLInputElement>("[data-testid=composer-file-input]")!;
    expect(input.accept).toBe("");
    Object.defineProperty(input, "files", { configurable: true, value: [new File([new Uint8Array(3000)], "Q3.pdf", { type: "application/pdf" })] });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    await settle();
    expect(uploads).toEqual(["Q3.pdf"]);
    expect(view.querySelector("[data-testid=composer-file]")?.getAttribute("data-route")).toBe("attachment");
    await typeIn(view, "Summarise this");
    await click(view.querySelector("[data-testid=composer-send]"));
    expect(sends).toEqual([{ text: "Summarise this", files: [{ id: "att-1", name: "Q3.pdf", mimeType: "application/pdf", sizeBytes: 3000 }] }]);
  });
});

describe("the field's text", () => {
  const sender = () => {
    const sent: Array<string> = [];
    return { sent, onSend: async (text: string) => (sent.push(text), true) };
  };

  it("is empty again after Return sends it, with the focus kept for the next message", async () => {
    const { sent, onSend } = sender();
    const view = render({ phone: false, runtimeLocked: true, onSend: onSend as never });
    const input = field(view);
    input.focus();
    type(input, "Hello there");
    expect(press(input, { key: "Enter" }).defaultPrevented).toBe(true);
    await settle();
    expect(sent).toEqual(["Hello there"]);
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
  });

  it("takes a new line on Shift+Return and sends nothing", async () => {
    const { sent, onSend } = sender();
    const view = render({ phone: false, runtimeLocked: true, onSend: onSend as never });
    const input = field(view);
    type(input, "Line one");
    expect(press(input, { key: "Enter", shiftKey: true }).defaultPrevented).toBe(false);
    await settle();
    expect(sent).toEqual([]);
    expect(input.value).toBe("Line one");
  });

  it("never sends on the Return that commits a composition (Japanese, Chinese, Korean input)", async () => {
    const { sent, onSend } = sender();
    const view = render({ phone: false, runtimeLocked: true, onSend: onSend as never });
    const input = field(view);
    act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
    });
    type(input, "かんじ");
    const commit = press(input, { key: "Enter", isComposing: true });
    act(() => {
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "漢字" }));
    });
    type(input, "漢字");
    await settle();
    expect(commit.defaultPrevented).toBe(false);
    expect(sent).toEqual([]);
    expect(input.value).toBe("漢字");
  });

  it("shows what the chat writes into it (a card's answer, words given back), and typing carries on from there", async () => {
    const ref = createRef<Handle>();
    const view = render({ phone: false, runtimeLocked: true, ref });
    act(() => ref.current!.setText("No, just list them"));
    expect(field(view).value).toBe("No, just list them");
    expect(ref.current!.getText()).toBe("No, just list them");
    await typeIn(view, "No, just list them all");
    act(() => ref.current!.setText(""));
    expect(field(view).value).toBe("");
    act(() => ref.current!.giveBack("Plan the offsite"));
    expect(field(view).value).toBe("Plan the offsite");
  });

  it("sizes itself to text the chat writes in, as it does to typed text", async () => {
    const ref = createRef<Handle>();
    const view = render({ phone: false, runtimeLocked: true, ref });
    // jsdom lays nothing out: a line is 24px of content height, as a browser measures it.
    Object.defineProperty(field(view), "scrollHeight", { configurable: true, get: () => 24 * field(view).value.split("\n").length });
    act(() => ref.current!.setText("one\ntwo\nthree\nfour"));
    expect(ref.current!.fieldGrowth()).toBe(72);
    act(() => ref.current!.setText("one"));
    expect(ref.current!.fieldGrowth()).toBe(0);
  });

  it("keeps each chat's draft: a composer for another chat starts empty, and coming back shows the draft", async () => {
    const view = render({ phone: false, runtimeLocked: true });
    const mine = `test:draft:${drafts}`;
    await typeIn(view, "a thought for this chat");
    act(() => root!.unmount());
    root = createRoot(view);
    const props = { botName: "Chief of Staff", phone: false, running: false, canSteer: false, canAttachImages: true, userTexts: [], onSend: async () => true, onStop: () => undefined, model: { label: "Sonnet", provider: "Bots (Claude)", choices: [], current: "claude-bots/sonnet" }, runtimeMode: "approval-required", runtimeLocked: true, onRuntimeMode: () => undefined };
    act(() => root!.render(createElement(Composer, { ...props, draftKey: "test:draft:other" } as never)));
    expect(field(view).value).toBe("");
    act(() => root!.render(createElement(Composer, { ...props, key: "back", draftKey: mine } as never)));
    expect(field(view).value).toBe("a thought for this chat");
  });

  it("saves the draft when the page goes before the typing pause passed (a reload right after the last key)", async () => {
    const view = render({ phone: false, runtimeLocked: true });
    const key = `test:draft:${drafts}`;
    await typeIn(view, "typed then reload at once");
    expect(sessionStorage.getItem(key)).toBeNull();
    act(() => void window.dispatchEvent(new Event("pagehide")));
    expect(sessionStorage.getItem(key)).toBe("typed then reload at once");
  });

  it("keeps what is typed when the composer changes its layout (a raw chat's two rows become a phone's pill)", async () => {
    const view = render({ phone: false, runtimeLocked: false });
    const key = `test:draft:${drafts}`;
    await typeIn(view, "half a thought");
    const props = { botName: "Chief of Staff", running: false, canSteer: false, canAttachImages: true, userTexts: [], onSend: async () => true, onStop: () => undefined, model: { label: "Sonnet", provider: "Bots (Claude)", choices: [], current: "claude-bots/sonnet" }, runtimeMode: "approval-required", runtimeLocked: false, onRuntimeMode: () => undefined, onModel: () => undefined, draftKey: key };
    act(() => root!.render(createElement(Composer, { ...props, phone: true } as never)));
    expect(field(view).value).toBe("half a thought");
    act(() => root!.render(createElement(Composer, { ...props, phone: false } as never)));
    expect(field(view).value).toBe("half a thought");
  });
});

describe("the browser's own undo history", () => {
  // A browser keeps its editing commands (typing, insertText, delete) on the field's undo history and
  // not a plain `value` write. This stands in for that contract, as jsdom has no editing commands.
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  let history: Array<string> = [];
  const doc = document as unknown as { execCommand?: (command: string, ui?: boolean, value?: string) => boolean };
  beforeEach(() => {
    history = [];
    doc.execCommand = (command, _ui, value) => {
      const element = document.activeElement;
      if (!(element instanceof HTMLTextAreaElement)) return false;
      if (command === "undo") {
        const previous = history.pop();
        if (previous === undefined) return false;
        setValue.call(element, previous);
      } else if (command === "insertText" || command === "delete") {
        history.push(element.value);
        const start = element.selectionStart;
        const end = element.selectionEnd;
        const inserted = command === "insertText" ? (value ?? "") : "";
        setValue.call(element, `${element.value.slice(0, command === "delete" && start === end ? Math.max(0, start - 1) : start)}${inserted}${element.value.slice(end)}`);
      } else return false;
      element.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    };
  });
  afterEach(() => {
    delete doc.execCommand;
  });
  const typeAsAPerson = async (view: HTMLElement, value: string) => {
    await act(async () => {
      field(view).focus();
      field(view).setSelectionRange(field(view).value.length, field(view).value.length);
      doc.execCommand!("insertText", false, value);
    });
  };

  it("steps back over text the app wrote in while you were in the field, as one edit (no older words spliced in)", async () => {
    const ref = createRef<Handle>();
    const view = render({ phone: false, runtimeLocked: true, ref });
    await typeAsAPerson(view, "old words");
    await act(async () => {
      field(view).select();
      doc.execCommand!("delete");
    });
    await typeAsAPerson(view, "ask");
    // The app writes the field (a queued message opened to edit, a menu pick, a recalled message).
    act(() => ref.current!.setText("Plan the offsite"));
    expect(field(view).value).toBe("Plan the offsite");
    await act(async () => void doc.execCommand!("undo"));
    expect(field(view).value).toBe("ask");
    expect(ref.current!.getText()).toBe("ask");
  });

  it("writes a field you are not in directly, never into the field you are in (the editing command acts on the focused one)", async () => {
    const ref = createRef<Handle>();
    const view = render({ phone: false, runtimeLocked: true, ref });
    const elsewhere = document.createElement("textarea");
    document.body.append(elsewhere);
    elsewhere.focus();
    act(() => ref.current!.setText("from the app"));
    expect(field(view).value).toBe("from the app");
    expect(elsewhere.value).toBe("");
    expect(history).toEqual([]);
    elsewhere.remove();
  });
});

describe("typing cost", () => {
  it("leaves the field's own text child alone while you type (a rewrite restyles the whole composer surface)", async () => {
    const view = render({ phone: false, runtimeLocked: true });
    const input = field(view);
    const rewrites: Array<string> = [];
    const observer = new MutationObserver((list) => {
      for (const change of list) if (change.target === input || change.target.parentNode === input) rewrites.push(change.type);
    });
    observer.observe(input, { childList: true, characterData: true, subtree: true });
    for (const value of ["h", "he", "hel", "hell", "hello"]) await typeIn(view, value);
    await settle();
    observer.disconnect();
    expect(input.value).toBe("hello");
    expect(rewrites).toEqual([]);
  });
});
