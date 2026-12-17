import type { ReadinessCheck } from "@open-bots/bot-kit/readiness";
import { describe, expect, it } from "vite-plus/test";

import { LOCKED_DOWN_SUMMARY } from "@open-bots/bot-kit/bots";

import { itemTail, readinessSummary, readinessVerdict, setupNextLine, setupRowWords } from "./readinessText";

const check = (id: string, title: string, status: ReadinessCheck["status"]): ReadinessCheck => ({
  id,
  group: "bots",
  title,
  status,
  summary: "",
  hint: null,
  commands: [],
  action: null,
  blocking: true,
});

describe("readinessVerdict", () => {
  it("names what blocks first, then what is unverified, else says Bots can run", () => {
    expect(readinessVerdict({ blocked: [check("sandbox", "Bash sandbox", "error")], unverified: [check("bots-login", "Bots login", "unknown")], attention: 2 })).toBe(
      "Bots can't run yet: Bash sandbox needs attention.",
    );
    expect(readinessVerdict({ blocked: [check("a", "A", "error"), check("b", "B", "todo")], unverified: [], attention: 2 })).toBe("Bots can't run yet: A, B need attention.");
    expect(readinessVerdict({ blocked: [], unverified: [check("bots-login", "Bots login", "unknown")], attention: 1 })).toBe("Not confirmed yet: Bots login is unverified.");
    expect(readinessVerdict({ blocked: [], unverified: [], attention: 1 })).toBe("Bots can run on this server; a few things are worth a look.");
    expect(readinessVerdict({ blocked: [], unverified: [], attention: 0 })).toBe("Bots can run on this server.");
  });
});

describe("readinessSummary", () => {
  const many = (n: number, status: ReadinessCheck["status"], more: Partial<ReadinessCheck> = {}) => Array.from({ length: n }, (_, index) => ({ ...check(`${status}${index}`, `${status} ${index}`, status), ...more }));
  const summary = (checks: ReadonlyArray<ReadinessCheck>) => readinessSummary({ checks, blocked: checks.filter((item) => item.blocking && (item.status === "error" || item.status === "todo")) });

  it("counts what is ready; only what blocks Bots needs you, as the setup wizard counts it (QA MVP: 5 against 1 blocker)", () => {
    expect(summary([...many(4, "ok"), ...many(1, "error"), ...many(4, "warning", { blocking: false })])).toBe("4 of 9 ready · 1 needs you");
    expect(summary([...many(4, "ok"), ...many(3, "todo"), ...many(1, "off")])).toBe("4 of 7 ready · 3 need you");
    expect(summary([...many(6, "ok"), ...many(2, "warning", { blocking: false })])).toBe("6 of 8 ready · 2 to look at");
    expect(summary(many(8, "ok"))).toBe("All 8 ready");
  });

  it("leaves optional checks out while they're only not set up or fine, and counts them when they report a problem", () => {
    const push = (status: ReadinessCheck["status"]) => ({ ...check("push", "Push to your phone", status), group: "next" as const, blocking: false });
    const firstBot = (status: ReadinessCheck["status"]) => ({ ...check("first-bot", "Create your first Bot", status), group: "next" as const, blocking: false });
    expect(summary([...many(8, "ok"), push("todo")])).toBe("All 8 ready");
    expect(summary([...many(8, "ok"), push("off"), firstBot("todo")])).toBe("All 8 ready");
    expect(summary([...many(8, "ok"), push("ok"), firstBot("ok")])).toBe("All 8 ready");
    expect(summary([...many(8, "ok"), push("warning")])).toBe("8 of 9 ready · 1 to look at");
    expect(summary([...many(8, "ok"), firstBot("warning"), push("error")])).toBe("8 of 10 ready · 2 to look at");
  });

  it("counts what Diagnostics lists, and says where a provider's check that wants you is (Models and usage)", () => {
    const login = (status: ReadinessCheck["status"]) => check("bots-login", "Bots login", status);
    const codex = (status: ReadinessCheck["status"]) => ({ ...check("provider:codex", "Codex", status), group: "providers" as const, blocking: false });
    expect(summary([...many(5, "ok"), login("ok"), codex("ok")])).toBe("All 5 ready");
    expect(summary([...many(5, "ok"), login("unknown")])).toBe("All 5 ready here · 1 to look at in Models and usage");
    expect(summary([...many(5, "ok"), login("todo"), codex("warning")])).toBe("All 5 ready here · 1 needs you in Models and usage");
    expect(summary([...many(4, "ok"), ...many(1, "warning", { blocking: false }), login("todo")])).toBe("4 of 5 ready · 1 to look at · 1 needs you in Models and usage");
  });
});

