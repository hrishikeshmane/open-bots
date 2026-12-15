import { pendingApprovalTarget } from "@open-bots/t3-adapter/policy";
import type { ThreadPendingPreview } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { statusLine } from "../roster/status.ts";

import {
  allowedBots,
  classifyRun,
  composePush,
  dayCounts,
  decodePushLog,
  detectPushCandidates,
  EMPTY_PUSH_LOG,
  failureCategory,
  generateTopic,
  pausedCandidate,
  handoffWaitingCandidate,
  handoffWaitingDetail,
  composeWebPush,
  ruleSentCandidate,
  markHandled,
  MAX_PUSHES_PER_HOUR,
  needsYouDetail,
  plainLabel,
  pushRefusalText,
  prunePushLog,
  quietUntil,
  recordPush,
  resetsText,
  serverOrigin,
  stillRelevant,
  topicWarning,
  wasHandled,
  withBotPush,
  withMutedBots,
  legacyBrowserMutes,
  type PushCandidate,
  type PushItem,
  type PushThread,
} from "./index.ts";

const NOW = Date.parse("2026-10-14T21:00:00.000Z");
// @effect-diagnostics-next-line globalDate:off
const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();

const idle: PushThread = {
  id: "t1",
  status: "idle",
  pendingRuntimeRequest: null,
  lastError: null,
  latestRunCompletedAt: null,
  lastVisitedAt: null,
  activityRunStatus: null,
  latestRunId: null,
};
const running: PushThread = { ...idle, status: "running", latestRunId: "run-1", activityRunStatus: "running" };
const waiting: PushThread = { ...running, pendingRuntimeRequest: { id: "req-1", kind: "command", createdAt: iso(-1000) } };
const failed: PushThread = { ...idle, status: "failed", latestRunId: "run-1", latestRunCompletedAt: iso(-500), lastError: "provider error: secret stuff" };
const done: PushThread = { ...idle, status: "completed", latestRunId: "run-1", latestRunCompletedAt: iso(-500) };

describe("detectPushCandidates", () => {
  it("pushes a new pending request once, keyed by its id", () => {
    const [first] = detectPushCandidates(running, waiting, { now: NOW });
    expect(first).toMatchObject({ kind: "needs-you", key: "request:req-1", requestId: "req-1", requestKind: "command" });
    expect(detectPushCandidates(waiting, { ...waiting, activityRunStatus: "waiting" }, { now: NOW })).toEqual([]);
    const second = { ...waiting, pendingRuntimeRequest: { id: "req-2", kind: "user_input", createdAt: iso(0) } };
    expect(detectPushCandidates(waiting, second, { now: NOW }).map((candidate) => candidate.key)).toEqual(["request:req-2"]);
  });

  it("counts a pending request on first sight whatever its age (it still waits)", () => {
    const old = { ...waiting, pendingRuntimeRequest: { id: "req-old", kind: "command", createdAt: iso(-3 * 86_400_000) } };
    expect(detectPushCandidates(null, old, { now: NOW })).toHaveLength(1);
  });

  it("pushes a failed run once, not on every later update of the same failure", () => {
    expect(detectPushCandidates(running, failed, { now: NOW })).toEqual([{ kind: "run-failed", key: "run:run-1", threadId: "t1", runId: "run-1", at: NOW - 500 }]);
    expect(detectPushCandidates(failed, { ...failed, lastError: "another line" }, { now: NOW })).toEqual([]);
  });

  it("skips a failure the user already looked at", () => {
    expect(detectPushCandidates(running, { ...failed, lastVisitedAt: iso(0) }, { now: NOW })).toEqual([]);
  });

  it("reports a finished, unseen run (what it says is decided at send time, classifyRun)", () => {
    expect(detectPushCandidates(running, done, { now: NOW })).toEqual([{ kind: "run-done", key: "run:run-1", threadId: "t1", runId: "run-1", at: NOW - 500 }]);
    expect(detectPushCandidates(done, done, { now: NOW })).toEqual([]);
  });

  it("ignores old completions on first sight, but not recent ones", () => {
    expect(detectPushCandidates(null, done, { now: NOW })).toHaveLength(1);
    expect(detectPushCandidates(null, { ...done, latestRunCompletedAt: iso(-60 * 60_000) }, { now: NOW })).toEqual([]);
  });

  it("on first sight after push was just turned on, a run that ended before is history (QA pass 2); a waiting card still counts", () => {
    expect(detectPushCandidates(null, done, { now: NOW, since: NOW - 100 })).toEqual([]);
    expect(detectPushCandidates(null, done, { now: NOW, since: NOW - 60_000 })).toHaveLength(1);
    expect(detectPushCandidates(null, waiting, { now: NOW, since: NOW })).toHaveLength(1);
    // Later changes are news as before.
    expect(detectPushCandidates(running, done, { now: NOW, since: NOW })).toHaveLength(1);
  });

  it("says nothing while a run works, after an interrupt, or without a run id", () => {
    expect(detectPushCandidates(idle, running, { now: NOW })).toEqual([]);
    expect(detectPushCandidates(running, { ...idle, status: "interrupted", latestRunId: "run-1", latestRunCompletedAt: iso(0), lastVisitedAt: iso(1) }, { now: NOW })).toEqual([]);
    expect(detectPushCandidates(running, { ...done, latestRunId: null }, { now: NOW })).toEqual([]);
  });

  it("treats a new run after a failure as news again", () => {
    const retry = { ...failed, latestRunId: "run-2", latestRunCompletedAt: iso(10) };
    expect(detectPushCandidates(failed, retry, { now: NOW }).map((candidate) => candidate.key)).toEqual(["run:run-2"]);
  });
});

