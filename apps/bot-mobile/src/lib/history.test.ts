import { describe, expect, it } from "vite-plus/test";

import { historyLine, wantsEarlier } from "./history.ts";

const idle = { hasMore: true, loading: false, error: null } as const;

describe("older messages", () => {
  it("asks for the page before only when there is one and nothing is on its way", () => {
    expect(wantsEarlier(idle, false)).toBe(true);
    expect(wantsEarlier(null, false)).toBe(false);
    expect(wantsEarlier({ ...idle, hasMore: false }, false)).toBe(false);
    expect(wantsEarlier({ ...idle, loading: true }, false)).toBe(false);
    expect(wantsEarlier(idle, true)).toBe(false);
  });

  it("does not retry a failed page on every scroll: the line offers Retry instead", () => {
    const failed = { ...idle, error: "socket closed" };
    expect(wantsEarlier(failed, false)).toBe(false);
    expect(historyLine(failed)).toEqual({ kind: "failed", text: "Couldn't load earlier messages · Retry" });
  });

  it("says it is loading, and nothing at rest", () => {
    expect(historyLine({ ...idle, loading: true })).toEqual({ kind: "loading", text: "Loading earlier messages" });
    expect(historyLine(idle)).toBeNull();
    expect(historyLine(null)).toBeNull();
  });
});
