// @vitest-environment jsdom
/**
 * A card the Bot's permission level may answer by itself waits out of sight for its grace (bot-kit
 * selfAnswer.ts), then shows. Its wake must come though a timer fires a moment early: the hold armed
 * one timer keyed on the release time, so an early wake left the card out of sight until something
 * else rendered (qa-5, the same flaw as the typing hold's).
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("@open-bots/bot-kit/chat", async (importOriginal) => ({ ...(await importOriginal<typeof import("@open-bots/bot-kit/chat")>()), levelMayAnswer: () => true }));

const { useSelfAnsweredHold } = await import("./selfAnsweredHold");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pending = { kind: "pending", key: "pending", runId: "run-1" } as unknown as BotFeedRow;
const card = { kind: "approval", key: "request:r1", ended: null, approval: { live: true, runId: "run-1" } } as unknown as BotFeedRow;
const chat = { sync: { status: "live" }, model: { instanceId: "claude-bots" }, items: [] } as never;

describe("useSelfAnsweredHold", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("shows a card that arrived while you watched once its grace is over, though the timer fires early", () => {
    // Chrome rounds a timer's delay down to whole milliseconds: this one fires 1 ms early.
    const fake = window.setTimeout;
    vi.spyOn(window, "setTimeout").mockImplementation(((callback: () => void, ms?: number) => fake(callback, Math.max(0, Math.floor(ms ?? 0) - 1))) as never);
    const result = { current: new Set<string>() as ReadonlySet<string> };
    function Probe(props: { readonly rows: ReadonlyArray<BotFeedRow> }) {
      result.current = useSelfAnsweredHold(props.rows, chat, "important").held;
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(Probe, { rows: [pending] })));
    act(() => vi.advanceTimersByTime(0.5));
    act(() => root.render(createElement(Probe, { rows: [card, pending] })));
    expect([...result.current]).toEqual(["request:r1"]);
    act(() => vi.advanceTimersByTime(999.5));
    expect([...result.current]).toEqual(["request:r1"]);
    act(() => vi.advanceTimersByTime(100));
    expect([...result.current]).toEqual([]);
  });
});
