// @vitest-environment jsdom
/**
 * ⌘D (Ctrl+D off a Mac): a tap starts and the next tap finishes; held past HOLD_MS, letting go
 * finishes (hold to talk); key repeat does nothing; Esc cancels; nothing starts under a dialog;
 * with two composers, the focused one listens.
 */
import type { VoiceInputPhase } from "@open-bots/t3-adapter/voice";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { RELEASE_SEND_OFF, stepReleaseSend, type ReleaseSendState } from "./releaseSend";
import { HOLD_MS, isDictationChord, useDictationShortcut, type ShortcutSpeech } from "./useDictationShortcut";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });

let root: Root | null = null;
const roots: Array<Root> = [];
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  act(() => roots.splice(0).forEach((each) => each.unmount()));
  document.body.innerHTML = "";
  vi.useRealTimers();
});

/** A dictation whose phase follows start and stop, as the controller's does. */
function mount(onHold?: ShortcutSpeech["onHold"]) {
  const speech = { phase: "idle" as VoiceInputPhase, starts: 0, stops: 0, cancels: 0 };
  function Harness() {
    const value: ShortcutSpeech = {
      available: true,
      phase: speech.phase,
      start: async () => {
        speech.starts += 1;
        speech.phase = "recording";
      },
      stop: () => {
        speech.stops += 1;
        speech.phase = "transcribing";
      },
      cancel: () => {
        speech.cancels += 1;
        speech.phase = "idle";
      },
      onHold,
    };
    useDictationShortcut(new Proxy(value, { get: (target, key) => (key === "phase" ? speech.phase : target[key as keyof ShortcutSpeech]) }));
    return null;
  }
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(Harness)));
  return speech;
}

const press = (type: "keydown" | "keyup", init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent(type, { code: "KeyD", key: "d", metaKey: true, bubbles: true, cancelable: true, ...init });
  window.dispatchEvent(event);
  return event;
};
const flush = () => act(async () => await Promise.resolve());

describe("⌘D dictation", () => {
  it("a tap starts listening and takes the browser's ⌘D; the next tap finishes", async () => {
    const speech = mount();
    const down = press("keydown");
    press("keyup");
    await flush();
    expect(down.defaultPrevented).toBe(true);
    expect(speech).toMatchObject({ starts: 1, stops: 0, phase: "recording" });
    press("keydown");
    press("keyup");
    await flush();
    expect(speech).toMatchObject({ starts: 1, stops: 1 });
  });

  it("held past the threshold, letting go finishes (hold to talk); key repeat does nothing", async () => {
    vi.useFakeTimers();
    const speech = mount();
    press("keydown");
    await flush();
    press("keydown", { repeat: true });
    press("keydown", { repeat: true });
    vi.advanceTimersByTime(HOLD_MS + 50);
    expect(speech.starts).toBe(1);
    // macOS can drop the D keyup while ⌘ is held: letting go of ⌘ finishes too.
    press("keyup", { code: "MetaLeft", key: "Meta", metaKey: false });
    await flush();
    expect(speech).toMatchObject({ starts: 1, stops: 1 });
  });

  it("tells Send when you let go about the press and the release: a hold arms it, a tap doesn't", async () => {
    vi.useFakeTimers();
    let state: ReleaseSendState = RELEASE_SEND_OFF;
    const sends: Array<boolean> = [];
    const feed = (event: Parameters<NonNullable<ShortcutSpeech["onHold"]>>[0]) => {
      state = stepReleaseSend(state, event.type === "blur" ? { type: "input" } : { type: event.type, at: event.at }, true).state;
    };
    const finish = () => {
      state = stepReleaseSend(state, { type: "commit", added: true }, true).state;
      const next = stepReleaseSend(state, { type: "finished" }, true);
      state = next.state;
      sends.push(next.send);
    };
    const speech = mount(feed);
    // A hold: down, past the threshold, up.
    press("keydown");
    await flush();
    vi.advanceTimersByTime(HOLD_MS + 100);
    press("keyup");
    await flush();
    expect(speech.stops).toBe(1);
    finish();
    // A tap starts; the second tap stops; neither arms it.
    speech.phase = "idle";
    press("keydown");
    vi.advanceTimersByTime(40);
    press("keyup");
    await flush();
    press("keydown");
    press("keyup");
    await flush();
    finish();
    expect(sends).toEqual([true, false]);
  });

  it("Esc cancels while it listens", async () => {
    const speech = mount();
    press("keydown");
    press("keyup");
    await flush();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
    expect(speech).toMatchObject({ cancels: 1, phase: "idle" });
  });

  it("starts nothing while a dialog is open, or for another chord", async () => {
    const speech = mount();
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    press("keydown");
    await flush();
    dialog.remove();
    press("keydown", { shiftKey: true });
    press("keydown", { metaKey: false, ctrlKey: true });
    await flush();
    expect(speech.starts).toBe(0);
  });

  it("dictates into the composer whose field has the focus, else the latest one", async () => {
    const composer = () => {
      const field = document.createElement("textarea");
      document.body.append(field);
      const speech = { phase: "idle" as VoiceInputPhase, starts: 0 };
      function Harness() {
        useDictationShortcut({
          available: true,
          get phase() {
            return speech.phase;
          },
          start: async () => {
            speech.starts += 1;
            speech.phase = "recording";
          },
          stop: () => undefined,
          cancel: () => (speech.phase = "idle"),
          field: { current: field },
        });
        return null;
      }
      const host = document.createElement("div");
      document.body.append(host);
      const own = createRoot(host);
      roots.push(own);
      act(() => own.render(createElement(Harness)));
      return { field, speech };
    };
    const first = composer();
    const second = composer();
    first.field.focus();
    press("keydown");
    press("keyup");
    await flush();
    expect([first.speech.starts, second.speech.starts]).toEqual([1, 0]);
    first.speech.phase = "idle";
    first.field.blur();
    press("keydown");
    press("keyup");
    await flush();
    expect([first.speech.starts, second.speech.starts]).toEqual([1, 1]);
  });

  it("is ⌘D on a Mac and Ctrl+D elsewhere", () => {
    const chord = { code: "KeyD", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
    expect(isDictationChord({ ...chord, metaKey: true }, true)).toBe(true);
    expect(isDictationChord({ ...chord, ctrlKey: true }, true)).toBe(false);
    expect(isDictationChord({ ...chord, ctrlKey: true }, false)).toBe(true);
    expect(isDictationChord({ ...chord, metaKey: true }, false)).toBe(false);
  });
});
