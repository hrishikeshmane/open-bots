import type { ComputerInfo } from "@open-bots/bot-kit/control";
import type { ThreadChatView } from "@open-bots/t3-adapter";
import { describe, expect, it } from "vite-plus/test";

import { computerStatus } from "./computerStatus";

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