describe("stillRelevant", () => {
  const [ask] = detectPushCandidates(running, waiting, { now: NOW }) as [PushCandidate];
  const [fail] = detectPushCandidates(running, failed, { now: NOW }) as [PushCandidate];

  it("drops an answered request and a run the user watched finish", () => {
    expect(stillRelevant(ask, waiting)).toBe(true);
    expect(stillRelevant(ask, running)).toBe(false);
    expect(stillRelevant(fail, failed)).toBe(true);
    expect(stillRelevant(fail, { ...failed, lastVisitedAt: iso(0) })).toBe(false);
    expect(stillRelevant(fail, { ...failed, latestRunId: "run-2" })).toBe(false);
    expect(stillRelevant(fail, null)).toBe(false);
  });

  it("keeps a pause true (it has no thread to change)", () => {
    const pause = pausedCandidate({ botId: "ops", key: "p1", type: "paused", at: iso(0), metric: "runs", count: 48 }, NOW)!;
    expect(stillRelevant(pause, null)).toBe(true);
  });
});

describe("ruleSentCandidate (a saved rule's send in a routine)", () => {
  it("is one keyed candidate per request, with a short plain detail, and composes as '<Bot> used a saved rule'", () => {
    const send = ruleSentCandidate({ type: "rule-sent", botId: "ops", requestId: "req-9", at: iso(0), detail: "Sent a message" }, NOW)!;
    expect(send).toEqual({ kind: "rule-sent", key: "rule:req-9", threadId: null, at: NOW, detail: "Sent a message" });
    expect(stillRelevant(send, null)).toBe(true);
    expect(ruleSentCandidate({ type: "rule-sent", botId: "", requestId: "req-9" }, NOW)).toBeNull();
    expect(ruleSentCandidate({ type: "paused", botId: "ops", requestId: "req-9" }, NOW)).toBeNull();
    expect(ruleSentCandidate({ type: "rule-sent", botId: "ops", requestId: "r", detail: "x".repeat(500) }, NOW)!.detail).toHaveLength(120);
    const item = { slug: "ops", name: "Ops", event: send };
    expect(composePush([item], { privacy: "summary", clickOrigin: null })).toMatchObject({ title: "Ops used a saved rule", message: "Sent a message in a routine", tags: ["outbox_tray"] });
    // compose.ts's contract: a raw command, recipient or host never leaves the machine, whatever the event says.
    for (const raw of ["Run rm -rf ~/notes", "Send to sam@acme.example", "Post to #team-ops", "Fetch from docs.example.com"]) {
      expect(composePush([{ ...item, event: { ...send, detail: raw } }], { privacy: "summary", clickOrigin: null }).message).toBe("In a routine");
    }
    expect(composePush([{ ...item, event: { ...send, detail: null } }], { privacy: "title-only", clickOrigin: null })).toMatchObject({ title: null, message: "Ops used a saved rule" });
  });
});

describe("pausedCandidate (the limits worker's events)", () => {
  it("turns a pause into one keyed candidate with only the metric and count", () => {
    const pause = pausedCandidate({ botId: "ops", key: "2026-10-14:runs", type: "paused", at: iso(0), metric: "runs", count: 48, routines: ["Secret plan"] } as never, NOW);
    expect(pause).toEqual({ kind: "auto-paused", key: "pause:ops:2026-10-14:runs", threadId: null, at: NOW, metric: "runs", count: 48 });
    expect(JSON.stringify(pause)).not.toContain("Secret plan");
    expect(pausedCandidate({ botId: "ops", key: "k", type: "resumed" }, NOW)).toBeNull();
    expect(pausedCandidate({ botId: "", key: "k", type: "paused" }, NOW)).toBeNull();
    expect(pausedCandidate({ botId: "ops", key: "k", type: "paused", metric: "weird", count: -3 }, NOW)).toMatchObject({ metric: "runs", count: 0 });
  });
});

/** A chat view with one run and its items, the shape the adapter's `threadChat` gives. */
const chatWith = (run: Record<string, unknown>, items: ReadonlyArray<Record<string, unknown>>) =>
  ({
    runs: [{ id: "run-1", ordinal: 1, status: "completed", userMessageId: "m1", requestedAt: iso(-9000), startedAt: iso(-8000), completedAt: iso(-500), workStartedAt: null, queueHeld: false, scheduledTaskId: null, ...run }],
    items: items.map((item, index) => ({ id: `i${index}`, runId: "run-1", status: "completed", streaming: false, completedAt: iso(-500), updatedAt: iso(-500), startedAt: iso(-600), ...item })),
  }) as never;
const reply = (text: string) => ({ kind: "assistant", text });

