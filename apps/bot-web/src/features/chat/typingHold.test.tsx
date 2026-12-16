// @vitest-environment jsdom
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { arrivedLive, useTypingHold } from "./typingHold";

const row = (kind: BotFeedRow["kind"], key: string) => ({ kind, key }) as BotFeedRow;
const keys = (rows: ReadonlyArray<BotFeedRow>) => rows.map((entry) => entry.key);
const user = row("user", "user:1");
const pending = row("pending", "pending");
const first = row("assistant", "assistant:a");
const second = row("assistant", "assistant:b");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("useTypingHold", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  /** Renders the hook; `rerender` passes new rows, `result.current` is what it returned last. */
  const mount = (rows: ReadonlyArray<BotFeedRow>, live = true) => {
    const result = { current: [] as ReadonlyArray<BotFeedRow> };
    function Probe(props: { readonly rows: ReadonlyArray<BotFeedRow>; readonly live: boolean }) {
      result.current = useTypingHold(props.rows, props.live);
      return null;
    }
    const root = createRoot(document.createElement("div"));
    const rerender = (props: { readonly rows: ReadonlyArray<BotFeedRow>; readonly live: boolean }) => act(() => root.render(createElement(Probe, props)));
    rerender({ rows, live });
    return { result, rerender };
  };

  it("what the chat opens with shows at once, and is not a live arrival", () => {
    const { result } = mount([user, first]);
    expect(keys(result.current)).toEqual(["user:1", "assistant:a"]);
    expect(arrivedLive("assistant:a")).toBe(false);
  });

  it("a reply that comes fast waits behind the pending row until it has shown 500 ms", () => {
    const view = mount([]);
    view.rerender({ rows: [user, pending], live: true });
    act(() => vi.advanceTimersByTime(200));
    view.rerender({ rows: [user, first, pending], live: true });
    expect(keys(view.result.current)).toEqual(["user:1", "pending"]);
    expect(arrivedLive("assistant:a")).toBe(true);
    act(() => vi.advanceTimersByTime(310));
    expect(keys(view.result.current)).toEqual(["user:1", "assistant:a", "pending"]);
  });

  it("the pending row stays while it holds a reply, even once the run has ended", () => {
    const view = mount([]);
    view.rerender({ rows: [user, pending], live: true });
    view.rerender({ rows: [user, first], live: true });
    expect(keys(view.result.current)).toEqual(["user:1", "pending"]);
    act(() => vi.advanceTimersByTime(510));
    expect(keys(view.result.current)).toEqual(["user:1", "assistant:a"]);
  });

  it("shows the held rows though the wake comes a moment early (qa-5: a chat frozen until any other render)", () => {
    // Chrome rounds a timer's delay down to whole milliseconds, so the wake can land a fraction
    // before the release: that render still holds, works out the same release time, and its effect
    // (keyed on that time) never armed again. The chat kept an ended run's pending row and held the
    // rows after it until something else re-rendered (chat-claude-fixes "Not answered", 28 s).
    const fake = window.setTimeout;
    vi.spyOn(window, "setTimeout").mockImplementation(((callback: () => void, ms?: number) => fake(callback, Math.max(0, Math.floor(ms ?? 0) - 1))) as never);
    const view = mount([]);
    view.rerender({ rows: [user, pending], live: true });
    view.rerender({ rows: [user, first], live: true });
    expect(keys(view.result.current)).toEqual(["user:1", "pending"]);
    act(() => vi.advanceTimersByTime(499.5));
    expect(keys(view.result.current)).toEqual(["user:1", "pending"]);
    act(() => vi.advanceTimersByTime(100));
    expect(keys(view.result.current)).toEqual(["user:1", "assistant:a"]);
  });

  it("each next bubble waits its own turn behind the pending row", () => {
    const view = mount([]);
    view.rerender({ rows: [user, pending], live: true });
    act(() => vi.advanceTimersByTime(600));
    view.rerender({ rows: [user, first, pending], live: true });
    expect(keys(view.result.current)).toEqual(["user:1", "assistant:a", "pending"]);
    view.rerender({ rows: [user, first, second, pending], live: true });
    expect(keys(view.result.current)).toEqual(["user:1", "assistant:a", "pending"]);
    act(() => vi.advanceTimersByTime(510));
    expect(keys(view.result.current)).toEqual(["user:1", "assistant:a", "assistant:b", "pending"]);
  });

  it("a reply with no pending row before it (nothing was typing) shows at once", () => {
    const view = mount([user]);
    view.rerender({ rows: [user, row("assistant", "assistant:c")], live: true });
    expect(keys(view.result.current)).toEqual(["user:1", "assistant:c"]);
  });

  it("holds nothing while the chat is not live", () => {
    const view = mount([user, pending], false);
    view.rerender({ rows: [user, row("assistant", "assistant:d"), pending], live: false });
    expect(keys(view.result.current)).toEqual(["user:1", "assistant:d", "pending"]);
  });
});
