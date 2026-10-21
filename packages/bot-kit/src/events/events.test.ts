// @effect-diagnostics-next-line nodeBuiltinImport:off
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import { isoAt } from "../chat/format.ts";

import {
  assertReadCall,
  deliveryBody,
  EMPTY_POLL_STATE,
  eventAppOf,
  eventItems,
  eventRoutinePrompt,
  filterErrors,
  isAllowedReadTool,
  matchEvent,
  MAX_POSTS_PER_LOOK,
  ownerPromptOf,
  parseFilter,
  pickReadTool,
  pollStep,
  readCallFor,
  READ_TOOLS,
  ReadRefused,
  triggerLine,
  type EventFilter,
  type EventItem,
} from "./index.ts";

const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));

const issues: EventFilter = { app: "github", repo: "octo/app", kind: "issue", label: null };

describe("read allowlist", () => {
  it("allows every listed read and nothing that writes", () => {
    for (const name of Object.values(READ_TOOLS).flat()) expect(isAllowedReadTool(name), name).toBe(true);
    for (const name of ["issues.create", "issues.update", "pulls.merge", "issues.addLabels", "issues/create-comment", "save_issue", "update_issue", "create_issue", "delete_issue", "users.messages.send", "items.create", "list_and_delete", "search.issuesAndPullRequests.delete"]) {
      expect(isAllowedReadTool(name), name).toBe(false);
    }
  });

  it("refuses in code a call that isn't on the read's list, isn't a read, or isn't a query", () => {
    expect(() => assertReadCall({ read: "github.issues", tool: "issues.listForRepo", kind: "query" })).not.toThrow();
    expect(() => assertReadCall({ read: "github.issues", tool: "issues.create", kind: "query" })).toThrow(ReadRefused);
    // On another read's list only.
    expect(() => assertReadCall({ read: "github.issues", tool: "pulls.list", kind: "query" })).toThrow(/not on the read list/);
    // The catalog says it changes something.
    expect(() => assertReadCall({ read: "sentry.issues", tool: "list_issues", kind: "mutation" })).toThrow(/not a query/);
    expect(() => assertReadCall({ read: "nope" as never, tool: "list_issues", kind: "query" })).toThrow(ReadRefused);
  });

  it("picks the first listed tool the app has as a query", () => {
    const tools = [
      { appTool: "issues.create", kind: "mutation" },
      { appTool: "issues/list-for-repo", kind: "query" },
      { appTool: "issues.listForRepo", kind: "mutation" },
    ];
    expect(pickReadTool("github.issues", tools)).toBe("issues/list-for-repo");
    expect(pickReadTool("github.pulls", tools)).toBeNull();
  });

  it("asks each app for the filter's things", () => {
    expect(readCallFor(issues)).toMatchObject({ read: "github.issues", input: { owner: "octo", repo: "app", state: "open" } });
    expect(readCallFor({ ...issues, label: "bug" }).input).toMatchObject({ labels: "bug" });
    expect(readCallFor({ ...issues, kind: "review" }).input).toMatchObject({ q: "is:pr is:open review-requested:@me repo:octo/app" });
    expect(readCallFor({ app: "linear", team: "ENG", kind: "assigned" })).toMatchObject({ read: "linear.issues", input: { team: "ENG", assignee: "me" } });
    expect(readCallFor({ app: "linear", team: "ENG", kind: "changed" }).input).not.toHaveProperty("assignee");
    expect(readCallFor({ app: "sentry", project: "acme/web", kind: "issue" }).input).toMatchObject({ organizationSlug: "acme", projectSlug: "web" });
  });

  it("knows the three apps by their catalog package, slug or name", () => {
    expect(eventAppOf({ copiedFrom: "@executor.sh/github", slug: "my-code" })).toBe("github");
    expect(eventAppOf({ slug: "linear", copiedFrom: null })).toBe("linear");
    expect(eventAppOf({ name: "Sentry", slug: "errors" })).toBe("sentry");
    expect(eventAppOf({ slug: "gmail", copiedFrom: "@executor.sh/gmail" })).toBeNull();
  });
});

