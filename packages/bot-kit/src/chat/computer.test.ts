import type { ChatItem } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { computerSteps, lastComputerActivity, siteOf } from "./computer.ts";

const tool = (id: string, t3Tool: string | null, value: Record<string, unknown>, status = "completed", minute = 41): ChatItem =>
  ({
    id,
    kind: "tool",
    type: "dynamic_tool",
    status,
    title: null,
    runId: "r1",
    providerTurnId: null,
    nativeId: null,
    parentItemId: null,
    position: minute,
    visibility: "local",
    startedAt: `2026-10-14T14:${minute}:00.000Z`,
    completedAt: `2026-10-14T14:${minute}:05.000Z`,
    updatedAt: `2026-10-14T14:${minute}:05.000Z`,
    toolName: t3Tool ? `mcp__t3-code__${t3Tool}` : "Read",
    t3Tool,
    t3ToolLabel: null,
    toolSource: null,
    input: { kind: "object", value },
    outputFailed: false,
    outputOmitted: false,
    outputIds: {},
    htmlRender: null,
  }) as unknown as ChatItem;

describe("the computer's action log", () => {
  it("names sites without query strings or long paths", () => {
    expect(siteOf("https://www.portal.northwind.co/?next=/a")).toBe("portal.northwind.co");
    expect(siteOf("https://portal.northwind.co/login")).toBe("portal.northwind.co/login");
    expect(siteOf("https://a.test/a/very/long/path/that/goes/on")).toBe("a.test");
    expect(siteOf(42)).toBeNull();
  });

  it("turns T3 preview calls into sentences and never repeats typed text", () => {
    const items = [
      tool("1", "preview_open", { url: "https://portal.northwind.co/" }, "completed", 41),
      tool("2", "preview_type", { text: "hunter2", locator: { label: "Work email" } }, "completed", 41),
      tool("3", "preview_status", {}, "completed", 42),
      tool("4", null, {}, "completed", 42),
      tool("5", "preview_click", { locator: { role: "button", name: "Continue" } }, "failed", 42),
      tool("6", "t3_preview_close", {}, "running", 43),
    ];
    const steps = computerSteps(items, { locale: "en-US", timeZone: "America/Los_Angeles" });
    expect(steps.map((step) => [step.time, step.text, step.failed, step.running])).toEqual([
      ["7:41 AM", "Opened portal.northwind.co", false, false],
      ["7:41 AM", "Typed into “Work email”", false, false],
      ["7:42 AM", "Clicked “Continue”", true, false],
      ["7:43 AM", "Closed the browser", false, true],
    ]);
    expect(JSON.stringify(steps)).not.toContain("hunter2");
    expect(lastComputerActivity(items)).toBe("2026-10-14T14:43:05.000Z");
    expect(lastComputerActivity([])).toBeNull();
  });
});
