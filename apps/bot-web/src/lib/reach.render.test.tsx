// @vitest-environment jsdom
/** `useLauncherRestarting`: "Restarting…" on the launcher's word only, and not past a failed restart's cap (qa-fresh Q-05). */
import { act, createElement, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { RESTART_CAP_MS, useLauncherRestarting, type LauncherWord } from "./reach";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const isoNow = () => new Date(Date.now()).toISOString();

function mount() {
  const seen: Array<boolean> = [];
  // What each committed render said.
  function Probe(props: { readonly word: LauncherWord | null; readonly down: boolean }) {
    const restarting = useLauncherRestarting(props.word, props.down);
    useLayoutEffect(() => {
      seen.push(restarting);
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const render = (word: LauncherWord | null, down: boolean) => act(async () => root.render(createElement(Probe, { word, down })));
  return { seen, render, unmount: () => act(async () => root.unmount()) };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("useLauncherRestarting", () => {
  it("says it from the launcher's restart word, and stops once the cap passes with nothing back", async () => {
    vi.useFakeTimers();
    const probe = mount();
    const word: LauncherWord = { live: false, stopping: { for: "restart", at: isoNow() } };
    await probe.render(word, true);
    expect(probe.seen.at(-1)).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(RESTART_CAP_MS + 100);
    });
    expect(probe.seen.at(-1)).toBe(false);
    await probe.unmount();
  });

  it("never says it for a launcher stopped on purpose, from the first render", async () => {
    const probe = mount();
    await probe.render({ live: false, stopping: { for: "stop", at: isoNow() } }, true);
    await probe.render({ live: false, stopping: null }, true);
    await probe.render(null, true);
    expect(probe.seen.every((value) => !value)).toBe(true);
    await probe.unmount();
  });

  it("says nothing while the server is up", async () => {
    const probe = mount();
    await probe.render({ live: true, stopping: null }, false);
    expect(probe.seen.every((value) => !value)).toBe(true);
    await probe.unmount();
  });
});