describe("normalize (fixtures per app)", () => {
  it("GitHub issues: pull requests skipped, labels as names", () => {
    const items = eventItems("github.issues", fixture("github-issues"), issues);
    expect(items.map((item) => item.id)).toEqual(["github:issue:octo/app#12", "github:issue:octo/app#10"]);
    expect(items[0]).toMatchObject({ scope: "octo/app", ref: "#12", labels: ["bug", "p1"], author: "pat", url: "https://github.com/octo/app/issues/12", at: "2026-10-21T09:10:00Z" });
    expect(items[1]!.labels).toEqual(["docs"]);
  });

  it("GitHub pulls (an OpenAPI body) and review requests (search items)", () => {
    expect(eventItems("github.pulls", fixture("github-pulls"), { ...issues, kind: "pr" })).toMatchObject([{ id: "github:pr:octo/app#11", kind: "pr", scope: "octo/app" }]);
    expect(eventItems("github.reviews", fixture("github-reviews"), { ...issues, kind: "review" })).toMatchObject([{ id: "github:review:octo/app#11", kind: "review", scope: "octo/app" }]);
  });

  it("Linear (an MCP text answer): team key and name, mine or not; a change carries its time", () => {
    const assigned = eventItems("linear.issues", fixture("linear-issues"), { app: "linear", team: "ENG", kind: "assigned" });
    expect(assigned.map((item) => [item.id, item.scope, item.scopeName, item.assignedToMe, item.ref])).toEqual([
      ["linear:assigned:9f1c2d3e-0000-4000-8000-000000000001", "ENG", "Engineering", true, "ENG-4"],
      ["linear:assigned:9f1c2d3e-0000-4000-8000-000000000002", "OPS", "Operations", false, "OPS-2"],
    ]);
    const changed = eventItems("linear.issues", fixture("linear-issues"), { app: "linear", team: "ENG", kind: "changed" });
    expect(changed[0]!.id).toBe("linear:changed:9f1c2d3e-0000-4000-8000-000000000001@2026-10-21T09:30:00.000Z");
    expect(changed[0]!.labels).toEqual(["Bug"]);
  });

  it("Sentry (structured content)", () => {
    const items = eventItems("sentry.issues", fixture("sentry-issues"), { app: "sentry", project: "web", kind: "issue" });
    expect(items.map((item) => [item.id, item.scope, item.ref])).toEqual([
      ["sentry:issue:4501", "web", "WEB-3F"],
      ["sentry:issue:4502", "api", "API-1"],
    ]);
  });

  it("skips what doesn't read", () => {
    expect(eventItems("github.issues", { content: [{ type: "text", text: "not json" }] }, issues)).toEqual([]);
    expect(eventItems("github.issues", [{ title: "no number" }, null, 3], issues)).toEqual([]);
    expect(eventItems("sentry.issues", { error: "nope" }, { app: "sentry", project: "web", kind: "issue" })).toEqual([]);
  });
});

describe("matchers", () => {
  const gh = eventItems("github.issues", fixture("github-issues"), issues);
  it("GitHub: repo (any case), kind, label", () => {
    expect(gh.every((item) => matchEvent({ ...issues, repo: "Octo/App" }, item))).toBe(true);
    expect(gh.some((item) => matchEvent({ ...issues, repo: "octo/other" }, item))).toBe(false);
    expect(gh.filter((item) => matchEvent({ ...issues, label: "BUG" }, item)).map((item) => item.ref)).toEqual(["#12"]);
    expect(gh.some((item) => matchEvent({ ...issues, kind: "pr" }, item))).toBe(false);
  });

  it("Linear: team by key or name; assigned to someone else never matches", () => {
    const items = eventItems("linear.issues", fixture("linear-issues"), { app: "linear", team: "ENG", kind: "assigned" });
    expect(items.filter((item) => matchEvent({ app: "linear", team: "eng", kind: "assigned" }, item)).map((item) => item.ref)).toEqual(["ENG-4"]);
    expect(items.filter((item) => matchEvent({ app: "linear", team: "Engineering", kind: "assigned" }, item)).map((item) => item.ref)).toEqual(["ENG-4"]);
    expect(items.some((item) => matchEvent({ app: "linear", team: "OPS", kind: "assigned" }, item))).toBe(false);
    expect(items.some((item) => matchEvent({ app: "linear", team: "ENG", kind: "changed" }, item))).toBe(false);
  });

  it("Sentry: project (with or without the org)", () => {
    const items = eventItems("sentry.issues", fixture("sentry-issues"), { app: "sentry", project: "web", kind: "issue" });
    expect(items.filter((item) => matchEvent({ app: "sentry", project: "acme/web", kind: "issue" }, item)).map((item) => item.ref)).toEqual(["WEB-3F"]);
    expect(items.filter((item) => matchEvent({ app: "sentry", project: "api", kind: "issue" }, item)).map((item) => item.ref)).toEqual(["API-1"]);
  });
});

