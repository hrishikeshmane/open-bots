import { describe, expect, it } from "vite-plus/test";

import type { ThreadChatView } from "@open-bots/t3-adapter/types";

import { derivePendingLabel, isPlaceholderLabel, stepFor, WORKING } from "./steps.ts";

describe("the pending row's placeholder labels", () => {
  const chat = (runStatus: string) =>
    ({ items: [], pending: { approvals: [], questions: [] }, activity: { working: true, workStartedAt: null, runStatus, activeRunId: "run-1", interruptibleRunId: null, lastError: null } }) as unknown as ThreadChatView;

  // The row lets a placeholder go at once (bot-ui FeedRows `useDwellLabel`): held, "Starting 2s"
  // stayed under the reply's first words (design-2, taste-3).
  it("names each start-up phase and Working, and no step", () => {
    for (const status of ["queued", "preparing", "starting", "running"]) expect(isPlaceholderLabel(derivePendingLabel(chat(status))!), status).toBe(true);
    expect(isPlaceholderLabel(WORKING)).toBe(true);
    for (const label of ["Writing", "Comparing offsite venues", "Retrying (2/5)", "Sign-in needed", "Tidying up"]) expect(isPlaceholderLabel(label), label).toBe(false);
  });
});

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
    // The work summary reads it, so it never counts the save as done.
    expect(step.declined).toBe("declined");
    expect(stepFor(call({ title: "Inbox check", prompt: "x", schedule: { type: "interval", everyMs: 3_600_000 } }))!.declined).toBeUndefined();
  });

  it("leaves T3's own label on its other tools", () => {
    const other = { ...(call({}) as object), t3Tool: "list_scheduled_tasks", t3ToolLabel: "Listed scheduled tasks" } as never;
    expect(label(other)).toBe("Listed scheduled tasks");
  });
});

describe("a retry's line in plain words (polish-2)", () => {
  const error = (status: string, retry: { attempt: number; maxAttempts: number | null } | null, title: string | null = null) =>
    ({ id: "i-retry", kind: "error", type: "error", status, title, failureClass: "provider_error", message: "529 overloaded", code: null, retryable: true, resetAt: null, retry }) as never;

  it("shows nothing once the retry got through: the reply came and the pending row said it while it mattered", () => {
    expect(stepFor(error("completed", { attempt: 1, maxAttempts: 3 }), { service: "Claude" })).toBeNull();
    expect(stepFor(error("completed", { attempt: 4, maxAttempts: null }))).toBeNull();
  });

  it("says a stopped retry named for the service, how far it got and what to do next", () => {
    const step = stepFor(error("interrupted", { attempt: 2, maxAttempts: 3 }), { service: "Claude" })!;
    expect(step.label).toBe("Stopped trying to reach Claude");
    expect(step.detail).toBe("Claude didn't answer after 2 retries. Send your message again to try once more.\n\n529 overloaded");
    expect(step.status).toBe("neutral");
    expect(stepFor(error("cancelled", { attempt: 1, maxAttempts: 3 }), { service: "Codex" })!.detail).toMatch(/^Codex didn't answer after 1 retry\. /);
    // No service known (or only the generic one): never the word "provider".
    expect(stepFor(error("interrupted", { attempt: 1, maxAttempts: 3 }))!.label).toBe("Stopped trying to reach the model");
    expect(stepFor(error("interrupted", { attempt: 1, maxAttempts: 3 }), { service: "your provider" })!.label).toBe("Stopped trying to reach the model");
  });

  it("names who a notice came from, never \"Provider notice\"", () => {
    expect(stepFor(error("completed", null), { service: "Amazon Bedrock" })!.label).toBe("A note from Amazon Bedrock");
    expect(stepFor(error("completed", null))!.label).toBe("A note from the model");
    expect(stepFor(error("completed", null, "Context window almost full"), { service: "Claude" })!.label).toBe("Context window almost full");
  });

  it("never says Provider, or a count like 1/3, in any of them", () => {
    const labels = [stepFor(error("interrupted", { attempt: 1, maxAttempts: 3 }), { service: "Claude" }), stepFor(error("completed", null))].map((step) => `${step?.label} ${step?.detail}`);
    for (const text of labels) {
      expect(text).not.toMatch(/provider/i);
      expect(text).not.toMatch(/\d\/\d/);
    }
  });
});

describe("a web step: a page the Bot opened is never a search for its URL", () => {
  const web = (patterns: string[], title: string | null, status = "completed") =>
    ({ id: `i-web-${patterns.length}-${title ?? ""}`, kind: "web_search", type: "web_search", status, title, patterns, results: [] }) as never;

  it("says the page it opened, without its scheme", () => {
    // `/script tools`: an ACP `fetch` (title "Fetch <url>") right after a real search.
    expect(stepFor(web(["https://example.com/lisbon-venues"], "Fetch https://example.com/lisbon-venues"))!.label).toBe("Opened example.com/lisbon-venues");
    expect(stepFor(web([], "Fetch https://example.com/lisbon-venues"))!.label).toBe("Opened example.com/lisbon-venues");
    expect(stepFor(web(["https://example.com/"], null, "running"))!.label).toBe("Opening example.com");
    expect(stepFor(web([], "WebFetch"))!.label).toBe("Opened a web page");
    expect(stepFor(web(["https://example.com/lisbon-venues"], null))!.detail).toBe("https://example.com/lisbon-venues");
  });

  it("keeps a search a search", () => {
    expect(stepFor(web(["Lisbon offsite venues November"], "Web search"))!.label).toBe("Searched the web for “Lisbon offsite venues November”");
    expect(stepFor(web(["is https://example.com down"], null))!.label).toBe("Searched the web for “is https://example.com down”");
  });
});
