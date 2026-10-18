import type { ComputerTabView, ComputerView, ThreadChatView } from "@open-bots/t3-adapter";
import { describe, expect, it } from "vite-plus/test";

import { computerStatus } from "./computerStatus";

const NOW = Date.parse("2026-10-14T16:00:00.000Z");
const options = { nowMs: NOW, timeZone: "America/Los_Angeles" };
const tab = (overrides: Partial<ComputerTabView> = {}): ComputerTabView => ({
  tabId: "tab-1",
  url: "https://portal.northwind.co/login",
  title: "Northwind",
  state: "loaded",
  failure: null,
  runtime: "server",
  agentOwned: true,
  revealed: false,
  updatedAt: "2026-10-14T14:41:00.000Z",
  ...overrides,
});
const ready = (tabs: ReadonlyArray<ComputerTabView>): ComputerView => ({ status: "ready", error: null, tabs });
const chat = (overrides: { working?: boolean; approvals?: number; items?: ReadonlyArray<unknown> } = {}) =>
  ({
    pending: { approvals: Array.from({ length: overrides.approvals ?? 0 }, () => ({})), questions: [] },
    activity: { working: overrides.working ?? false },
    items: overrides.items ?? [],
  }) as unknown as Pick<ThreadChatView, "pending" | "activity" | "items">;

describe("the Computer row's status", () => {
  it("is honest when the server has no server browser", () => {
    expect(computerStatus({ status: "unsupported", error: null, tabs: [] }, null, options)).toEqual({ text: "Not available on this server", live: false, available: false, reason: "unsupported" });
  });

  it("says not available yet while Bots get no browser (the launcher's agentBrowser), even with a tab open", () => {
    const off = { ...options, botBrowser: false };
    expect(computerStatus(ready([]), chat(), off)).toEqual({ text: "Not available yet", live: false, available: false, reason: "not-yet" });
    expect(computerStatus(ready([tab()]), chat({ working: true }), off)).toMatchObject({ text: "Not available yet", available: false });
    expect(computerStatus({ status: "loading", error: null, tabs: [] }, null, off).text).toBe("Not available yet");
    // An older launcher says nothing: as before.
    expect(computerStatus(ready([]), chat(), { ...options, botBrowser: true }).available).toBe(true);
  });

  it("never guesses while the launcher doesn't answer and never said (QA pass 2, shot 39: not \"Idle ›\")", () => {
    expect(computerStatus(ready([]), chat(), { ...options, botBrowser: null })).toEqual({ text: "Can't check right now", live: false, available: false, reason: "unknown" });
    expect(computerStatus(ready([]), chat(), { ...options, botBrowser: null, checking: true }).text).toBe("Checking…");
  });

  it("says what the open tab is doing", () => {
    expect(computerStatus(ready([tab()]), chat({ approvals: 1 }), options)).toMatchObject({ text: "Paused on portal.northwind.co/login · needs you", live: true });
    expect(computerStatus(ready([tab()]), chat({ working: true }), options).text).toBe("Using portal.northwind.co/login");
    expect(computerStatus(ready([tab({ url: null, title: null })]), chat(), options).text).toBe("Open · a blank tab");
    expect(computerStatus(ready([tab({ runtime: "desktop" })]), chat(), options)).toMatchObject({ text: "In another window · portal.northwind.co/login", live: false });
  });

  it("is idle since the Bot last used its browser", () => {
    const used = { kind: "tool", t3Tool: "preview_close", status: "completed", startedAt: "2026-10-14T14:42:00.000Z", completedAt: "2026-10-14T14:42:00.000Z", updatedAt: "2026-10-14T14:42:00.000Z" };
    expect(computerStatus(ready([]), chat({ items: [used] }), options).text).toBe("Idle since 7:42 AM");
    expect(computerStatus(ready([]), chat(), options).text).toBe("Idle");
  });
});