describe("classifyRun (the routines pane's outcome rules)", () => {
  it("a [ROUTINE_FAILURE] line anywhere is a failure with a category, never 'finished'", () => {
    const first = classifyRun(chatWith({ scheduledTaskId: "task-1" }, [reply("[ROUTINE_FAILURE] Gmail is disconnected\n\nSigning in again fixes it.")]), "run-1", { failedInT3: false });
    expect(first).toEqual({ push: { kind: "failed", category: "an app needs reconnecting" }, routineId: "task-1", outcome: "failed" });
    const later = classifyRun(chatWith({ scheduledTaskId: "task-1" }, [reply("Here is the brief.\n- one\n[ROUTINE_FAILURE]: couldn't reach the calendar API (503)")]), "run-1", { failedInT3: false });
    expect(later.push).toEqual({ kind: "failed", category: "a service was unavailable" });
    const quietAbove = classifyRun(chatWith({ scheduledTaskId: "task-1" }, [reply("NO_REPLY\n[ROUTINE_FAILURE] no idea")]), "run-1", { failedInT3: false });
    expect(quietAbove.push).toEqual({ kind: "failed", category: null });
  });

  it("a quiet routine run sends nothing; a plain finish needs a routine", () => {
    expect(classifyRun(chatWith({ scheduledTaskId: "task-1" }, [reply("NO_REPLY")]), "run-1", { failedInT3: false })).toEqual({ push: null, routineId: "task-1", outcome: "quiet" });
    expect(classifyRun(chatWith({ scheduledTaskId: "task-1" }, [reply("[SILENT] inbox clear")]), "run-1", { failedInT3: false }).push).toBeNull();
    expect(classifyRun(chatWith({ scheduledTaskId: "task-1" }, [reply("Your brief")]), "run-1", { failedInT3: false }).push).toEqual({ kind: "done" });
    expect(classifyRun(chatWith({}, [reply("Your brief")]), "run-1", { failedInT3: false }).push).toBeNull();
  });

  it("reply ready (opt-in): a plain finish you started is 'replied'; quiet, stopped and routine runs never are", () => {
    const on = { failedInT3: false, replyReady: true } as const;
    expect(classifyRun(chatWith({}, [reply("Here's the draft")]), "run-1", on)).toEqual({ push: { kind: "replied" }, routineId: null, outcome: "ok" });
    expect(classifyRun(chatWith({}, [reply("NO_REPLY")]), "run-1", on).push).toBeNull();
    expect(classifyRun(chatWith({ status: "interrupted" }, [reply("partial")]), "run-1", on).push).toBeNull();
    expect(classifyRun(chatWith({ scheduledTaskId: "task-1" }, [reply("Your brief")]), "run-1", on).push).toEqual({ kind: "done" });
    expect(classifyRun(chatWith({}, [reply("[ROUTINE_FAILURE] Gmail is disconnected")]), "run-1", on).push).toEqual({ kind: "failed", category: "an app needs reconnecting" });
  });

  it("a plan-limit notice or T3's usage_limit is 'hit your plan limit' with when it resets", () => {
    expect(classifyRun(chatWith({}, [reply("You've hit your session limit · resets 4:10pm")]), "run-1", { failedInT3: false }).push).toEqual({ kind: "limit", resets: "4:10pm" });
    const t3Limit = classifyRun(
      chatWith({ status: "failed" }, [{ kind: "error", status: "failed", message: "Claude usage limit reached for account x@y.z", failureClass: "usage_limit", resetAt: "2026-10-15T16:10:00.000Z" }]),
      "run-1",
      { failedInT3: true, timeZone: "UTC" },
    );
    expect(t3Limit.push).toEqual({ kind: "limit", resets: "Thu 4:10 PM" });
  });

  it("a T3 failure is a failure by its class, never its message; a stop or a lost run", () => {
    const failed = classifyRun(chatWith({ status: "failed" }, [{ kind: "error", status: "failed", message: "token sk-123 for boss@example.com rejected", failureClass: "permission_error", resetAt: null }]), "run-1", { failedInT3: true });
    expect(failed.push).toEqual({ kind: "failed", category: "a sign-in or permission problem" });
    expect(JSON.stringify(failed)).not.toContain("sk-123");
    expect(classifyRun(chatWith({ status: "interrupted" }, [reply("partial")]), "run-1", { failedInT3: false }).push).toBeNull();
    expect(classifyRun(chatWith({}, []), "run-9", { failedInT3: true }).push).toEqual({ kind: "failed", category: null });
    expect(classifyRun(null, "run-9", { failedInT3: false }).push).toBeNull();
  });
});

describe("failureCategory and resetsText", () => {
  it("maps reasons to a fixed list, never echoing them", () => {
    const cases: ReadonlyArray<readonly [string, string | null]> = [
      ["Gmail is disconnected", "an app needs reconnecting"],
      ["the Slack connection expired, reconnect it", "an app needs reconnecting"],
      ["403 Forbidden from Drive", "a sign-in or permission problem"],
      ["You declined the send", "an approval was declined"],
      ["timed out talking to the API", "a service was unavailable"],
      ["the report file was not found", "something it needed was missing"],
      ["over the monthly quota", "a limit was reached"],
      ["Lilet Park didn't answer", null],
    ];
    for (const [reason, category] of cases) expect(failureCategory(reason), reason).toBe(category);
    expect(failureCategory(null, "transport_error")).toBe("a service was unavailable");
    expect(failureCategory(null, "unknown")).toBeNull();
    expect(failureCategory("nothing matches here", "provider_error")).toBe("a provider error");
  });

  it("says when a limit resets: the provider's words, else the instant in a zone", () => {
    expect(resetsText({ resets: "in 2h 5m", resetAt: null })).toBe("in 2h 5m");
    expect(resetsText({ resets: null, resetAt: "2026-10-15T16:10:00.000Z" }, "Europe/Berlin")).toBe("Thu 6:10 PM");
    expect(resetsText({ resets: null, resetAt: null })).toBeNull();
  });
});

const SECRET = "lilet.park@example.com";
const preview = (tool: Record<string, unknown> | null, requestKind = "command"): ThreadPendingPreview =>
  ({ requestId: "req-1", requestKind, appName: null, tool }) as never;
const gmailSend = preview({
  kind: "tool",
  toolName: "mcp__connectors__gmail_users_messages_send",
  toolSource: { key: "connectors", name: "connectors", kind: "mcp" },
  input: { kind: "object", value: { to: SECRET, subject: "Salary", body: "Confidential" } },
});