describe("itemTail", () => {
  it("keeps the time and the last path segment of a session path", () => {
    expect(itemTail("2026-10-14 09:46 UTC · -local-home-u-opne-bots-dev-projects-verify-20261014T083341/eaa9a5e4.jsonl")).toBe("2026-10-14 09:46 UTC · …/eaa9a5e4.jsonl");
    expect(itemTail("p1/s1.jsonl")).toBe("…/s1.jsonl");
  });

  it("leaves names and 'x in /file' items alone", () => {
    expect(itemTail("home-mcp in /home/u/.mcp.json")).toBe("home-mcp in /home/u/.mcp.json");
    expect(itemTail("agent-mcp")).toBe("agent-mcp");
  });
});

describe("setupNextLine (QA v0.4 B8)", () => {
  const report = (checks: ReadonlyArray<ReadinessCheck>) => ({
    checks,
    blocked: checks.filter((item) => item.blocking && (item.status === "error" || item.status === "todo")),
    unverified: checks.filter((item) => item.blocking && (item.status === "pending" || item.status === "unknown")),
  });

  it("names the one thing the setup screen shows: reaching the computer, then a failed safety check, then Claude", () => {
    expect(setupNextLine(report([check("server", "Server", "ok"), check("bots-instance", "Bots provider instance", "todo"), check("bots-login", "Bots login", "unknown")]))).toBe("Next: Connect Claude");
    expect(setupNextLine(report([check("bots-instance", "Bots provider instance", "ok"), check("bots-login", "Bots login", "todo")]))).toBe("Next: Connect Claude");
    expect(setupNextLine(report([check("bots-instance", "Bots provider instance", "todo"), check("sandbox", "Sandbox", "error")]))).toBe("Next: Sandbox for Bots' commands");
    expect(setupNextLine(report([check("bots-instance", "Bots provider instance", "ok"), check("sandbox", "Sandbox", "error")]))).toBe("Next: Sandbox for Bots' commands");
  });

  it("says Checking… while the step is only waiting on an answer", () => {
    expect(setupNextLine(report([check("bots-instance", "Bots provider instance", "ok"), check("bots-login", "Bots login", "pending")]))).toBe("Checking…");
  });
});

describe("setupRowWords", () => {
  const report = (checks: ReadonlyArray<ReadinessCheck>) => ({
    checks,
    blocked: checks.filter((item) => item.blocking && (item.status === "error" || item.status === "todo")),
    unverified: checks.filter((item) => item.blocking && (item.status === "pending" || item.status === "unknown")),
  });

  it("names the lock-down, not a sandbox to set up, while every Bot is locked down; else Finish setting up and the next step", () => {
    const locked = { ...check("sandbox", "Sandbox", "error"), summary: LOCKED_DOWN_SUMMARY };
    expect(setupRowWords(report([check("bots-instance", "Bots provider instance", "ok"), check("bots-login", "Bots login", "ok"), locked]))).toEqual({ lead: "Too many Bots to keep apart", next: "Delete one you don't use" });
    // A sandbox that is missing its tools is still something to set up.
    expect(setupRowWords(report([check("bots-instance", "Bots provider instance", "ok"), check("sandbox", "Sandbox", "error")]))).toEqual({ lead: "Finish setting up", next: "Next: Sandbox for Bots' commands" });
    expect(setupRowWords(report([check("bots-instance", "Bots provider instance", "ok"), check("bots-login", "Bots login", "todo")]))).toEqual({ lead: "Finish setting up", next: "Next: Connect Claude" });
  });
});