describe("pollStep: cursor, dedupe", () => {
  const T0 = Date.parse("2026-10-21T09:00:00Z");
  const item = (n: number, at: string, extra: Partial<EventItem> = {}): EventItem => ({ id: `github:issue:octo/app#${n}`, app: "github", kind: "issue", scope: "octo/app", title: `Issue ${n}`, url: null, ref: `#${n}`, labels: [], author: null, at, ...extra });

  it("the first look records the cursor and delivers nothing (no backfill)", () => {
    const first = pollStep(EMPTY_POLL_STATE, [item(1, "2026-10-20T00:00:00Z"), item(2, "2026-10-21T08:59:00Z")], issues, T0);
    expect(first.deliver).toEqual([]);
    expect(first.state).toEqual({ primed: true, seen: ["github:issue:octo/app#1", "github:issue:octo/app#2"], since: "2026-10-21T09:00:00.000Z" });
  });

  it("delivers each new match once, remembers non-matches, never older than the cursor", () => {
    const primed = pollStep(EMPTY_POLL_STATE, [item(1, "2026-10-20T00:00:00Z")], issues, T0).state;
    const look = pollStep(primed, [item(1, "2026-10-20T00:00:00Z"), item(3, "2026-10-21T09:02:00Z"), item(4, "2026-10-21T09:03:00Z", { scope: "octo/other" }), item(5, "2026-10-19T00:00:00Z")], issues, T0 + 120_000);
    expect(look.deliver.map((event) => event.ref)).toEqual(["#3"]);
    expect(look.state.seen.slice(0, 3)).toEqual(["github:issue:octo/app#3", "github:issue:octo/app#4", "github:issue:octo/app#5"]);
    // The same answer again: nothing new.
    expect(pollStep(look.state, [item(3, "2026-10-21T09:02:00Z"), item(4, "2026-10-21T09:03:00Z")], issues, T0 + 240_000).deliver).toEqual([]);
  });

  it("a burst: oldest first, a few per look, the rest the next look", () => {
    const primed = pollStep(EMPTY_POLL_STATE, [], issues, T0).state;
    const burst = Array.from({ length: MAX_POSTS_PER_LOOK + 2 }, (_, index) => item(10 + index, isoAt(T0 + 60_000 * (index + 1))));
    const look = pollStep(primed, burst.toReversed(), issues, T0 + 600_000);
    expect(look.deliver.map((event) => event.ref)).toEqual(burst.slice(0, MAX_POSTS_PER_LOOK).map((event) => event.ref));
    expect(look.later).toBe(2);
    expect(pollStep(look.state, burst, issues, T0 + 720_000).deliver.map((event) => event.ref)).toEqual(["#15", "#16"]);
  });
});