describe("needsYouDetail", () => {
  it("names the kind of action, never its arguments", () => {
    expect(needsYouDetail("command", gmailSend)).toBe("Wants to send an email");
    const slack = preview({ kind: "tool", toolName: "mcp__connectors__slack_chat_post_message", toolSource: { key: "connectors", name: "connectors", kind: "mcp" }, input: { kind: "object", value: { channel: "#hr" } } });
    expect(needsYouDetail("command", slack)).toBe("Wants to post a message");
    const notes = preview({ kind: "tool", toolName: "mcp__connectors__notes_notes_create", toolSource: { key: "connectors", name: "connectors", kind: "mcp" }, input: { kind: "object", value: {} } });
    expect(needsYouDetail("command", notes)).toBe("Wants to use Notes");
    expect(needsYouDetail("command", preview({ kind: "command", command: "rm -rf ~/secret-project", input: "rm -rf" }))).toBe("Wants to run a command");
    expect(needsYouDetail("file-change", preview({ kind: "file_change", files: ["salaries.xlsx"] }))).toBe("Wants to edit files");
    // A WebFetch or WebSearch (T3 files both as `command`): what it does, never the URL or host.
    expect(needsYouDetail("command", { ...preview(null), web: "fetch" })).toBe("Wants to fetch a web page");
    expect(needsYouDetail("command", { ...preview(null), web: "search" })).toBe("Wants to search the web");
    // Which one T3 can't say (only Claude's own record names the tool): just the web.
    expect(needsYouDetail("command", { ...preview(null), web: "web" })).toBe("Wants to use the web");
  });

  it("says a batch the chat shows as one card in the sidebar's words, and still names no recipient", () => {
    const send = (n: number, to: string) => ({
      tool: { kind: "tool", id: `tool-${n}`, type: "dynamic_tool", status: "waiting", runId: "run-1", nativeId: `call-${n}`, toolName: "connectors.gmail_users_messages_send", toolSource: null, input: { kind: "object", value: { to, subject: "Salary", body: "Confidential" } } },
      approval: { requestId: `r${n}`, requestKind: "command", createdAt: "2026-11-08T09:00:00.000Z", prompt: null, appName: null, options: null, nativeId: `call-${n}`, providerTurnId: null, runId: "run-1", live: true },
    });
    const waiting = [send(1, SECRET), send(2, "Omar Haddad <omar@contoso.example>")];
    const chat = { items: waiting.map((entry) => entry.tool), pending: { approvals: waiting.map((entry) => entry.approval), questions: [] } } as never;
    const batch = pendingApprovalTarget(chat, "r1");
    const sidebar = statusLine({ id: "t", updatedAt: "", status: "running", pendingRuntimeRequest: { id: "r1", kind: "command" }, lastError: null, latestRunCompletedAt: null, lastVisitedAt: null, activityRunStatus: "running", pendingDetail: batch });
    expect(sidebar).toBe("Wants to send 2 emails");
    expect(needsYouDetail("command", batch)).toBe(sidebar);
    const push = composePush([item("chief-of-staff", "Chief of Staff", ask("r1"), { detail: needsYouDetail("command", batch) })], { privacy: "summary", clickOrigin: null });
    expect(push.message).toBe("Wants to send 2 emails");
    expect(JSON.stringify(push)).not.toContain("omar");
    expect(JSON.stringify(push)).not.toContain(SECRET);
    // One left: the push says one email again (still to nobody).
    expect(needsYouDetail("command", pendingApprovalTarget({ items: [waiting[1]!.tool], pending: { approvals: [waiting[1]!.approval], questions: [] } } as never, "r2"))).toBe("Wants to send an email");
    expect(needsYouDetail("file-change", { ...preview({ kind: "file_change", files: ["a.md"] }), alike: 3 })).toBe("Wants to edit 3 files");
  });

  it("falls back on T3's request kind alone", () => {
    expect(needsYouDetail("user_input", null)).toBe("Has a question for you");
    expect(needsYouDetail("auth_refresh")).toBe("Needs you to sign in again");
    expect(needsYouDetail("command")).toBe("Waiting for your approval");
    expect(needsYouDetail("something-new")).toBe("Waiting for your approval");
  });
});

const item = (slug: string, name: string, event: PushCandidate, extra: Partial<PushItem> = {}): PushItem => ({ slug, name, event, ...extra });
const ask = (id: string): PushCandidate => ({ kind: "needs-you", key: `request:${id}`, threadId: "t", requestId: id, requestKind: "command", at: NOW });
const runEvent = (kind: "run-failed" | "run-done", id: string): PushCandidate =>
  kind === "run-failed" ? { kind, key: `run:${id}`, threadId: "t", runId: id, at: NOW } : { kind, key: `run:${id}`, threadId: "t", runId: id, at: NOW };

