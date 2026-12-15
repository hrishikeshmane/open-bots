// @vitest-environment jsdom
/**
 * A message link opens the chat at its reply and keeps it there while the chat settles
 * (scrollToLinkedMessage): not put back only now and then, but held every frame of the first second.
 */
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { scrollToLinkedMessage } from "./cards";

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("a linked reply while the chat settles", () => {
  it("is put back as soon as the chat moves it away, not only at the next timed put-back", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    const feed = document.createElement("div");
    feed.dataset.testid = "chat-feed";
    Object.defineProperty(feed, "clientHeight", { value: 800 });
    feed.getBoundingClientRect = () => ({ top: 0, bottom: 800, height: 800, left: 0, right: 600, width: 600, x: 0, y: 0, toJSON: () => ({}) });
    const row = document.createElement("div");
    row.dataset.rowKey = "assistant:1";
    let top = 2_000;
    row.getBoundingClientRect = () => ({ top, bottom: top + 100, height: 100, left: 0, right: 600, width: 600, x: 0, y: top, toJSON: () => ({}) });
    const placed = vi.fn(() => void (top = 300));
    row.scrollIntoView = placed;
    feed.append(row);
    document.body.append(feed);

    await expect(scrollToLinkedMessage("assistant:1")).resolves.toBe(true);
    expect(top).toBe(300);
    // The chat settles: a reply above renders and the feed keeps to the bottom, so the linked one is out of view.
    await vi.advanceTimersByTimeAsync(100);
    top = -500;
    await vi.advanceTimersByTimeAsync(50);
    expect(top).toBe(300);
    // The reader scrolls: it is left where they put it.
    feed.dispatchEvent(new Event("wheel"));
    top = -500;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(top).toBe(-500);
  });
});
