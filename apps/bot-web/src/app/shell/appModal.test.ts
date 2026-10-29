import { describe, expect, it } from "vite-plus/test";

import { appModalOf, closeStep, pathnameOf } from "./appModal";
import { allowedNow } from "./useGlobalShortcuts";

describe("route modals", () => {
  it("a route is a modal when its staticData says so (no path list)", () => {
    const modal = { behind: () => ({ path: "/", params: {} }) };
    expect(appModalOf({ staticData: { modal } })).toBe(modal);
    expect(appModalOf({ staticData: {} })).toBeNull();
    expect(appModalOf(undefined)).toBeNull();
  });

  it("a behind page's pathname fills its params in, encoded", () => {
    expect(pathnameOf({ path: "/", params: {} })).toBe("/");
    expect(pathnameOf({ path: "/bots/$slug", params: { slug: "ana" } })).toBe("/bots/ana");
    expect(pathnameOf({ path: "/bots/$slug/chats/$threadId", params: { slug: "a b", threadId: "t/1" } })).toBe("/bots/a%20b/chats/t%2F1");
  });
});

describe("closing the Settings modal", () => {
  it("steps back to the chat that opened it (one entry: section links replace)", () => {
    expect(closeStep({ href: "/bots/ana", index: 4 }, 5)).toEqual({ kind: "back", delta: -1 });
  });

  it("steps back past the entries a visit pushed (a link out and back in)", () => {
    expect(closeStep({ href: "/bots/ana", index: 2 }, 5)).toEqual({ kind: "back", delta: -3 });
  });

  it("opened cold (a deep link, a reload, a push): the modal's behind page, in place of this entry", () => {
    expect(closeStep(null, 0)).toEqual({ kind: "navigate", href: "/" });
    expect(closeStep(null, null)).toEqual({ kind: "navigate", href: "/" });
    expect(closeStep(null, 0, "/bots/ana")).toEqual({ kind: "navigate", href: "/bots/ana" });
  });

  it("reached by Back from a later page, or without an index: the page itself, never a guess at history", () => {
    expect(closeStep({ href: "/rooms/team", index: 6 }, 5)).toEqual({ kind: "navigate", href: "/rooms/team" });
    expect(closeStep({ href: "/rooms/team", index: null }, 5)).toEqual({ kind: "navigate", href: "/rooms/team" });
    expect(closeStep({ href: "/rooms/team", index: 3 }, null)).toEqual({ kind: "navigate", href: "/rooms/team" });
  });
});

describe("shortcuts under the Settings modal", () => {
  it("only the allowlisted ones fire while it is open", () => {
    expect(allowedNow({ inModal: true }, true)).toBe(true);
    expect(allowedNow({}, true)).toBe(false);
    expect(allowedNow({ inModal: false }, true)).toBe(false);
    expect(allowedNow({}, false)).toBe(true);
  });
});