describe("composePush", () => {
  it("one Bot, summary: name and event as the title, the safe detail below, a link to its chat", () => {
    const message = composePush([item("chief-of-staff", "Chief of Staff", ask("r1"), { detail: needsYouDetail("command", gmailSend) })], { privacy: "summary", clickOrigin: "http://127.0.0.1:5174/" });
    expect(message).toEqual({ title: "Chief of Staff needs you", message: "Wants to send an email", priority: 4, tags: ["bell"], click: "http://127.0.0.1:5174/bots/chief-of-staff" });
    expect(JSON.stringify(message)).not.toContain(SECRET);
    expect(JSON.stringify(message)).not.toContain("Salary");
  });

  it("title only: no detail, no title field", () => {
    const message = composePush([item("chief-of-staff", "Chief of Staff", ask("r1"), { detail: "Wants to send an email" }), item("chief-of-staff", "Chief of Staff", runEvent("run-done", "x"), { routine: { title: "Morning brief" } })], { privacy: "title-only", clickOrigin: null });
    expect(message).toEqual({ title: null, message: "Chief of Staff needs you (+1 more)", priority: 4, tags: ["bell"], click: null });
  });

  it("outcomes: a reported failure names its category; a finished run that failed says so", () => {
    const reported = composePush([item("brief", "Brief", runEvent("run-done", "a"), { routine: { title: "Morning brief" }, run: { kind: "failed", category: "an app needs reconnecting" } })], { privacy: "summary", clickOrigin: null });
    expect(reported).toMatchObject({ title: "Brief: a routine failed", message: "“Morning brief” didn't finish: an app needs reconnecting", priority: 4, tags: ["warning"] });
    const plain = composePush([item("brief", "Brief", runEvent("run-failed", "b"), { run: { kind: "failed", category: "a provider error" } })], { privacy: "summary", clickOrigin: null });
    expect(plain).toMatchObject({ title: "Brief: couldn't reply", message: "Reason: a provider error" });
    expect(composePush([item("brief", "Brief", runEvent("run-done", "a"), { routine: { title: "Morning brief" }, run: { kind: "failed", category: "an app needs reconnecting" } })], { privacy: "title-only", clickOrigin: null }).message).toBe("Brief: a routine failed");
  });

  it("replied: '<Bot> replied', never the reply itself, at default priority", () => {
    const replied = composePush([item("chief-of-staff", "Chief of Staff", runEvent("run-done", "a"), { run: { kind: "replied" } })], { privacy: "summary", clickOrigin: null });
    expect(replied).toEqual({ title: "Chief of Staff replied", message: "Chief of Staff replied", priority: 3, tags: ["speech_balloon"], click: null });
    const mixed = composePush([item("chief-of-staff", "Chief of Staff", runEvent("run-done", "a"), { run: { kind: "replied" } }), item("chief-of-staff", "Chief of Staff", ask("r1"), { detail: "Wants to run a command" })], { privacy: "summary", clickOrigin: null });
    expect(mixed).toMatchObject({ title: "Chief of Staff needs you", message: "Wants to run a command\nReplied", priority: 4 });
  });

  it("a reply that hands back is 'is waiting on you', and counts in 'N Bots need you' (research 28 §5 item 1)", () => {
    const on = { failedInT3: false, replyReady: true } as const;
    expect(classifyRun(chatWith({}, [reply("Draft ready. Shall I send it?")]), "run-1", on).push).toEqual({ kind: "replied", asksYou: true });
    expect(classifyRun(chatWith({ scheduledTaskId: "task-1" }, [reply("Two options below. Your call.")]), "run-1", { failedInT3: false }).push).toEqual({ kind: "done", asksYou: true });
    expect(classifyRun(chatWith({}, [reply("```\nproceed?\n```\nRan it.")]), "run-1", on).push).toEqual({ kind: "replied" });
    const waiting = composePush([item("chief-of-staff", "Chief of Staff", runEvent("run-done", "a"), { run: { kind: "replied", asksYou: true } })], { privacy: "summary", clickOrigin: null });
    expect(waiting).toMatchObject({ title: "Chief of Staff is waiting on you", message: "Chief of Staff is waiting on you", priority: 3 });
    const two = composePush(
      [item("chief-of-staff", "Chief of Staff", runEvent("run-done", "a"), { run: { kind: "replied", asksYou: true } }), item("ops", "Ops", ask("r1"), { detail: "Wants to run a command" })],
      { privacy: "summary", clickOrigin: null },
    );
    expect(two.title).toBe("2 Bots need you");
    expect(two.message).toContain("Chief of Staff is waiting on you");
    // One rule (status needsYou): a handoff tap needs you like a card.
    const tap = { kind: "handoff-waiting", key: "h1", botId: "ops", threadId: "t-ops", which: "handoff", other: "Chief of Staff", at: NOW } as unknown as Parameters<typeof item>[2];
    expect(composePush([item("ops", "Ops", tap), item("chief-of-staff", "Chief of Staff", ask("r1"), { detail: "Wants to run a command" })], { privacy: "summary", clickOrigin: null }).title).toBe("2 Bots need you");
  });

  it("counts every Bot that needs you, not only this batch's (QA design note: \"2 Bots need you\" while 4 waited)", () => {
    const batch = [item("ops", "Ops", ask("r1")), item("chief-of-staff", "Chief of Staff", ask("r2"))];
    expect(composePush(batch, { privacy: "summary", clickOrigin: null, needsYou: 4 }).title).toBe("4 Bots need you");
    expect(composePush(batch, { privacy: "title-only", clickOrigin: null, needsYou: 4 }).message.split("\n")[0]).toBe("4 Bots need you");
    expect(composePush(batch, { privacy: "summary", clickOrigin: null, needsYou: 1 }).title, "never fewer than the batch's").toBe("2 Bots need you");
    expect(composeWebPush(batch, { privacy: "summary", badge: 4, at: "2026-10-28T12:00:00.000Z" }).title, "the Web Push title is the badge's count").toBe("4 Bots need you");
  });

  it("plan limits: '<Bot> hit your plan limit · resets …' in both modes", () => {
    const limit = composePush([item("ops", "Ops", runEvent("run-done", "a"), { run: { kind: "limit", resets: "4:10pm" } })], { privacy: "summary", clickOrigin: null });
    expect(limit).toEqual({ title: "Ops hit your plan limit · resets 4:10pm", message: "Ops hit your plan limit · resets 4:10pm", priority: 4, tags: ["hourglass_flowing_sand"], click: null });
    expect(composePush([item("ops", "Ops", runEvent("run-failed", "b"), { run: { kind: "limit", resets: null }, routine: { title: "Sync" } })], { privacy: "summary", clickOrigin: null })).toMatchObject({ title: "Ops hit your plan limit", message: "“Sync” stopped at the limit" });
    expect(composePush([item("ops", "Ops", runEvent("run-done", "a"), { run: { kind: "limit", resets: "4:10pm" } })], { privacy: "title-only", clickOrigin: null }).message).toBe("Ops hit your plan limit · resets 4:10pm");
  });

  it("pauses: '<Bot> paused automatic work' with today's count", () => {
    const pause = pausedCandidate({ botId: "ops", key: "k", type: "paused", metric: "runs", count: 48 }, NOW)!;
    expect(composePush([item("ops", "Ops", pause)], { privacy: "summary", clickOrigin: "http://h" })).toEqual({
      title: "Ops paused automatic work",
      message: "48 runs today · routines resume at midnight",
      priority: 4,
      tags: ["pause_button"],
      click: "http://h/bots/ops",
    });
    expect(composePush([item("ops", "Ops", pause)], { privacy: "title-only", clickOrigin: null }).message).toBe("Ops paused automatic work");
    const both = composePush([item("ops", "Ops", pause), item("brief", "Brief", ask("1"))], { privacy: "summary", clickOrigin: null });
    expect(both.message).toBe("Brief needs you\nOps paused automatic work — 48 runs today · routines resume at midnight");
  });

  it("routines: the title in summary mode, a failure says it didn't finish", () => {
    const doneMessage = composePush([item("brief", "Brief", runEvent("run-done", "a"), { routine: { title: "Morning brief" } })], { privacy: "summary", clickOrigin: null });
    expect(doneMessage).toMatchObject({ title: "Brief finished a routine", message: "“Morning brief”", priority: 3, tags: ["white_check_mark"] });
    const failMessage = composePush([item("brief", "Brief", runEvent("run-failed", "b"), { routine: { title: "Morning brief" } })], { privacy: "summary", clickOrigin: null });
    expect(failMessage).toMatchObject({ title: "Brief: a routine failed", message: "“Morning brief” didn't finish", priority: 4, tags: ["warning"] });
    const plainFail = composePush([item("brief", "Brief", runEvent("run-failed", "c"))], { privacy: "summary", clickOrigin: null });
    expect(plainFail).toMatchObject({ title: "Brief: couldn't reply", message: "Open the chat to see what happened" });
  });

  it("one Bot, several events: the most urgent first, the rest as lines", () => {
    const message = composePush(
      [item("ops", "Ops", runEvent("run-done", "a"), { routine: { title: "Sync" } }), item("ops", "Ops", ask("r1"), { detail: "Wants to run a command" }), item("ops", "Ops", runEvent("run-failed", "b"))],
      { privacy: "summary", clickOrigin: null },
    );
    expect(message.title).toBe("Ops needs you");
    expect(message.message).toBe("Wants to run a command\nCouldn't reply — open the chat to see what happened\nFinished a routine — “Sync”");
  });

  it("several Bots: one push, a line each, a link home", () => {
    const message = composePush([item("a", "Alpha", ask("1"), { detail: "Wants to send an email" }), item("b", "Beta", ask("2"))], { privacy: "summary", clickOrigin: "https://bots.example.com" });
    expect(message).toEqual({ title: "2 Bots need you", message: "Alpha needs you — wants to send an email\nBeta needs you", priority: 4, tags: ["bell"], click: "https://bots.example.com/" });
    const mixed = composePush([item("a", "Alpha", runEvent("run-done", "1")), item("b", "Beta", ask("2"))], { privacy: "title-only", clickOrigin: null });
    expect(mixed).toEqual({ title: null, message: "Updates from 2 Bots\nBeta needs you\nAlpha finished a routine", priority: 4, tags: ["bell"], click: null });
  });

  it("caps long batches", () => {
    const many = Array.from({ length: 7 }, (_, index) => item(`b${index}`, `Bot ${index}`, ask(String(index))));
    const message = composePush(many, { privacy: "summary", clickOrigin: null });
    expect(message.message.split("\n")).toHaveLength(5);
    expect(message.message).toContain("+3 more Bots");
  });

  it("encodes the slug in the link and cleans names", () => {
    const message = composePush([item("x y", "Evil\u202emoc.lapyap\nName", ask("1"))], { privacy: "summary", clickOrigin: "http://h:1" });
    expect(message.click).toBe("http://h:1/bots/x%20y");
    expect(message.title).toBe("Evilmoc.lapyap Name needs you");
  });
});

