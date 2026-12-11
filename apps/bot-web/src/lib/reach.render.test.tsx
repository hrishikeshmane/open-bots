// @vitest-environment jsdom
/** `useRestarting`: a drop from live reads as a restart for RESTART_GRACE_MS, then not (qa-fresh Q-05). */
import { act, createElement, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { RESTART_GRACE_MS, useRestarting } from "./reach";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount() {
  const seen: Array<boolean> = [];
  // What each committed render said (a render React throws away for a state set in render isn't shown).
  function Probe(props: { readonly live: boolean; readonly down: boolean }) {
    const restarting = useRestarting(props.live, props.down);
    useLayoutEffect(() => {
      seen.push(restarting);
    });
    return null;
  }
  const element = document.createElement("div");
  const root = createRoot(element);
  const render = (live: boolean, down: boolean) => act(async () => root.render(createElement(Probe, { live, down })));
  return { seen, render, unmount: () => act(async () => root.unmount()) };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("useRestarting", () => {
  it("is true from the first render after a live connection drops, and false once the grace ends", async () => {
    vi.useFakeTimers();
    const probe = mount();
    await probe.render(true, false);
    expect(probe.seen.at(-1)).toBe(false);
    probe.seen.length = 0;
    await probe.render(false, true);
    // No render of the drop says "isn't running" first.
    expect(probe.seen.length).toBeGreaterThan(0);
    expect(probe.seen.every(Boolean)).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(RESTART_GRACE_MS + 100);
    });
    expect(probe.seen.at(-1)).toBe(false);
    // Back, then down again: a new restart.
    await probe.render(true, false);
    await probe.render(false, true);
    expect(probe.seen.at(-1)).toBe(true);
    await probe.unmount();
  });

  it("never says it for a page that opened while the server was down", async () => {
    const probe = mount();
    await probe.render(false, true);
    expect(probe.seen.every((value) => !value)).toBe(true);
    await probe.unmount();
  });
});