describe("words and the shared parts", () => {
  it("says the trigger plainly", () => {
    expect(triggerLine(issues)).toBe("When a new issue opens in octo/app");
    expect(triggerLine({ ...issues, label: "bug" })).toBe("When a new issue labeled bug opens in octo/app");
    expect(triggerLine({ ...issues, kind: "review" })).toBe("When your review is requested in octo/app");
    expect(triggerLine({ app: "linear", team: "ENG", kind: "assigned" })).toBe("When an issue in ENG is assigned to you");
    expect(triggerLine({ app: "sentry", project: "web", kind: "issue" })).toBe("When a new Sentry issue shows up in web");
  });

  it("checks a filter strictly", () => {
    expect(parseFilter({ app: "github", repo: " octo/app ", kind: "issue", label: " " })).toEqual(issues);
    expect(parseFilter({ app: "github", repo: "octo", kind: "issue" })).toBeNull();
    expect(parseFilter({ app: "github", repo: "octo/app", kind: "push" })).toBeNull();
    expect(parseFilter({ app: "linear", team: "", kind: "assigned" })).toBeNull();
    expect(parseFilter({ app: "gmail" })).toBeNull();
    expect(filterErrors({ app: "sentry", project: "a b", kind: "issue" })).toHaveProperty("project");
  });

  it("keeps the owner's words apart from the placeholder", () => {
    const prompt = eventRoutinePrompt(" Triage it. ");
    expect(prompt).toBe("Triage it.\n\nWhat happened:\n{{body.event}}");
    expect(ownerPromptOf(prompt)).toBe("Triage it.");
    expect(ownerPromptOf("Plain")).toBe("Plain");
  });

  it("posts the event as JSON with its lines", () => {
    const [first] = eventItems("github.issues", fixture("github-issues"), issues);
    const body = JSON.parse(deliveryBody(first!)) as { event: string; id: string };
    expect(body.id).toBe("github:issue:octo/app#12");
    expect(body.event).toBe("New issue #12 in octo/app: Crash on start\nLabels: bug, p1\nBy pat\nhttps://github.com/octo/app/issues/12");
  });
});

describe("the cap counts event runs (T3 webhook fires)", () => {
  it("an event routine's runs are automatic work, and the cap pauses it", async () => {
    const { dayCounts, EMPTY_BOT_LEDGER, limitDecision, observeBot } = await import("../limits/index.ts");
    const nowMs = Date.parse("2026-10-21T12:00:00Z");
    const routine = { id: "scheduled-task:ev", title: "Triage", enabled: true, schedule: { type: "webhook" }, runCount: 0, lastRunAt: null, nextRunAt: null, updatedAt: "2026-10-21T08:00:00Z" };
    const first = observeBot(EMPTY_BOT_LEDGER, { routines: [routine], runs: [], nowMs, timeZone: "UTC" });
    const runs = [1, 2].map((n) => ({ runId: `run-${n}`, routineId: routine.id, trigger: "webhook" as const, firedAt: `2026-10-21T11:5${n}:00.000Z`, settled: true, weighted: null }));
    const next = observeBot(first, { routines: [{ ...routine, runCount: 2, lastRunAt: "2026-10-21T11:52:00.000Z" }], runs, nowMs, timeZone: "UTC" });
    expect(dayCounts(next, { nowMs, timeZone: "UTC" })).toMatchObject({ automaticRuns: 2, manualRuns: 0 });
    expect(next.runs.map((run) => run.key)).toEqual(["scheduled-task:ev:webhook:run-1", "scheduled-task:ev:webhook:run-2"]);
    expect(limitDecision(next, { runsPerDay: 2, weightedTokensPerDay: null }, [{ ...routine, runCount: 2 }], { nowMs, timeZone: "UTC" })).toMatchObject({ type: "pause", metric: "runs", count: 2, routineIds: [routine.id] });
  });
});

describe("the dialog's draft", () => {
  it("starts on the first connected app, round-trips a saved filter, and checks its fields", async () => {
    const { checkEventDraft, eventDraftFrom, NEW_EVENT_DRAFT } = await import("./draft.ts");
    expect(eventDraftFrom(null, [{ app: "linear", appId: "app_l", name: "Linear" }])).toMatchObject({ app: "linear", appId: "app_l" });
    expect(eventDraftFrom(null, [])).toEqual(NEW_EVENT_DRAFT);
    const saved = { filter: { app: "github", repo: "octo/app", kind: "pr", label: "bug" } as EventFilter, appId: "app_gh" };
    expect(checkEventDraft(eventDraftFrom(saved, []))).toMatchObject({ ok: true, filter: saved.filter });
    expect(checkEventDraft({ ...NEW_EVENT_DRAFT, repo: "octo" }).errors).toMatchObject({ repo: expect.any(String), app: "Pick an app." });
  });
});
