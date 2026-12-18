// @vitest-environment jsdom
/**
 * `useServerStopping`: only the launcher's word that it stops on purpose (`openbots stop`) reads as
 * "OpenBots isn't running"; a restart's word, no word, and a server that is up read as not stopping.
 */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

const topic = vi.hoisted(() => ({ value: { status: "loading" } as unknown }));
vi.mock("../connection/launcherEvents", () => ({ useLauncherTopic: () => topic.value }));
vi.mock("../connection/launcherTopics", () => ({ healthTopic: {} }));

const { useServerStopping } = await import("./reach");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function stopping(value: unknown, down: boolean): boolean {
  topic.value = value;
  let seen = false;
  function Probe() {
    seen = useServerStopping(down);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Probe)));
  act(() => root.unmount());
  return seen;
}

const at = "2026-12-18T00:00:00.000Z";
const ready = (word: unknown) => ({ status: "ready", value: { ok: true, stopping: word } });

describe("useServerStopping", () => {
  it("is the launcher's stop on purpose, heard while it answers or as its last word once it is gone", () => {
    expect(stopping(ready({ for: "stop", at }), true)).toBe(true);
    expect(stopping({ status: "error", value: { ok: true, stopping: { for: "stop", at } } }, true)).toBe(true);
  });

  it("a restart's word is not a stop: the page says it is restarting, not that it isn't running", () => {
    expect(stopping(ready({ for: "restart", at }), true)).toBe(false);
  });

  it("no word, no launcher answer yet, or a server that is up: not stopping", () => {
    expect(stopping(ready(null), true)).toBe(false);
    expect(stopping({ status: "loading" }, true)).toBe(false);
    expect(stopping(ready({ for: "stop", at }), false)).toBe(false);
  });
});
