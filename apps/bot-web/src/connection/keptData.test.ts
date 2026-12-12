// @vitest-environment jsdom
/**
 * What this browser may keep of a server (keptData.ts): nothing once the server refused it, and
 * nothing it could not confirm for KEEP_DAYS.
 */
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { forgetKept, isSignedOut, KEEP_DAYS, markConfirmed, markSignedOut, mayKeep } from "./keptData";

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse("2026-12-01T00:00:00.000Z");

beforeEach(() => window.localStorage.clear());

describe("what this browser may keep of a server", () => {
  it("keeps while a connection the server accepted is at most KEEP_DAYS old", () => {
    markConfirmed("env", T0);
    expect(mayKeep("env", T0 + KEEP_DAYS * DAY)).toBe(true);
    expect(mayKeep("env", T0 + KEEP_DAYS * DAY + 1)).toBe(false);
  });

  it("a later accepted connection starts the time again", () => {
    markConfirmed("env", T0);
    markConfirmed("env", T0 + 6 * DAY);
    expect(mayKeep("env", T0 + 12 * DAY)).toBe(true);
    expect(mayKeep("env", T0 + 14 * DAY)).toBe(false);
  });

  it("a copy with no record gets its clock on the first ask, so it never stays longer either", () => {
    expect(mayKeep("env", T0)).toBe(true);
    expect(mayKeep("env", T0 + KEEP_DAYS * DAY + 1)).toBe(false);
  });

  it("keeps nothing once the server refused this browser, until it accepts it again", () => {
    markConfirmed("env", T0);
    markSignedOut("env", T0 + 1);
    expect(isSignedOut("env")).toBe(true);
    expect(mayKeep("env", T0 + 2)).toBe(false);
    // Asking again never brings it back: only the server does.
    expect(mayKeep("env", T0 + 3)).toBe(false);
    markConfirmed("env", T0 + 4);
    expect(isSignedOut("env")).toBe(false);
    expect(mayKeep("env", T0 + 5)).toBe(true);
  });

  it("is per server", () => {
    markConfirmed("a", T0);
    markConfirmed("b", T0);
    markSignedOut("a", T0 + 1);
    expect(mayKeep("a", T0 + 2)).toBe(false);
    expect(mayKeep("b", T0 + 2)).toBe(true);
  });

  it("a forgotten server leaves no record", () => {
    markSignedOut("env", T0);
    forgetKept("env");
    expect(isSignedOut("env")).toBe(false);
    expect(window.localStorage.getItem("openbots:kept:v1")).toBeNull();
  });

  it("an unreadable record starts every clock again instead of keeping for ever", () => {
    window.localStorage.setItem("openbots:kept:v1", "{not json");
    expect(mayKeep("env", T0)).toBe(true);
    expect(mayKeep("env", T0 + KEEP_DAYS * DAY + 1)).toBe(false);
  });
});
