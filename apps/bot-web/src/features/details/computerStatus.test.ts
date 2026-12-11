import type { ComputerInfo } from "@open-bots/bot-kit/control";
import type { ThreadChatView } from "@open-bots/t3-adapter";
import { describe, expect, it } from "vite-plus/test";

import { computerStatus, computerTabState } from "./computerStatus";

const NOW = Date.parse("2026-10-14T16:00:00.000Z");
const options = { nowMs: NOW, timeZone: "America/Los_Angeles" };
const info = (overrides: Partial<ComputerInfo> = {}): ComputerInfo => ({
  enabled: true,
  offSince: null,
  running: false,
  url: null,
  site: null,
  title: null,
  controller: "unclaimed",
  signedIn: [],
  pending: [],
  lastStepAt: null,
  steps: [],
  downloads: [],
  tabs: [],
  unready: null,
  ...overrides,
});
const ready = (overrides: Partial<ComputerInfo> = {}) => ({ status: "ready" as const, info: info(overrides) });
const chat = (overrides: { working?: boolean; approvals?: number } = {}) =>
  ({
    pending: { approvals: Array.from({ length: overrides.approvals ?? 0 }, () => ({})), questions: [] },
    activity: { working: overrides.working ?? false },
  }) as unknown as Pick<ThreadChatView, "pending" | "activity">;

describe("the Computer row's status", () => {
  it("no row without a launcher computer", () => {
    expect(computerStatus({ status: "unavailable" }, null, options)).toMatchObject({ available: false });
    expect(computerStatus({ status: "no-launcher" }, null, options)).toMatchObject({ available: false });
  });

  it("Off until the owner turns it on; never a guess while the launcher doesn't answer", () => {
    expect(computerStatus(ready({ enabled: false }), chat(), options)).toEqual({ text: "Off", live: false, available: true, on: false, waiting: false });
    expect(computerStatus({ status: "loading" }, null, options).text).toBe("Checking…");
    expect(computerStatus({ status: "error", error: "x", info: null }, null, options).text).toBe("Can't check right now");
  });

  it("says what the open browser is doing", () => {
    const open = { running: true, url: "https://portal.northwind.co/login", site: "portal.northwind.co" };
    expect(computerStatus(ready(open), chat({ approvals: 1 }), options)).toMatchObject({ text: "Paused on portal.northwind.co · needs you", live: true, waiting: true });
    expect(computerStatus(ready({ ...open, pending: [{ summary: "s", site: null, method: null, url: null, issuedAt: null }] }), chat(), options).text).toBe("Paused on portal.northwind.co · needs you");
    expect(computerStatus(ready(open), chat({ working: true }), options).text).toBe("Using portal.northwind.co");
    expect(computerStatus(ready({ running: true }), chat(), options).text).toBe("Open · a blank page");
    expect(computerStatus(ready({ ...open, controller: "you" }), chat(), options).text).toBe("You're using portal.northwind.co");
  });

  it("says it waits on you as a flag, not only in words (the panel's Needs you chip, review G2)", () => {
    const open = { enabled: true, running: true, site: "portal.northwind.co", url: "https://portal.northwind.co/" };
    expect(computerStatus(ready(open), chat({ approvals: 1 }), options).waiting).toBe(true);
    expect(computerStatus(ready(open), chat(), options).waiting).toBe(false);
    expect(computerStatus(ready({ enabled: false }), chat({ approvals: 1 }), options).waiting).toBe(false);
  });

  it("idle since its last step, or just On", () => {
    expect(computerStatus(ready({ lastStepAt: Date.parse("2026-10-14T14:42:00.000Z") }), chat(), options).text).toBe("Idle since 7:42 AM");
    expect(computerStatus(ready(), chat(), options).text).toBe("On");
    expect(computerStatus(ready({ lastStepAt: Number.NaN }), chat(), options).text).toBe("On");
  });
});

describe("computerTabState", () => {
  const options = { botName: "Scout", phone: false, pairCommand: "openbots pair" };
  it("names why there is no browser, with a next step", () => {
    expect(computerTabState({ status: "loading" }, options)).toEqual({ kind: "loading" });
    const noLauncher = computerTabState({ status: "no-launcher" }, options);
    expect(noLauncher.kind === "unavailable" && noLauncher.text).toContain("`openbots pair`");
    expect(computerTabState({ status: "unavailable" }, options)).toMatchObject({ kind: "unavailable", retry: false });
    expect(computerTabState({ status: "error", error: "x", info: null }, options)).toMatchObject({ kind: "unavailable", retry: true });
  });
  it("off: the computer may turn it on, a phone may not", () => {
    expect(computerTabState(ready({ enabled: false }), options)).toMatchObject({ kind: "off", canTurnOn: true });
    expect(computerTabState(ready({ enabled: false }), { ...options, phone: true })).toMatchObject({ kind: "off", canTurnOn: false, text: "Computer use is off for Scout. Turn it on from your computer." });
  });
  it("on: unready, idle or live", () => {
    expect(computerTabState(ready({ unready: { code: "no_driver", message: "The browser's driver is missing." } }), options)).toEqual({ kind: "unready", text: "The browser's driver is missing." });
    expect(computerTabState(ready(), options)).toEqual({ kind: "idle" });
    expect(computerTabState(ready({ running: true }), options)).toEqual({ kind: "live" });
    // Taken over before it runs: live (it is starting), even if a part was missing a moment ago.
    expect(computerTabState(ready({ controller: "you", unready: { code: "no_driver", message: "x" } }), options)).toEqual({ kind: "live" });
  });
  it("no browser: Install the browser where this launcher installs it; a phone is told to install it from the computer", () => {
    const install = { phase: "idle", receivedBytes: 0, totalBytes: 132_091_593, failure: null } as const;
    const unready = { code: "no_browser", message: "The browser isn't installed on this computer yet. Run `openbots tools install`, then try again.", install };
    expect(computerTabState(ready({ unready }), options)).toEqual({ kind: "install", install });
    expect(computerTabState(ready({ unready }), { ...options, phone: true })).toEqual({ kind: "unready", text: "The browser isn't installed on Scout's computer yet. Install it from that computer." });
    // An older launcher installs nothing: its sentence, as before.
    expect(computerTabState(ready({ unready: { ...unready, install: null } }), options)).toEqual({ kind: "unready", text: unready.message });
    expect(computerTabState(ready({ running: true, unready }), options)).toEqual({ kind: "live" });
  });
});
