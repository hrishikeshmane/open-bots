// @vitest-environment jsdom
/**
 * A jump to a quoted message (`scrollToMessage`) travels only when a pointer asked for it: from the
 * keyboard (Enter on a quote card) or under reduced motion the chat jumps there at once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { scrollToMessage } from "./cards";

const calls: Array<ScrollIntoViewOptions | boolean | undefined> = [];
beforeEach(() => {
  document.body.innerHTML = '<div data-testid="chat-feed"><div data-row-key="user:1"><p data-message-target>Hello</p></div></div>';
  calls.length = 0;
  Element.prototype.scrollIntoView = function (options?: ScrollIntoViewOptions | boolean) {
    calls.push(options);
  };
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  delete document.documentElement.dataset.modality;
  delete document.documentElement.dataset.motion;
  document.body.innerHTML = "";
});

const behaviour = () => (calls[0] as ScrollIntoViewOptions | undefined)?.behavior;

describe("scrollToMessage", () => {
  it("glides after a pointer press", () => {
    document.documentElement.dataset.modality = "pointer";
    expect(scrollToMessage("user:1")).toBe(true);
    expect(behaviour()).toBe("smooth");
  });

  it("jumps at once after a key", () => {
    document.documentElement.dataset.modality = "keyboard";
    expect(scrollToMessage("user:1")).toBe(true);
    expect(behaviour()).toBe("auto");
  });

  it("jumps at once under Settings › Motion › Reduced, even after a pointer press", () => {
    document.documentElement.dataset.modality = "pointer";
    document.documentElement.dataset.motion = "reduced";
    expect(scrollToMessage("user:1")).toBe(true);
    expect(behaviour()).toBe("auto");
  });
});