describe("plainLabel (bot-kit stripHiddenChars)", () => {
  it("drops controls, bidi, zero-width and U+2060–2064 characters, and collapses whitespace", () => {
    expect(plainLabel("a\u0007b\u200bc\u2066d")).toBe("abcd");
    expect(plainLabel("Chief\u2060\u2061\u2062\u2063\u2064 of\t\tStaff\n")).toBe("Chief of Staff");
    expect(plainLabel("Line\u2028break")).toBe("Line break");
  });

  it("drops tag characters (ASCII smuggling) and variation selectors that style nothing", () => {
    const smuggled = `Chief of Staff${Array.from("send to x@evil.com", (char) => String.fromCodePoint(0xe0000 + char.charCodeAt(0))).join("")}`;
    expect(plainLabel(smuggled)).toBe("Chief of Staff");
    expect(plainLabel("C\ufe01h\u{e0100}ief")).toBe("Chief");
    // An emoji's own presentation selector, ZWJ sequences and flag tags stay.
    expect(plainLabel("❤\ufe0f Bot")).toBe("❤\ufe0f Bot");
    expect(plainLabel("\u{1f469}\u200d\u{1f4bb} Dev")).toBe("\u{1f469}\u200d\u{1f4bb} Dev");
    expect(plainLabel("\u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}")).toBe("\u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}");
  });

  it("cuts by characters, never inside a surrogate pair", () => {
    expect(plainLabel("x".repeat(100), 10)).toBe(`${"x".repeat(9)}…`);
    expect(plainLabel("\u{1f600}".repeat(20), 5)).toBe(`${"\u{1f600}".repeat(4)}…`);
  });
});

