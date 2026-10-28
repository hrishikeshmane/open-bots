// @vitest-environment jsdom
/**
 * The avatar's badge for "waiting on you" (research 28 §5 item 1): a Bot whose last reply hands the
 * next step back gets a quiet ring where a card's solid badge would be; a card, work or a failure
 * keeps its own badge.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { RosterAvatar } from "./parts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

type Row = Parameters<typeof RosterAvatar>[0]["row"];

function badgeOf(row: Row) {
  act(() => root?.unmount());
  host?.remove();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(RosterAvatar, { badge: "list", row, size: 36 })));
  return host.querySelector("[data-badge]")?.getAttribute("data-badge") ?? null;
}

const base = { avatar: null, name: "Ana", waitingOnYou: false } as const;

describe("RosterAvatar: waiting on you", () => {
  it("rings a row whose Bot's reply hands back, idle or unread", () => {
    expect(badgeOf({ ...base, status: "idle", waitingOnYou: true })).toBe("waiting-on-you");
    expect(badgeOf({ ...base, status: "unread", waitingOnYou: true })).toBe("waiting-on-you");
  });

  it("keeps a card's, work's and a failure's badge, and none for a plain idle row", () => {
    expect(badgeOf({ ...base, status: "needs-you" })).toBe("needs-you");
    expect(badgeOf({ ...base, status: "working" })).toBe("working");
    expect(badgeOf({ ...base, status: "error" })).toBe("error");
    expect(badgeOf({ ...base, status: "idle" })).toBe(null);
  });
});
