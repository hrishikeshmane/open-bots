import type { ReadinessCheck } from "@open-bots/bot-kit/readiness";
import { describe, expect, it } from "vite-plus/test";

import { itemTail, readinessSummary, readinessVerdict } from "./readinessText";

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
  it("counts what is ready and what needs you", () => {
    expect(readinessSummary({ done: 4, total: 8, attention: 3 })).toBe("4 of 8 ready · 3 need you");
    expect(readinessSummary({ done: 7, total: 8, attention: 1 })).toBe("7 of 8 ready · 1 needs you");
    expect(readinessSummary({ done: 8, total: 8, attention: 0 })).toBe("8 of 8 ready");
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
