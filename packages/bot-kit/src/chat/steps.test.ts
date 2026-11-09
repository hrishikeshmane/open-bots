import { describe, expect, it } from "vite-plus/test";

import { stepFor } from "./steps.ts";

describe("a Bot's own routine save (schedule_task, B-DESIGN §3 B1)", () => {
  const call = (value: Record<string, unknown>, status = "completed") =>
    ({
      id: "i-schedule",
      kind: "tool",
      type: "mcp_tool_call",
      status,
      title: "Schedule task",
      toolName: "mcp__t3-code__schedule_task",
      t3Tool: "schedule_task",
      t3ToolLabel: "Scheduled a task",
      toolSource: null,
      input: { kind: "object", value },
      outputFailed: false,
      outputOmitted: false,
      outputIds: {},
      htmlRender: null,
    }) as never;
  const label = (item: never, options = {}) => stepFor(item, options)!.label;

  it("names the routine it saved, by its title or its prompt's first line", () => {
    expect(label(call({ title: "Inbox check", prompt: "Check my inbox.", schedule: { type: "interval", everyMs: 3_600_000 } }))).toBe("Saved routine “Inbox check”");
    expect(label(call({ prompt: "Check my inbox.\nThen tell me.", schedule: { type: "once", runAt: "2026-11-09T09:00:00Z" } }))).toBe("Saved routine “Check my inbox.”");
    expect(label(call({ title: "Inbox check", prompt: "x", schedule: { type: "interval", everyMs: 3_600_000 } }, "running"))).toBe("Saving routine “Inbox check”");
  });

  it("says a pause, a resume and a change apart", () => {
    expect(label(call({ scheduledTaskId: "task-1", enabled: false }))).toBe("Paused a routine");
    expect(label(call({ scheduledTaskId: "task-1", enabled: true, clientRequestId: "k" }))).toBe("Resumed a routine");
    expect(label(call({ scheduledTaskId: "task-1", title: "Inbox check", enabled: false }))).toBe("Changed routine “Inbox check”");
  });

  it("says a declined save plainly, never as done", () => {
    const step = stepFor(call({ title: "Inbox check", prompt: "x", schedule: { type: "interval", everyMs: 3_600_000 } }), { declined: "declined" })!;
    expect(step.label).toBe("Declined: save routine “Inbox check”");
    expect(step.status).toBe("neutral");
  });

  it("leaves T3's own label on its other tools", () => {
    const other = { ...(call({}) as object), t3Tool: "list_scheduled_tasks", t3ToolLabel: "Listed scheduled tasks" } as never;
    expect(label(other)).toBe("Listed scheduled tasks");
  });
});