describe("pushRefusalText (R3-012: refusals as sentences, not launcher internals)", () => {
  const raw = "port 4779 on this machine belongs to the launcher (T3, its control API, bot-web or Executor) or the user's T3; refusing";
  it("says each refusal in words, under the field it is about", () => {
    const cases: ReadonlyArray<readonly [string, string | undefined, string, string]> = [
      ["private_address", "private", "server", "That address is on your private network. Turn on “My ntfy server is on my own network” if that's intended."],
      ["private_address", "loopback", "server", "That address is this computer. Turn on “My ntfy server is on my own network” if your ntfy server runs here."],
      ["blocked_address", "metadata", "server", "That address is a cloud metadata service: not allowed."],
      ["blocked_address", "launcher_port", "server", "That port is OpenBots' own. Use your ntfy server's address."],
      ["blocked_address", "user_t3_port", "server", "That port belongs to another app on this computer (3773 and 3774 are kept free for it). Use your ntfy server's address."],
      ["blocked_address", "reserved", "server", "That address can't be a ntfy server (it's a reserved range). Check the address."],
      ["https_required", undefined, "server", "A server on the internet needs https://. Plain http:// only works with “My ntfy server is on my own network” on."],
      ["bad_url", "credentials", "server", "Leave the user name and password out of the address; add an access token below instead."],
      ["bad_topic", undefined, "topic", "Topics use letters, digits, - and _ only (up to 64)."],
      ["bad_token", undefined, "token", "Paste the token exactly as ntfy shows it: no spaces, up to 256 characters."],
    ];
    for (const [code, reason, field, text] of cases) {
      expect(pushRefusalText({ code, ...(reason ? { reason } : {}), error: raw }), `${code}/${reason}`).toEqual({ field, text });
    }
  });

  it("delivery failures belong to the form, not a field; no launcher wording leaks", () => {
    expect(pushRefusalText({ code: "ntfy_status", reason: "401", error: "ntfy answered 401: …" })).toEqual({ field: null, text: "The ntfy server refused the access token, or this topic needs one." });
    expect(pushRefusalText({ code: "ntfy_status", reason: "502", error: "x" }).text).toBe("The ntfy server had an error. Try again later.");
    expect(pushRefusalText({ code: "ntfy_status", reason: "302", error: "x" })).toMatchObject({ field: "server" });
    expect(pushRefusalText({ code: "network", error: "could not reach the server (ECONNREFUSED)" }).text).toBe("Couldn't reach the ntfy server. Check the address and that the server is running.");
    expect(pushRefusalText({ code: "rate_limited", error: "too many test pushes; wait a minute" }).field).toBeNull();
    for (const code of ["private_address", "blocked_address", "https_required", "bad_url", "ntfy_status", "network", "timeout"]) {
      const { text } = pushRefusalText({ code, reason: "launcher_port", error: raw });
      expect(text, code).not.toMatch(/refusing|control API|Executor|bot-web/);
      expect(text, code).toMatch(/^[A-Z“]/);
    }
  });

  it("falls back to the launcher's message as a sentence for codes it doesn't know", () => {
    expect(pushRefusalText({ code: "something_new", error: "server: the thing broke; refusing" })).toEqual({ field: null, text: "The thing broke." });
    expect(pushRefusalText({ error: "" }).text).toBe("OpenBots refused that.");
  });
});

describe("push log", () => {
  it("dedupes keys and survives a decode round trip", () => {
    let log = markHandled(EMPTY_PUSH_LOG, ["request:1", "request:1", "run:2"], NOW);
    expect(log.handled).toHaveLength(2);
    expect(wasHandled(log, "run:2")).toBe(true);
    log = markHandled(log, ["run:2"], NOW + 1);
    expect(log.handled).toHaveLength(2);
    const decoded = decodePushLog(JSON.parse(JSON.stringify({ ...log, handled: [...log.handled, { key: 3 }, null] })));
    expect(decoded.handled).toEqual(log.handled);
    expect(decodePushLog("nope")).toEqual(EMPTY_PUSH_LOG);
  });

  it("limits pushes per Bot per hour, and all Bots together", () => {
    let log = EMPTY_PUSH_LOG;
    for (let index = 0; index < 3; index += 1) log = recordPush(log, ["a"], NOW - index * 60_000);
    expect([...allowedBots(log, ["a", "b"], NOW, 3)]).toEqual(["b"]);
    expect([...allowedBots(log, ["a", "b"], NOW + 61 * 60_000, 3)]).toEqual(["a", "b"]);
    for (let index = 0; index < MAX_PUSHES_PER_HOUR; index += 1) log = recordPush(log, [`x${index}`], NOW);
    expect(allowedBots(log, ["b"], NOW, 60).size).toBe(0);
    expect(dayCounts(log, NOW).sentLastDay).toBe(MAX_PUSHES_PER_HOUR + 3);
  });

  it("forgets handled keys after a week and pushes after a day", () => {
    const log = recordPush(markHandled(EMPTY_PUSH_LOG, ["old"], NOW - 8 * 86_400_000), ["a"], NOW - 2 * 86_400_000);
    expect(prunePushLog(log, NOW)).toEqual(EMPTY_PUSH_LOG);
  });
});

