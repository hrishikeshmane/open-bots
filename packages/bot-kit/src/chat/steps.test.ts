import { describe, expect, it } from "vite-plus/test";

import type { ThreadChatView } from "@open-bots/t3-adapter/types";

import { derivePendingLabel, isPlaceholderLabel, stepFor, WORKING } from "./steps.ts";

describe("the pending row's placeholder labels", () => {
  const chat = (runStatus: string) =>
    ({ items: [], pending: { approvals: [], questions: [] }, activity: { working: true, workStartedAt: null, runStatus, activeRunId: "run-1", interruptibleRunId: null, lastError: null } }) as unknown as ThreadChatView;

  // The row lets a placeholder go at once (bot-ui FeedRows `useDwellLabel`): held, "Starting 2s"
  // stayed under the reply's first words.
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

describe("a call's words follow what happened to it: never \"Ran\" for one that never started", () => {
  const command = (extra: Record<string, unknown> = {}) =>
    ({ id: "i-cmd", kind: "command", type: "command_execution", status: "failed", title: null, command: "touch notes.md", program: "touch", exitCode: null, failed: true, outputOmitted: true, workspacePreparation: false, ...extra }) as never;
  const tool = (extra: Record<string, unknown> = {}) =>
    ({ id: "i-tool", kind: "tool", type: "dynamic_tool", status: "failed", title: "Tool", toolName: "Read", t3Tool: null, t3ToolLabel: null, toolSource: null, input: { kind: "object", value: { file_path: "/w/notes.md" } }, outputFailed: true, outputOmitted: true, outputIds: {}, htmlRender: null, ...extra }) as never;
  const line = (step: ReturnType<typeof stepFor>) => [step!.label, step!.mono].filter(Boolean).join(" ");

  it("a command Claude Code refused before it started (a lock-down, a deny rule, the guard) couldn't run", () => {
    const step = stepFor(command({ neverRan: true }));
    expect(line(step)).toBe("Couldn't run touch");
    expect(step!.status).toBe("fail");
    expect(step!.refused).toBe(true);
    expect(stepFor(command({ neverRan: true, command: "Ran command", program: null }))!.label).toBe("Couldn't run a command");
  });
  it("a command that ran and failed, or whose result isn't known, still reads as one that ran", () => {
    expect(line(stepFor(command({ exitCode: 3 })))).toBe("Ran touch");
    expect(line(stepFor(command()))).toBe("Ran touch");
    expect(stepFor(command())!.refused).toBeUndefined();
  });
  it("a refusal never outranks the person's no, a Stop, or a call still running", () => {
    expect(stepFor(command({ neverRan: true }), { declined: "declined" })!.label).toBe("Declined");
    expect(stepFor(command({ neverRan: true }), { declined: "declined" })!.refused).toBeUndefined();
    expect(stepFor(command({ neverRan: true, status: "interrupted" }))!.label).toBe("Stopped");
    expect(stepFor(command({ neverRan: true, status: "running" }))!.label).toBe("Running");
  });
  it("a read, search or listing a Stop cut short says so: never \"Read\" for one that didn't finish", () => {
    // Measured: a Read of a pipe stopped while it waited is `interrupted` with the kind "user-rejected" (Claude's "stopped during run").
    const stopped = { status: "interrupted", toolNonExecutionKind: "user-rejected", outputFailed: false };
    expect(line(stepFor(tool(stopped)))).toBe("Stopped: read notes.md");
    expect(line(stepFor(tool({ ...stopped, status: "cancelled" })))).toBe("Stopped: read notes.md");
    expect(line(stepFor(tool({ ...stopped, neverRan: true })))).toBe("Stopped: read notes.md");
    expect(line(stepFor(tool({ ...stopped, toolName: "Grep", input: { kind: "object", value: { pattern: "TODO" } } })))).toBe("Stopped: search for TODO");
    expect(line(stepFor(tool({ ...stopped, toolName: "LS", input: { kind: "object", value: { path: "/w/notes" } } })))).toBe("Stopped: list notes");
    // A connected app's call: the same Stop (T3 settles every tool so), never "Sent message" as if it finished.
    const post = { toolName: "mcp__connectors__slack_chat_post_message", input: { kind: "object", value: { channel: "C07TEAM01", text: "Hi" } } };
    expect(stepFor(tool({ ...stopped, ...post }))!.label).toBe("Stopped: post message");
    expect(stepFor(tool({ ...stopped, ...post, status: "cancelled" }))!.label).toBe("Stopped: post message");
    expect(stepFor(tool({ ...post, status: "completed", outputFailed: false }))!.label).toMatch(/^Posted/);
    expect(line(stepFor(tool({ status: "completed", outputFailed: false })))).toBe("Read notes.md");
    expect(line(stepFor(tool({ status: "running", outputFailed: false })))).toBe("Reading notes.md");
  });
  it("tools say they couldn't, in their own verb", () => {
    expect(line(stepFor(tool({ neverRan: true })))).toBe("Couldn't read notes.md");
    expect(line(stepFor(tool()))).toBe("Read notes.md");
    expect(stepFor(tool({ neverRan: true, toolName: "Grep", input: { kind: "object", value: { pattern: "TODO" } } }))!.label).toBe("Couldn't search for");
    expect(stepFor(tool({ neverRan: true, toolName: "mcp__notes__thing", title: "Notes lookup", input: { kind: "object", value: {} } }))!.label).toBe("Couldn't use Notes lookup");
    expect(stepFor(tool({ neverRan: true, toolName: "mcp__t3-code__schedule_task", t3Tool: "schedule_task", t3ToolLabel: "Schedule task", input: { kind: "object", value: { title: "Inbox check" } } }))!.label).toBe("Couldn't save routine “Inbox check”");
    expect(stepFor(tool({ neverRan: true, toolName: "mcp__t3-code__html_render", t3Tool: "html_render", t3ToolLabel: "Render HTML", input: { kind: "object", value: {} } }))!.label).toBe("Couldn't use Render HTML");
  });
});
