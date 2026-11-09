// @vitest-environment jsdom
/**
 * The dictation pill: while it listens the clock counts from when the microphone opened, the
 * server's route draws a waveform (the browser's speech route the dot); while the server cleans the
 * transcript up, Skip; a tapped start enters, a ⌘D start appears at once; when it ends a tapped
 * one fades out for TOOLBAR_EXIT_MS (and takes no clicks), a ⌘D one goes at once.
 */
import { resolveVoiceComposerPresentation } from "@open-bots/bot-kit/voice";
import type { VoiceInputPhase, VoiceInputState } from "@open-bots/t3-adapter/voice";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { DictateToolbar, TOOLBAR_EXIT_MS, useDictateToolbar } from "./DictateControl";
import { liveRecording } from "./liveRecording";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom has no canvas or ResizeObserver: the waveform's loop needs neither to mount here.
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  liveRecording.end();
  vi.useRealTimers();
});

function render(phase: VoiceInputPhase, onConfirm = () => undefined) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const state = { phase, error: null, errorAction: null } as const;
  act(() => root!.render(createElement(DictateToolbar, { phase, presentation: resolveVoiceComposerPresentation(state, 0), onCancel: () => undefined, onConfirm })));
  return host;
}

describe("the dictation pill", () => {
  it("counts from when the microphone opened, and draws the waveform on the server's route", () => {
    vi.useFakeTimers();
    liveRecording.start({ metered: true, byKeyboard: false });
    liveRecording.recording(performance.now() - 7_200);
    const view = render("recording");
    expect(view.querySelector("[data-testid=dictate-clock]")?.textContent).toBe("0:07");
    act(() => vi.advanceTimersByTime(1_000));
    expect(view.querySelector("[data-testid=dictate-clock]")?.textContent).toBe("0:08");
    expect(view.querySelector("[data-testid=voice-waveform]")).not.toBeNull();
    expect(view.querySelector("[data-testid=dictate-status]")?.textContent).toBe("Listening 0:08");
  });

  it("starts the clock when the microphone opens, even after the pill showed", () => {
    vi.useFakeTimers();
    liveRecording.start({ metered: true, byKeyboard: false });
    const view = render("recording");
    expect(view.querySelector("[data-testid=dictate-clock]")?.textContent).toBe("0:00");
    liveRecording.recording(performance.now() - 3_000);
    act(() => vi.advanceTimersByTime(300));
    expect(view.querySelector("[data-testid=dictate-clock]")?.textContent).toBe("0:03");
  });

  it("keeps the listening dot on the browser's route, which has no audio level", () => {
    liveRecording.start({ metered: false, byKeyboard: false });
    liveRecording.recording(performance.now());
    const view = render("recording");
    expect(view.querySelector("[data-testid=voice-waveform]")).toBeNull();
    expect(view.querySelector(".animate-status-pulse, [class*=status-pulse]")).not.toBeNull();
  });

  it("offers Skip while the server cleans the transcript up", () => {
    const onConfirm = vi.fn();
    const view = render("post-processing", onConfirm);
    expect(view.querySelector("[data-testid=dictate-status]")?.textContent).toBe("Cleaning it up");
    expect(view.querySelector("[data-testid=dictate-confirm]")).toBeNull();
    act(() => view.querySelector<HTMLButtonElement>("[data-testid=dictate-skip]")!.click());
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("enters when tapped, and appears at once when started with the shortcut", () => {
    liveRecording.start({ metered: true, byKeyboard: false });
    const tapped = render("preparing").querySelector("[data-testid=composer-dictate]")!.className;
    act(() => root?.unmount());
    liveRecording.start({ metered: true, byKeyboard: true });
    const keyed = render("preparing").querySelector("[data-testid=composer-dictate]")!.className;
    expect(tapped).toContain("starting:opacity-0");
    expect(keyed).not.toContain("starting:");
  });

  it("stays to fade out after a tapped dictation ends, then goes; a ⌘D one goes at once", () => {
    vi.useFakeTimers();
    const recording: VoiceInputState = { phase: "recording", error: null, errorAction: null };
    function Composer(props: { readonly active: VoiceInputState | null }) {
      const toolbar = useDictateToolbar(props.active);
      return toolbar ? createElement(DictateToolbar, { ...toolbar, onCancel: () => undefined, onConfirm: () => undefined }) : null;
    }
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const pill = () => host!.querySelector("[data-testid=composer-dictate]");
    for (const byKeyboard of [false, true]) {
      liveRecording.start({ metered: false, byKeyboard });
      act(() => root!.render(createElement(Composer, { active: recording })));
      expect(pill()?.hasAttribute("data-leaving")).toBe(false);
      liveRecording.end();
      act(() => root!.render(createElement(Composer, { active: null })));
      if (byKeyboard) {
        expect(pill()).toBeNull();
        continue;
      }
      expect(pill()?.hasAttribute("data-leaving")).toBe(true);
      expect(pill()?.hasAttribute("inert")).toBe(true);
      act(() => vi.advanceTimersByTime(TOOLBAR_EXIT_MS - 10));
      expect(pill()).not.toBeNull();
      act(() => vi.advanceTimersByTime(20));
      expect(pill()).toBeNull();
    }
  });
});