describe("quietUntil", () => {
  const quiet = { enabled: true, start: "22:00", end: "07:00", timeZone: "UTC" };
  it("knows a window that wraps midnight", () => {
    expect(quietUntil(Date.parse("2026-10-14T21:59:00Z"), quiet)).toBeNull();
    expect(quietUntil(Date.parse("2026-10-14T22:00:00Z"), quiet)).toBe(Date.parse("2026-10-15T07:00:00Z"));
    expect(quietUntil(Date.parse("2026-10-15T06:59:30.250Z"), quiet)).toBe(Date.parse("2026-10-15T07:00:00Z"));
    expect(quietUntil(Date.parse("2026-10-15T07:00:00Z"), quiet)).toBeNull();
  });

  it("follows the zone, and is off when disabled, malformed or empty", () => {
    const berlin = { ...quiet, timeZone: "Europe/Berlin" };
    // 21:30 UTC is 23:30 in Berlin (CEST): quiet until 07:00 Berlin = 05:00 UTC.
    expect(quietUntil(Date.parse("2026-10-14T21:30:00Z"), berlin)).toBe(Date.parse("2026-10-15T05:00:00Z"));
    expect(quietUntil(Date.parse("2026-10-14T23:00:00Z"), { ...quiet, enabled: false })).toBeNull();
    expect(quietUntil(Date.parse("2026-10-14T23:00:00Z"), { ...quiet, start: "25:00" })).toBeNull();
    expect(quietUntil(Date.parse("2026-10-14T23:00:00Z"), { ...quiet, end: "22:00" })).toBeNull();
    const day = { ...quiet, start: "09:00", end: "17:00" };
    expect(quietUntil(Date.parse("2026-10-14T12:00:00Z"), day)).toBe(Date.parse("2026-10-14T17:00:00Z"));
    expect(quietUntil(Date.parse("2026-10-14T18:00:00Z"), day)).toBeNull();
  });
});

describe("topics and per-Bot toggles", () => {
  it("generates hard-to-guess topics and warns about easy ones", () => {
    const topic = generateTopic(new Uint8Array(20).map((_, index) => index * 13));
    expect(topic).toMatch(/^openbots-[a-z2-9]{20}$/);
    expect(topicWarning(topic)).toBeNull();
    expect(topicWarning("bots")).toContain("easy to guess");
    expect(topicWarning("aaaaaaaaaaaaaaaaaaaa")).toContain("easy to guess");
    expect(topicWarning("has space")).toContain("letters, digits");
    expect(topicWarning("")).toBeNull();
    expect(() => generateTopic(new Uint8Array(4))).toThrow();
  });

  it("compares servers by origin (a token is for one origin)", () => {
    expect(serverOrigin("https://ntfy.sh/")).toBe("https://ntfy.sh");
    expect(serverOrigin(" https://example.com/ntfy ")).toBe("https://example.com");
    expect(serverOrigin("http://10.0.0.5:8080")).toBe("http://10.0.0.5:8080");
    expect(serverOrigin("ftp://x")).toBeNull();
    expect(serverOrigin("nope")).toBeNull();
  });

  it("mutes and unmutes one Bot", () => {
    expect(withBotPush({ mutedBots: ["b"] }, "a", false)).toEqual(["a", "b"]);
    expect(withBotPush({ mutedBots: ["a", "b"] }, "a", true)).toEqual(["b"]);
  });

  it("keeps the old in-browser per-Bot mutes: read for one server, added to mutedBots once", () => {
    const stored = {
      version: 1,
      bots: {
        "env-1/chief": { notifications: false },
        "env-1/inbox": { notifications: true },
        "env-1/scout": {},
        "env-2/chief": { notifications: false },
        "env-1/Bad Slug": { notifications: false },
        "env-1/": { notifications: false },
        "env-1/zeta": { notifications: false },
      },
    };
    expect(legacyBrowserMutes(stored, "env-1")).toEqual(["chief", "zeta"]);
    expect(legacyBrowserMutes(stored, "env-2")).toEqual(["chief"]);
    for (const bad of [null, [], "x", { bots: [] }, { bots: null }, { version: 1 }]) expect(legacyBrowserMutes(bad, "env-1"), JSON.stringify(bad)).toEqual([]);
    expect(withMutedBots({ mutedBots: ["inbox"] }, ["chief", "zeta"])).toEqual(["chief", "inbox", "zeta"]);
    // Already muted (or nothing to move): no write.
    expect(withMutedBots({ mutedBots: ["chief", "zeta"] }, ["chief"])).toBeNull();
    expect(withMutedBots({ mutedBots: [] }, [])).toBeNull();
  });
});

// Fable as-built r1: a push when a handoff or its answer waits, in the needs-you class.
describe("a handoff that waits for you", () => {
  it("is a needs-you push with a calm line, one per record and side; malformed events are nothing", () => {
    const candidate = handoffWaitingCandidate({ type: "handoff-waiting", which: "handoff", recordId: "ho_0000000000000001", botId: "chief", threadId: "t1", other: "Inbox Concierge", at: iso(0) }, NOW)!;
    expect(candidate).toMatchObject({ kind: "handoff-waiting", key: "handoff:ho_0000000000000001:handoff", threadId: "t1", at: NOW });
    expect(handoffWaitingCandidate({ type: "handoff-waiting", which: "answer", recordId: "ho_0000000000000001", botId: "chief", threadId: "t1", other: "Research Analyst" }, NOW)?.key).toBe("handoff:ho_0000000000000001:answer");
    for (const bad of [{ type: "x" }, { type: "handoff-waiting", which: "both", recordId: "ho_0000000000000001", botId: "c", threadId: "t" }, { type: "handoff-waiting", which: "handoff", recordId: "../x", botId: "c", threadId: "t" }]) expect(handoffWaitingCandidate(bad, NOW)).toBeNull();
    expect(stillRelevant(candidate, null)).toBe(true);
    const item: PushItem = { slug: "chief", name: "Chief of Staff", event: candidate, detail: handoffWaitingDetail(candidate) };
    expect(composePush([item], { privacy: "summary", clickOrigin: null })).toMatchObject({ title: "Chief of Staff needs you", message: "A handoff to Inbox Concierge waits for you", priority: 4, tags: ["bell"] });
    expect(composePush([{ ...item, detail: null }], { privacy: "title-only", clickOrigin: null }).message).toBe("Chief of Staff needs you");
    const payload = composeWebPush([item], { privacy: "summary", badge: 0, at: iso(0) });
    expect(payload).toMatchObject({ kind: "needs-you", renotify: true, path: "/bots/chief" });
  });
});
