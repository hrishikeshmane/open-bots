// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { replayThreadChat, replayThreadChatSteps } from "@open-bots/t3-adapter/fixtures";
import { linkApprovalTool, sessionAllowRefusal } from "@open-bots/t3-adapter/policy";
import type { ChatItem, ThreadChatView } from "@open-bots/t3-adapter/types";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { assessDestination, knownDestinationCheck, rememberDestinations } from "./destination.ts";
import { feedDisclosureReducer, INITIAL_DISCLOSURE } from "./disclosure.ts";
import { GATE_STOP_CODE, GATE_STOP_TITLE, RESTART_CUT_WORDS } from "./providerErrors.ts";
import { foldSummary } from "./sender.ts";
import { draftEditKey, draftEditKeyOfMessageId, draftEditMessageId } from "./drafts.ts";
import { createBotFeedDeriver } from "./feed.ts";
import type { BotFeedRow, FeedOptions } from "./feedRows.ts";
import { CODEX_GATE_CHECKING, deriveWorkedFor, draftDeliveries, FILE_CONTENT_NOTE, foldsWithTurn, memoryEditLine, NO_COMMAND_DETAIL, NO_DETAIL, steerCutReplies, unnamedTargetDetail, waitingMs } from "./feedRules.ts";
import { derivePendingLabel, derivePendingStatus, stepFor } from "./steps.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../../..");

/** The adapter's own recording (always present). */
const approvals = JSON.parse(fs.readFileSync(path.join(repo, "packages/t3-adapter/src/testdata/fake-approvals.json"), "utf8")) as { stream: unknown[] };

/**
 * The fake agent's per-script recordings (packages/fake-agent/fixtures, from the step-script
 * engine). OPEN_BOTS_FAKE_FIXTURES points elsewhere (e.g. before that branch merges).
 */
const fakeDir = process.env.OPEN_BOTS_FAKE_FIXTURES ?? path.join(repo, "packages/fake-agent/fixtures");
const hasFake = fs.existsSync(path.join(fakeDir, "demo.accept.json"));
const fake = (name: string) => (JSON.parse(fs.readFileSync(path.join(fakeDir, `${name}.json`), "utf8")) as { stream: unknown[] }).stream;

const NOW = Date.parse("2026-10-14T12:00:00Z");
const options = (overrides: Partial<FeedOptions> = {}): FeedOptions => ({ expandedRunIds: new Set(), now: NOW, locale: "en-US", timeZone: "UTC", ...overrides });
const derive = (chat: ThreadChatView, overrides: Partial<FeedOptions> = {}) => createBotFeedDeriver()(chat, options(overrides));
const kinds = (rows: ReadonlyArray<BotFeedRow>) => rows.map((row) => row.kind);
/** Every run opened, so what folds with a turn (simplify-v04 change 6) shows in place. */
const openAll = (chat: ThreadChatView): Partial<FeedOptions> => ({ expandedRunIds: new Set(chat.runs.map((run) => run.id)) });
const only = <K extends BotFeedRow["kind"]>(rows: ReadonlyArray<BotFeedRow>, kind: K) => rows.filter((row): row is Extract<BotFeedRow, { kind: K }> => row.kind === kind);

/** The first replay step whose chat satisfies `predicate`. */
function stepWhere(stream: unknown[], predicate: (chat: ThreadChatView) => boolean): ThreadChatView {
  const found = replayThreadChatSteps(stream).find(predicate);
  if (!found) throw new Error("no replay step matches");
  return found;
}

/**
 * A long chat as T3 sends it since #26240: a finished run's work group of over 150 steps arrives as
 * its first step, tagged `deferredWork` (the server's deferWorkHistoryRows), the rest left out.
 * This rewrites a recording into that wire form: its first finished work item stands for `count`.
 */
function deferFirstWorkItem(stream: unknown[], count: number): { readonly stream: unknown[]; readonly itemId: string } {
  const copy = JSON.parse(JSON.stringify(stream)) as Array<{ event?: { payload?: Record<string, unknown> } }>;
  const work = new Set(["command_execution", "reasoning", "file_change", "file_search", "web_search", "dynamic_tool"]);
  const first = copy.find((entry) => work.has(String(entry.event?.payload?.type)) && entry.event?.payload?.status === "completed")?.event?.payload;
  if (!first) throw new Error("no finished work item in the recording");
  const itemId = String(first.id);
  for (const entry of copy) {
    if (entry.event?.payload?.id === itemId) entry.event.payload.deferredWork = { cursor: "work-cursor-1", itemCount: count, lastOrdinal: 9_999 };
  }
  return { stream: copy, itemId };
}

describe.skipIf(!hasFake)("feed: a long chat's collapsed work group (#26240, R7)", () => {
  it("shows the group's first step with \"N more steps\" and counts every step in the fold", () => {
    const plain = replayThreadChat(fake("tools.default"))!;
    const { stream, itemId } = deferFirstWorkItem(fake("tools.default"), 212);
    const chat = replayThreadChat(stream)!;
    // The adapter maps the wire tag: 211 more after the anchor, loaded by the row's own id.
    expect(chat.items.find((item) => item.id === itemId)?.deferredWork).toEqual({ more: 211, anchorId: itemId });
    expect(chat.items.filter((item) => item.deferredWork !== undefined)).toHaveLength(1);
    const rows = derive(chat, openAll(chat));
    const anchor = only(rows, "steps").flatMap((row) => row.steps).find((step) => step.itemId === itemId);
    expect(anchor?.deferred).toEqual({ more: 211, anchorId: itemId });
    // "Worked for" counts the steps T3 left out, so the fold still says how much ran.
    const before = only(derive(plain), "worked")[0]!.stepCount;
    expect(only(derive(chat), "worked")[0]!.stepCount).toBe(before + 211);
    // Once loaded, the group's items arrive whole and nothing is deferred.
    expect(only(derive(plain, openAll(plain)), "steps").flatMap((row) => row.steps).some((step) => step.deferred !== undefined)).toBe(false);
  });
});

describe("feed: recorded approvals (adapter fixture)", () => {
  const chat = replayThreadChat(approvals.stream)!;

  it("renders two settled turns: bubble, fold, bubble-less reply with a header", () => {
    const rows = derive(chat);
    // Each card leaves an outcome line where it was (like a sent draft): the first run's command
    // was allowed, a step of a turn you saw, so it folds with the turn (simplify-v04 change 6); the
    // second's declined, and its fold line already says so in the call's words ("Declined a
    // command"), so no "Denied" under it (FLOW-WALK A11).
    expect(kinds(rows)).toEqual(["caption", "user", "worked", "assistant", "user", "worked", "assistant"]);
    expect(only(rows, "worked")[1]!.steps.map((step) => step.label)).toEqual(["Declined a command"]);
    expect(only(rows, "outcome")).toEqual([]);
    // The same decline by the launcher's away decliner (closers.mjs): its own words, not the owner's "Denied" (QA design note).
    const declined = chat.requests.find((request) => request.decision === "decline")!;
    expect(declined.id.length).toBeGreaterThan(40);
    expect(only(derive(chat, { awayDeclined: new Set([declined.id]) }), "outcome")).toMatchObject([{ icon: "denied", text: "Declined while you were away", app: null }]);
    expect(only(derive(chat, { awayDeclined: new Set(["another-card"]) }), "outcome")).toEqual([]);
    // Opened, the first turn shows its "Allowed once" in place, under its steps.
    const opened = derive(chat, { expandedRunIds: new Set([chat.runs[0]!.id]) });
    expect(kinds(opened).slice(0, 6)).toEqual(["caption", "user", "worked", "steps", "outcome", "assistant"]);
    expect(only(opened, "outcome")[0]).toMatchObject({ icon: "allowed", text: "Allowed once", app: null, continues: true });
    // The stamp over the run: the day, then the time (shell design §3).
    expect(rows[0]).toMatchObject({ kind: "caption", text: expect.stringMatching(/^\S.* \d{1,2}:\d{2}\s?[AP]M$/) });
    const [first, second] = only(rows, "worked");
    expect(first!.label).toMatch(/^Worked for (<1s|\d)/);
    // The allowed approval is that line now, not a second step under the tool's.
    expect(first!).toMatchObject({ header: { at: expect.any(String) }, continues: false, expanded: false, stepCount: 2 });
    // The reply continues the fold's group: no second header.
    expect(only(rows, "assistant")[0]).toMatchObject({ header: null, continues: true, text: "Approved. I pretended to first." });
    // The second run's command was declined: the user's no is not a failure (no red dot).
    expect(second!.failed).toBe(false);
  });

  it("expands a run's steps in place, with the approval outcome", () => {
    const runId = chat.runs[1]!.id;
    const rows = derive(chat, { expandedRunIds: new Set([runId]) });
    const steps = only(rows, "steps");
    expect(steps).toHaveLength(1);
    // The fake's /approve command has only T3's "Ran command" placeholder, never shown as the
    // command; in the log the decline is one line (the tool's), not a second "Denied".
    expect(steps[0]!.steps.map((step) => [step.label, step.status])).toEqual([["Declined a command", "neutral"]]);
    expect(kinds(rows).slice(4)).toEqual(["user", "worked", "steps", "assistant"]);
  });

  it("shows a pending approval card (and no pending row) while the run waits", () => {
    const waiting = stepWhere(approvals.stream, (view) => view.pending.approvals.length > 0);
    const rows = derive(waiting);
    const card = only(rows, "approval")[0]!;
    // Live ACP: T3 has only "Ran command" for both the command and the approval detail. The card
    // names what is known instead (what the run was for), and nothing unnamed is allowed for the session.
    expect(card.actions.map((action) => [action.decision, action.label])).toEqual([
      ["accept", "Allow once"],
      ["decline", "Deny"],
    ]);
    expect(card).toMatchObject({ detail: "A command for “/approve first”. The Bot didn't share the exact line.", detailIsCommand: false });
    // The policy the adapter's gate runs refuses it too.
    const approvalItem = waiting.items.find((item) => item.kind === "approval") ?? null;
    const link = linkApprovalTool(card.approval, waiting.items, approvalItem);
    expect(link).toMatchObject({ how: "native", tool: { kind: "command" } });
    expect(sessionAllowRefusal({ instanceId: chat.model.instanceId, requestKind: card.approval.requestKind, link, prompt: card.approval.prompt })).not.toBeNull();
    expect(card.connector).toBe(false);
    expect(card.title).toBe("Run a command?");
    expect(card.header).not.toBeNull();
    expect(rows.some((row) => row.kind === "pending")).toBe(false);
    expect(rows.some((row) => row.kind === "worked")).toBe(false);
  });

  it("codex-bots: the gate decides the buttons (Deny only with its reason, checking until it answers)", () => {
    const waiting = stepWhere(approvals.stream, (view) => view.pending.approvals.length > 0);
    const requestId = waiting.pending.approvals[0]!.requestId;
    const card = (gate: { readonly verdicts: ReadonlyMap<string, string | null> } | null) => only(derive(waiting, { approvalGate: gate }), "approval")[0]!;
    const refused = card({ verdicts: new Map([[requestId, "This command asks to run outside the sandbox."]]) });
    expect(refused.actions.map((action) => action.decision)).toEqual(["decline"]);
    expect(refused.note).toBe("This command asks to run outside the sandbox.");
    const checking = card({ verdicts: new Map() });
    expect(checking.actions.map((action) => action.decision)).toEqual(["decline"]);
    expect(checking.note).toBe(CODEX_GATE_CHECKING);
    const cleared = card({ verdicts: new Map([[requestId, null]]) });
    expect(cleared.actions.map((action) => action.decision)).toEqual(["accept", "decline"]);
    expect(cleared.note).toBeNull();
    // Without the option (any other instance) nothing changes.
    expect(card(null).actions.map((action) => action.decision)).toEqual(["accept", "decline"]);
  });

  it("shows an optimistic message with a pending row until the server echoes it", () => {
    const rows = derive(chat, { localMessages: [{ messageId: "local-1", text: "hello", createdAt: "2026-10-14T11:59:00Z", status: "sending" }] });
    expect(rows.at(-2)).toMatchObject({ kind: "user", key: "user:local-1", local: "sending" });
    expect(rows.at(-1)).toMatchObject({ kind: "pending", label: "Working" });
    const echoed = chat.items.find((item) => item.kind === "user")!;
    const again = derive(chat, { localMessages: [{ messageId: (echoed as { messageId: string }).messageId, text: "x", createdAt: "2026-10-14T11:59:00Z", status: "sending" }] });
    expect(only(again, "user")).toHaveLength(2);
    expect(again.some((row) => row.kind === "pending")).toBe(false);
  });

  it("keeps unchanged rows identical between derivations", () => {
    const deriver = createBotFeedDeriver();
    const first = deriver(chat, options());
    const second = deriver(chat, options());
    expect(second.every((row, index) => row === first[index])).toBe(true);
  });
});

describe.skipIf(!hasFake || !fs.existsSync(path.join(fakeDir, "slack-draft.post.json")))("feed: draft destinations from recorded runs", () => {
  it("slack-draft: the draft row carries the channel, its request, and a Send label naming it", () => {
    const stream = fake("slack-draft.post");
    const rows = derive(stepWhere(stream, (view) => view.pending.approvals.length > 0));
    const draft = only(rows, "draft")[0]!;
    expect(draft.draft.destination).toMatchObject({ kind: "channel", status: "resolved", channel: { name: "team-ops", id: null } });
    expect(draft.request).toMatchObject({ tool: "connectors.slack_chat_post_message", inputLabel: "Arguments", inputTruncated: false });
    expect(draft.request.input).toContain("#team-ops");
    const view = assessDestination(draft.draft.destination, draft.draft.app, { known: () => false });
    expect(view.sendLabel).toBe("Post to #team-ops");
    expect(view.flags.map((flag) => flag.kind)).toEqual(["new"]);
    // Sent once, the same channel is no longer a first send.
    const known = knownDestinationCheck(rememberDestinations(null, view.keys, "a".repeat(64)), "a".repeat(64));
    expect(assessDestination(draft.draft.destination, draft.draft.app, { known }).needsConfirm).toBe(false);
  });

  it("an approved draft's outcome says whether its call went through (only that makes it known)", () => {
    const posted = replayThreadChat(fake("slack-draft.post"))!;
    const requestId = posted.requests.find((request) => request.decision === "accept")!.id;
    expect([...draftDeliveries(derive(posted))]).toEqual([[requestId, true]]);
    // The same call failing (a 404'd channel): delivered false, never "sent before".
    const failed = { ...posted, items: posted.items.map((item) => (item.kind === "tool" && item.toolName?.endsWith("slack_chat_post_message") ? { ...item, status: "failed" } : item)) } as ThreadChatView;
    expect([...draftDeliveries(derive(failed))]).toEqual([[requestId, false]]);
    const running = { ...posted, items: posted.items.map((item) => (item.kind === "tool" && item.toolName?.endsWith("slack_chat_post_message") ? { ...item, status: "running" } : item)) } as ThreadChatView;
    expect([...draftDeliveries(derive(running))]).toEqual([[requestId, null]]);
    // A discarded draft has no delivery at all.
    expect(draftDeliveries(derive(replayThreadChat(fake("slack-draft.discard"))!)).size).toBe(0);
  });

  it("a send a saved destination rule allowed says so on its outcome line (and a Deny that lost to it)", () => {
    const posted = replayThreadChat(fake("slack-draft.post"))!;
    const requestId = posted.requests.find((request) => request.decision === "accept")!.id;
    const text = (options: Partial<FeedOptions>) => only(derive(posted, options), "outcome")[0]!.text;
    expect(text({})).toBe("Posted to #team-ops");
    expect(text({ ruleAllowed: { [requestId]: { summary: "Post to #team-ops" } } })).toBe("Posted to #team-ops by rule");
    expect(text({ ruleAllowed: { [requestId]: { summary: "Post to #team-ops" } }, ruleDenyLost: new Set([requestId]) })).toBe("Posted to #team-ops by rule, before your Deny");
  });
});

describe.skipIf(!hasFake)("feed: fake-agent scripts", () => {
  it("demo (accept): drafts for outbound connector calls, then what was sent stays visible", () => {
    const stream = fake("demo.accept");
    const email = derive(stepWhere(stream, (view) => view.pending.approvals.length > 0));
    const draft = only(email, "draft")[0]!;
    expect(draft.draft).toMatchObject({ kind: "email", title: "New email", subtitle: "Nothing sends until you approve", subject: "Re: Q4 renewal", sendLabel: "Send" });
    expect(draft.draft.to).toContain("Lilet Park");
    expect(draft.draft.body).toMatch(/^Hi Lilet/);
    expect(draft.draft.app.label).toBe("Gmail");
    expect(draft.needsFullInput).toBe(false);

    const slack = derive(stepWhere(stream, (view) => view.pending.approvals.length > 0 && view.requests.some((request) => request.status === "resolved")));
    expect(only(slack, "draft")[0]!.draft).toMatchObject({ kind: "message", title: "Post in #team-ops?", sendLabel: "Post", to: "#team-ops" });

    const final = derive(replayThreadChat(stream)!);
    expect(only(final, "outcome").map((row) => [row.icon, row.text, row.app?.label])).toEqual([
      ["sent", "Sent to Lilet Park", "Gmail"],
      ["sent", "Posted to #team-ops", "Slack"],
    ]);
    expect(only(final, "chip")).toMatchObject([{ icon: "routine-created", text: "Created routine", strong: "End-of-week recap", detail: "Fridays at 5:00 PM" }]);
    const headers = final.filter((row) => "header" in row && row.header !== null);
    expect(headers).toHaveLength(1);
    expect(final[2]).toMatchObject({ kind: "worked" });
    expect(only(final, "assistant")[0]!.text).toMatch(/^Morning\. Here's where things stand/);
    expect(only(final, "worked")[0]!.stepCount).toBeGreaterThanOrEqual(5);
  });

  it("approval (deny): declined steps keep what was refused (QA-007)", () => {
    const chat = replayThreadChat(fake("approval.deny"))!;
    const rows = derive(chat, { expandedRunIds: new Set(chat.runs.map((run) => run.id)) });
    const steps = only(rows, "steps").flatMap((row) => row.steps);
    const command = steps.find((step) => step.icon === "command")!;
    // The command line itself, not just the program ("Declined rm"); nothing more to expand.
    expect(command).toMatchObject({ label: "Declined", mono: "rm -rf ./tmp/exports", detail: null, status: "neutral" });
    const note = steps.find((step) => step.icon === "app")!;
    expect(note).toMatchObject({ label: "Declined: create note", status: "neutral" });
    expect(JSON.parse(note.detail!)).toMatchObject({ title: "Vendor sync, Oct 14" });
  });

  it("a draft to many people: its outcome names the first and a count, never the whole list (QA R3-006)", () => {
    const chat = replayThreadChat(fake("inbox-draft.discard"))!;
    const to = ["Lilet Park <lilet.park@northwind.example>", ...Array.from({ length: 11 }, (_, index) => `person${index}@vendor${index}.example`)].join(", ");
    const many = {
      ...chat,
      items: chat.items.map((item) =>
        item.kind === "tool" && item.toolName?.endsWith("gmail_users_messages_send") && item.input.kind === "object" ? { ...item, input: { kind: "object", value: { ...item.input.value, to } } } : item,
      ),
    } as ThreadChatView;
    const outcome = only(derive(many), "outcome")[0]!;
    expect(outcome.text).toBe("Discarded the email to Lilet Park + 11 others");
    // A hidden character in the name never reaches the line live (QA R3-003).
    const hidden = { ...many, items: many.items.map((item) => (item.kind === "tool" && item.input.kind === "object" && item.toolName?.endsWith("gmail_users_messages_send") ? { ...item, input: { kind: "object", value: { ...item.input.value, to: "sam@example.com‮​" } } } : item)) } as ThreadChatView;
    expect(only(derive(hidden), "outcome")[0]!.text).not.toMatch(/[‮​]/);
  });

  it("inbox-draft: Edit (decline + a note naming the draft) asks for changes, never 'Discarded' (QA-014)", () => {
    const chat = replayThreadChat(fake("inbox-draft.discard"))!;
    const declined = chat.requests.find((request) => request.decision === "decline")!;
    expect(only(derive(chat), "outcome")[0]).toMatchObject({ icon: "discarded", text: "Discarded the email to Lilet Park" });
    // This browser's own Edit, before the note arrives.
    expect(only(derive(chat, { editedRequests: new Set([declined.id]) }), "outcome")[0]).toMatchObject({ icon: "edited", text: "Asked for changes to the email to Lilet Park", detail: "Re: Q4 renewal" });
    // Any device: the note's message id names the draft.
    const firstUser = chat.items.find((item) => item.kind === "user")!;
    const note = { ...firstUser, id: "turn-item:message:edit-note", messageId: draftEditMessageId(declined.id, "b1946ac9"), text: "Make it shorter", position: 999 } as ChatItem;
    expect(only(derive({ ...chat, items: [...chat.items, note] }), "outcome")[0]).toMatchObject({ icon: "edited", text: "Asked for changes to the email to Lilet Park" });
    // Another draft's edit note doesn't count.
    const other = { ...note, messageId: draftEditMessageId("runtime-request:other", "c2") } as ChatItem;
    expect(only(derive({ ...chat, items: [...chat.items, other] }), "outcome")[0]).toMatchObject({ icon: "discarded" });
  });

  it("approval (allow / always): each allowed card leaves an outcome line where it was", () => {
    const lines = (name: string) => only(derive(replayThreadChat(fake(name))!, openAll(replayThreadChat(fake(name))!)), "outcome").map((row) => [row.icon, row.text, row.detail, row.app?.label ?? null]);
    expect(lines("approval.allow")).toEqual([
      ["allowed", "Allowed once", "Create note", "Notes"],
      ["allowed", "Allowed once", "Run rm -rf ./tmp/exports", null],
    ]);
    expect(lines("approval.always").map(([, text]) => text)).toContain("Allowed for the session");
    // An edit a session grant answered by itself in this tab (RC3-08, with Allow once): no card was
    // shown, so the line says so and names the file.
    const once = replayThreadChat(fake("approval.allow"))!;
    const granted = once.requests.find((request) => request.decision === "accept")!;
    const auto = only(derive(once, { ...openAll(once), autoAllowedEdits: { [granted.id]: ["/b/scout/notes/plan.md", "/b/scout/notes/todo.md"] } }), "outcome").map((row) => [row.icon, row.text, row.detail]);
    expect(auto).toContainEqual(["allowed", "Allowed (this session)", "Edited plan.md +1"]);
    // Only that request reads so; another Allow once stays "Allowed once".
    expect(auto.filter(([, text]) => text === "Allowed (this session)")).toHaveLength(1);
    expect(auto.filter(([, text]) => text === "Allowed once")).toHaveLength(1);
    // A card a saved rule answered (the launcher, Allow once): "Allowed by rule · <summary>"; a Deny that lost to it says so.
    const byRule = only(derive(once, { ruleAllowed: { [granted.id]: { summary: "Edit notes/plan.md" } } }), "outcome").map((row) => [row.icon, row.text, row.detail]);
    expect(byRule).toContainEqual(["allowed", "Allowed by rule", "Edit notes/plan.md"]);
    const lost = only(derive(once, { ruleAllowed: { [granted.id]: { summary: "Edit notes/plan.md" } }, ruleDenyLost: new Set([granted.id]) }), "outcome").map((row) => row.text);
    expect(lost).toContain("Allowed by rule before your Deny");
    // One the Bot's permission level answered (the launcher's `level:important` use): its own words, folded with the turn like your Allow once.
    const level = { ruleAllowed: { [granted.id]: { summary: "Edit notes/plan.md", ruleId: "level:important" } } };
    expect(only(derive(once, { ...openAll(once), ...level }), "outcome").map((row) => [row.icon, row.text, row.detail])).toContainEqual(["allowed", "Allowed by its permissions", "Edit notes/plan.md"]);
    expect(only(derive(once, level), "outcome").map((row) => row.text)).toEqual([]);
    const levelLost = only(derive(once, { ...level, ruleDenyLost: new Set([granted.id]) }), "outcome").map((row) => row.text);
    expect(levelLost).toEqual(["Allowed by its permissions before your Deny"]);
    // The card "Always allow" was pressed on (a rule's origin; the launcher's Allow once): "Always allowed" (QA pass 2, shot 35).
    const saved = only(derive(once, { ...openAll(once), ruleSavedFrom: new Set([granted.id]) }), "outcome").map((row) => row.text);
    // Folded, only "Allowed once" goes into the turn's fold (Fable decision 3): what a rule or a
    // session grant allowed, or a rule you saved, stays in the chat (simplify §6 row 7).
    const folded = (extra: Partial<FeedOptions>) => only(derive(once, extra), "outcome").map((row) => row.text);
    expect(folded({})).toEqual([]);
    expect(folded({ ruleAllowed: { [granted.id]: { summary: "Edit notes/plan.md" } } })).toEqual(["Allowed by rule"]);
    expect(folded({ autoAllowedEdits: { [granted.id]: ["/b/scout/notes/plan.md"] } })).toEqual(["Allowed (this session)"]);
    expect(folded({ ruleSavedFrom: new Set([granted.id]) })).toEqual(["Always allowed"]);
    expect(only(derive(replayThreadChat(fake("approval.always"))!), "outcome").map((row) => row.text)).toContain("Allowed for the session");
    expect(only(derive(replayThreadChat(fake("approval.deny"))!), "outcome").map((row) => row.text)).toEqual(["Denied", "Denied"]);
    expect(saved.filter((text) => text === "Always allowed")).toHaveLength(1);
    // "Allow for this site" on a computer card: the site, never "Always allowed · Open news.test?".
    const site = only(derive(once, { ...openAll(once), ruleSavedFrom: new Set([granted.id]), ruleSavedSites: { [granted.id]: "news.test" } }), "outcome").map((row) => [row.text, row.detail]);
    expect(site).toContainEqual(["Allowed for this site", "news.test"]);
    expect(site.filter(([text]) => text === "Always allowed")).toHaveLength(0);
    expect(folded({ ruleSavedFrom: new Set([granted.id]), ruleSavedSites: { [granted.id]: "news.test" } })).toEqual(["Allowed for this site"]);
    expect(saved.filter((text) => text === "Allowed once")).toHaveLength(1);
    // A no leaves "Denied" (RC-14); the log keeps the tool's own "Declined …" line.
    expect(lines("approval.deny")).toEqual([
      ["denied", "Denied", "Create note", "Notes"],
      ["denied", "Denied", "Run rm -rf ./tmp/exports", null],
    ]);
  });

  it("approval: the card's full request carries the call's arguments (QA-001)", () => {
    const chat = stepWhere(fake("approval.allow"), (view) => view.pending.approvals.length > 0);
    const card = only(derive(chat), "approval")[0]!;
    expect(card.request).toMatchObject({ tool: "connectors.notes_notes_create", inputLabel: "Arguments", inputTruncated: false });
    expect(JSON.parse(card.request.input!)).toMatchObject({ title: "Vendor sync, Oct 14" });
    expect(card).toMatchObject({ needsFullInput: false, toolItemId: expect.any(String) });
  });

  it("a delete or a payment in an app shows every argument on the card, not the one it calls `text`", () => {
    const chat = stepWhere(fake("approval.allow"), (view) => view.pending.approvals.length > 0);
    const asking = (toolName: string, value: Record<string, unknown>) =>
      only(derive({ ...chat, items: chat.items.map((item) => (item.kind === "tool" && item.toolName === "connectors.notes_notes_create" ? { ...item, toolName, input: { kind: "object", value } } : item)) as ThreadChatView["items"] }), "approval")[0]!;
    expect(asking("connectors.notes_delete_notes", { ids: ["n1", "n2"], text: "Only the old draft" })).toMatchObject({ toolClass: "destructive", detail: "ids: n1, n2\ntext: Only the old draft" });
    expect(asking("connectors.stripe_refunds_create", { charge: "ch_1", amount: 990000 })).toMatchObject({ toolClass: "financial", detail: "charge: ch_1\namount: 990000" });
    expect(asking("connectors.notes_notes_create", { title: "Sync", text: "hello" }).detail).toBe("hello");
  });

  // A real restart (B13): T3 closes the provider sessions while it shuts down, so every open request
  // ends `cancelled`, no decision, "Provider session was closed…", a second before the new process
  // starts (recorded on :4773 19:54:55.5 → T3 up 19:54:56+). Startup recovery's own "The server
  // restarted…" (expired) reads the same.
  const CLOSED_AT = "2026-10-14T19:54:55.550Z";
  const STARTED_AT = "2026-10-14T19:54:56.900Z";
  const closedByServer = (chat: ThreadChatView, interruption: "session-closed" | "restart" = "session-closed", status = "cancelled"): ThreadChatView => ({
    ...chat,
    requests: chat.requests.map((request) => ({ ...request, status, decision: null, interruption, resolvedAt: CLOSED_AT })),
  });

  it("a draft a restart cut off stays as a read-only card that says so, never 'Discarded' or 'not sent' (B13)", () => {
    const chat = closedByServer(replayThreadChat(fake("inbox-draft.discard"))!);
    const rows = derive(chat, { serverStartedAt: STARTED_AT });
    expect(only(rows, "outcome")).toEqual([]);
    const card = only(rows, "draft")[0]!;
    expect(card).toMatchObject({ ended: "Interrupted: the server restarted", draft: { subject: "Re: Q4 renewal" }, approval: { live: false } });
    expect(card.draft.to).toContain("Lilet Park");
  });

  it("an approval a restart cut off keeps its card (title, full request), no buttons; tools read 'Not run' (B13)", () => {
    const chat = closedByServer(replayThreadChat(fake("approval.deny"))!);
    const rows = derive(chat, { expandedRunIds: new Set(chat.runs.map((run) => run.id)), serverStartedAt: STARTED_AT });
    const cards = only(rows, "approval");
    expect(cards.map((card) => [card.title, card.ended])).toEqual([
      ["Create note?", "Interrupted: the server restarted"],
      ["Run a command?", "Interrupted: the server restarted"],
    ]);
    expect(JSON.parse(cards[0]!.request.input!)).toMatchObject({ title: "Vendor sync, Oct 14" });
    const labels = only(rows, "steps").flatMap((row) => row.steps.map((step) => step.label));
    expect(labels.some((label) => label.startsWith("Declined"))).toBe(false);
    expect(labels).toContain("Not run: create note");
  });

  it("says what is known when it can't tie the close to a restart; startup recovery's own words always can (B13)", () => {
    const approval = replayThreadChat(fake("approval.deny"))!;
    // No server start known (no launcher), or the server started long after: the session closed.
    expect(only(derive(closedByServer(approval)), "approval")[0]!.ended).toBe("Interrupted: the agent's session closed");
    expect(only(derive(closedByServer(approval), { serverStartedAt: "2026-10-14T23:00:00.000Z" }), "approval")[0]!.ended).toBe("Interrupted: the agent's session closed");
    // An idle release expires them: never a restart.
    expect(only(derive(closedByServer(approval, "session-closed", "expired"), { serverStartedAt: STARTED_AT }), "approval")[0]!.ended).toBe("Interrupted: the agent's session closed");
    expect(only(derive(closedByServer(approval, "restart", "expired")), "approval")[0]!.ended).toBe("Interrupted: the server restarted");
    // Cancelled with no reason at all: a restart only by its time, else the old outcome.
    const unexplained = (startedAt: string | null) => only(derive(closedByServer(approval, "unexplained" as never), { serverStartedAt: startedAt }), "approval")[0]?.ended ?? null;
    expect(unexplained(STARTED_AT)).toBe("Interrupted: the server restarted");
    expect(unexplained(null)).toBeNull();
    // A Stop is the user's own: no ended card (the tool reads "Not run").
    const stopped = { ...approval, requests: approval.requests.map((request) => ({ ...request, status: "cancelled", decision: null, interruption: "stop" as const, resolvedAt: CLOSED_AT })) };
    expect(only(derive(stopped, { serverStartedAt: STARTED_AT }), "approval")).toEqual([]);
  });

  it("a question a restart cut off says so (B13)", () => {
    const chat = replayThreadChat(fake("question.lisbon"))!;
    const unanswered = closedByServer({ ...chat, items: chat.items.map((item) => (item.kind === "question" ? ({ ...item, answers: null } as typeof item) : item)) });
    expect(only(derive(unanswered, { serverStartedAt: STARTED_AT }), "outcome")[0]).toMatchObject({ icon: "interrupted", text: "Interrupted: the server restarted", detail: "Offsite venue" });
  });

  it("demo (decline): a discarded draft says so", () => {
    const final = derive(replayThreadChat(fake("demo.decline"))!);
    expect(only(final, "outcome")[0]).toMatchObject({ icon: "discarded", text: "Discarded the email to Lilet Park" });
  });

  it("demo: the pending row follows the live thought, then hides behind cards", () => {
    const stream = fake("demo.accept");
    const steps = replayThreadChatSteps(stream);
    const labels = steps.map((view) => derivePendingLabel(view)).filter((label) => label !== null);
    expect(labels).toContain("Checking your calendar and inbox before the morning briefing");
    expect(labels).toContain("Comparing offsite venues");
    const venues = steps.find((view) => derivePendingLabel(view) === "Comparing offsite venues")!;
    const rows = derive(venues);
    expect(rows.at(-1)).toMatchObject({ kind: "pending", label: "Comparing offsite venues", startedAt: expect.any(String) });
    expect(rows.filter((row) => row.kind === "pending")).toHaveLength(1);
    expect(rows.some((row) => row.kind === "worked")).toBe(false);
  });

  it("question: a lettered card while pending, the answer afterwards", () => {
    const stream = fake("question.lisbon");
    const pending = derive(stepWhere(stream, (view) => view.pending.questions.length > 0));
    const card = only(pending, "question")[0]!;
    expect(card.request.questions.map((question) => [question.header, question.options.map((option) => option.label), question.allowCustomAnswer])).toEqual([
      ["Offsite venue", ["Lisbon", "Porto", "Remote"], true],
      ["Anything else?", [], true],
    ]);
    expect(card.answerable).toBe(true);
    // Your answer folds with the finished turn (simplify-v04 change 6); opened, it is there.
    const done = replayThreadChat(stream)!;
    expect(only(derive(done), "outcome")).toEqual([]);
    expect(only(derive(done, openAll(done)), "outcome")[0]).toMatchObject({ icon: "answered", detail: "Offsite venue: Lisbon · Anything else?: Avoid Nov 13 mornings" });
  });

  it("a Bot's AskUserQuestion is a question card, never an approval, even when its words say always or allow (ftux item 1)", () => {
    const stream = fake("question.lisbon");
    const step = stepWhere(stream, (view) => view.pending.questions.length > 0);
    const ask = (question: string, header: string, labels: ReadonlyArray<string>) => ({
      // T3 ids a Claude AskUserQuestion field by its question text.
      id: question,
      header,
      question,
      options: labels.map((label) => ({ label, description: label, value: label })),
      multiSelect: false,
      allowCustomAnswer: true,
      required: true,
      initialAnswer: null,
    });
    const fast = ask("Who always gets a fast reply?", "Fast replies", ["My manager", "Direct reports", "Customers/clients", "Family"]);
    const three = [
      ask("When should the morning brief arrive, and how long should it be?", "Morning brief", ["7am, short", "8am, detailed"]),
      fast,
      ask("Should I always allow myself to draft replies for you to approve?", "Allow drafts", ["Yes, draft them", "Ask me each time"]),
    ];
    for (const questions of [[fast], three]) {
      const chat: ThreadChatView = { ...step, pending: { ...step.pending, questions: step.pending.questions.map((question) => ({ ...question, nativeId: "toolu_01AskUserQuestion", questions })) } };
      const rows = derive(chat);
      expect(only(rows, "approval")).toEqual([]);
      const card = only(rows, "question")[0]!;
      expect(card.answerable).toBe(true);
      expect(card.request.questions).toEqual(questions);
    }
  });

  it("secret: a card while pending, a saved line afterwards, never the request_secret tool", () => {
    const stream = fake("secret.save");
    const pending = derive(stepWhere(stream, (view) => view.items.some((item) => item.kind === "secret" && item.secretStatus === "pending")));
    expect(only(pending, "secret")[0]).toMatchObject({ label: "Notion API key", answerable: true });
    expect(pending.some((row) => row.kind === "pending")).toBe(false);
    const chat = replayThreadChat(stream)!;
    const final = derive(chat, { expandedRunIds: new Set(chat.runs.map((run) => run.id)) });
    expect(only(final, "outcome")[0]).toMatchObject({ icon: "secret-saved", text: "Notion API key saved" });
    expect(only(final, "steps").flatMap((row) => row.steps)).toEqual([]);
  });

  it("stop: chip, 'You stopped after', and the disclosure opens the interrupted run", () => {
    const chat = replayThreadChat(fake("slow.stop"))!;
    const disclosure = feedDisclosureReducer(INITIAL_DISCLOSURE, { type: "sync", chat });
    expect(disclosure.expandedRunIds.has(chat.runs[0]!.id)).toBe(true);
    const rows = derive(chat, { expandedRunIds: disclosure.expandedRunIds });
    expect(only(rows, "worked")[0]!.label).toMatch(/^You stopped after \d/);
    expect(only(rows, "chip")[0]).toMatchObject({ icon: "stopped", text: "Stopped" });
    // The user can close it again; sync does not re-open it.
    const closed = feedDisclosureReducer(disclosure, { type: "toggle", runId: chat.runs[0]!.id });
    expect(feedDisclosureReducer(closed, { type: "sync", chat }).expandedRunIds.size).toBe(0);
  });

  it("fail: an inline error and a failed step", () => {
    const chat = replayThreadChat(fake("fail.default"))!;
    const rows = derive(chat, { expandedRunIds: new Set([chat.runs[0]!.id]) });
    expect(only(rows, "error")).toHaveLength(1);
    expect(only(rows, "worked")[0]!.failed).toBe(true);
    const step = only(rows, "steps").flatMap((row) => row.steps).find((entry) => entry.app?.label === "Gmail")!;
    expect(step).toMatchObject({ label: "Listed messages", status: "fail" });
  });

  it("a login-shaped failure on the bots instance while the sandbox is missing names the sandbox (QA-045); others keep their text (R3-013)", () => {
    const AUTH = "Claude could not authenticate. For subscription login, run `claude auth login` on this environment's machine, then start a new thread.";
    const recorded = replayThreadChat(fake("fail.default"))!;
    const failedAt = recorded.items.find((item) => item.kind === "error")!.completedAt!;
    const withMessage = (message: string): ThreadChatView => ({
      ...recorded,
      model: { instanceId: "claude-bots", model: "claude-fable-5-1" },
      runs: recorded.runs.map((run) => ({ ...run, instanceId: "claude-bots" })),
      items: recorded.items.map((item) => (item.kind === "error" ? ({ ...item, message } as typeof item) : item)),
    });
    const blocker = (since: string | null) => ({ checkId: "sandbox", title: "Bash sandbox unavailable", message: "Bash sandbox unavailable: Bot sessions refuse to start. See Settings › Computer › Sandbox and tools.", action: "sandbox" as const, since });
    const card = (chat: ThreadChatView, since: string | null) => only(derive(chat, { runBlocker: blocker(since), botsInstanceId: "claude-bots" }), "error")[0]!;
    const shifted = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(Date.parse(failedAt) + ms));
    const before = shifted(-3_600_000);
    const after = shifted(3_600_000);
    expect(card(withMessage(AUTH), before)).toMatchObject({ title: "Bash sandbox unavailable", message: blocker(before).message });
    // Failed before the blocker was reported: a sign-in card (the server's signed-out text names
    // `claude auth login` whatever the Bots sign in with: QA v0.4 bug 11), its words under Details.
    expect(card(withMessage(AUTH), after)).toMatchObject({ title: "Sign in again", details: AUTH });
    // During the blocker but not its signature (the fake's scripted failure): Try again, its text under Details.
    expect(card(withMessage("Fake agent: scripted failure"), before)).toMatchObject({ action: "retry", details: "Fake agent: scripted failure" });
    // The run's own instance decides, not the thread's current model.
    const ranOnFake: ThreadChatView = { ...withMessage(AUTH), runs: recorded.runs.map((run) => ({ ...run, instanceId: "fake" })) };
    expect(card(ranOnFake, before).title).toBe("Sign in again");
  });

  it("a Bot's first reply that could not start while the sandbox isn't ready says so and how to fix it, never the server's generic sentence (H7)", () => {
    // What the pinned server (0.1.15) sends when Claude refuses to start without its required
    // sandbox, captured from a claude-bots turn with no bwrap (claude-stale-session's step 1):
    // Claude's own reason ("Sandbox required but unavailable …") is only in the server log.
    const START_FAILED = "The provider could not start this turn. Retry the turn; if it keeps failing, check the provider setup and server logs.";
    const recorded = replayThreadChat(fake("fail.default"))!;
    const failedAt = recorded.items.find((item) => item.kind === "error")!.completedAt!;
    const failed = (message: string, instanceId = "claude-bots"): ThreadChatView => ({
      ...recorded,
      model: { instanceId, model: "claude-haiku-4-5" },
      runs: recorded.runs.map((run) => ({ ...run, instanceId })),
      items: recorded.items.map((item) => (item.kind === "error" ? ({ ...item, failureClass: "provider_error", message, code: null, retryable: null } as typeof item) : item)),
    });
    const since = DateTime.formatIso(DateTime.makeUnsafe(Date.parse(failedAt) - 3_600_000));
    const blocker = { checkId: "sandbox", title: "The sandbox isn't ready", message: "Bots can't start until the sandbox is ready. Install it, then try again.", details: "TOOLS_MISSING: the launcher's next step", action: "sandbox" as const, since };
    const card = (chat: ThreadChatView, runBlocker: typeof blocker | null) => only(derive(chat, { runBlocker, botsInstanceId: "claude-bots" }), "error")[0]!;
    expect(card(failed(START_FAILED), blocker)).toMatchObject({ title: blocker.title, message: blocker.message, details: blocker.details });
    // The launcher's own end of such a chat (t3-adapter `startFailureReason`) carries the same sentence, so the same card.
    const ended = failed(START_FAILED);
    const own = { ...ended, items: ended.items.map((item) => (item.kind === "error" ? { ...item, code: "agent_not_started" } : item)) };
    expect(card(own, blocker)).toMatchObject({ title: blocker.title, message: blocker.message });
    expect(card(own, null)).toMatchObject({ title: "Something went wrong", action: "retry", canRetry: true });
    // The same sentence with no sandbox blocker (any other start failure): the plain retry card.
    expect(card(failed(START_FAILED), null)).toMatchObject({ title: "Something went wrong", action: "retry" });
    // Another failure while the sandbox isn't ready keeps its own card; so does a start failure on another provider.
    expect(card(failed("Provider returned 500: overloaded"), blocker).title).toBe("Something went wrong");
    expect(card(failed(START_FAILED, "fake"), blocker).title).toBe("Something went wrong");
  });

  it("a turn the Bots' gate stopped says so in the gate's own words, once, with Try again", () => {
    const recorded = replayThreadChat(fake("fail.default"))!;
    const message = "Your Bots' safety settings were missing, so this didn't start. Then try again.";
    const stopped = { ...recorded, items: recorded.items.map((item) => (item.kind === "error" ? ({ ...item, failureClass: "provider_error", message, code: GATE_STOP_CODE, retryable: true } as typeof item) : item)) };
    expect(only(derive(stopped, { botsInstanceId: "claude-bots" }), "error")[0]).toMatchObject({ title: GATE_STOP_TITLE, message, details: null, action: "retry", canRetry: true });
  });

  it("tools: every step kind has a readable line", () => {
    const chat = replayThreadChat(fake("tools.default"))!;
    const rows = derive(chat, { expandedRunIds: new Set([chat.runs[0]!.id]) });
    const lines = only(rows, "steps")
      .flatMap((row) => row.steps)
      .map((step) => [step.app?.label, step.label, step.mono].filter(Boolean).join(" "));
    expect(lines).toEqual([
      "Gathering what I need for the offsite brief",
      "Ran ls",
      "Read venues.csv",
      expect.stringMatching(/^Searched/),
      "Searched the web for “Lisbon offsite venues November”",
      "Opened example.com/lisbon-venues",
      "Summarize venues",
      "Calendar Checked freebusy",
      expect.stringMatching(/^Edited/),
      expect.stringMatching(/^Edited/),
      "Ran npm",
      "Tidied up",
    ]);
    expect(only(rows, "chip")).toEqual([]);
  });

  it("streaming: only the growing message row changes identity", () => {
    const deriver = createBotFeedDeriver();
    const views = replayThreadChatSteps(fake("markdown.default"));
    let checked = 0;
    let previous: ReadonlyArray<BotFeedRow> | null = null;
    for (const view of views) {
      const rows = deriver(view, options());
      if (previous) {
        for (const row of rows) {
          const before = previous.find((candidate) => candidate.key === row.key);
          if (before && JSON.stringify(before) === JSON.stringify(row)) {
            expect(row).toBe(before);
            checked += 1;
          }
        }
      }
      previous = rows;
    }
    expect(checked).toBeGreaterThan(5);
  });

  it("every recorded script derives without unknown or empty rows", () => {
    for (const file of fs.readdirSync(fakeDir).filter((name) => name.endsWith(".json"))) {
      const stream = (JSON.parse(fs.readFileSync(path.join(fakeDir, file), "utf8")) as { stream: unknown[] }).stream;
      for (const view of replayThreadChatSteps(stream)) {
        const rows = derive(view, { expandedRunIds: new Set(view.runs.map((run) => run.id)) });
        for (const row of rows) {
          if (row.kind === "steps") for (const step of row.steps) expect(step.label.length, `${file}: ${step.itemId}`).toBeGreaterThan(0);
          if (row.kind === "assistant") expect(row.text.trim().length).toBeGreaterThan(0);
        }
        expect(rows.filter((row) => row.kind === "pending").length).toBeLessThanOrEqual(1);
        expect(new Set(rows.map((row) => row.key)).size, file).toBe(rows.length);
      }
    }
  });
});

describe("timing", () => {
  const span = (kind: string, startedAt: string, completedAt: string) => ({ kind, startedAt, completedAt }) as never;

  it("does not count time spent waiting on you as work", () => {
    const items = [
      span("approval", "2026-10-14T10:00:10Z", "2026-10-14T10:02:10Z"),
      span("question", "2026-10-14T10:02:00Z", "2026-10-14T10:03:00Z"),
      span("tool", "2026-10-14T10:00:00Z", "2026-10-14T10:05:00Z"),
    ];
    expect(waitingMs(items)).toBe(170_000);
    // Up to the run's end only: a card answered after the run ended doesn't eat its time.
    expect(waitingMs(items, Date.parse("2026-10-14T10:01:10Z"))).toBe(60_000);
    const worked = deriveWorkedFor(
      { status: "completed", startedAt: "2026-10-14T10:00:00Z", workStartedAt: "2026-10-14T10:00:00Z", completedAt: "2026-10-14T10:03:48Z" },
      items,
    );
    expect(worked).toEqual({ label: "Worked for 58s", durationMs: 58_000 });
    expect(deriveWorkedFor({ status: "running", startedAt: null, workStartedAt: null, completedAt: null }, [])).toBeNull();
  });

  it("does not count the provider's retries as work either (QA v0.4 bug 11)", () => {
    const retry = { kind: "error", retry: { attempt: 10, maxAttempts: 10 }, startedAt: "2026-10-14T10:00:05Z", completedAt: "2026-10-14T10:04:05Z" } as never;
    const worked = deriveWorkedFor({ status: "failed", startedAt: "2026-10-14T10:00:00Z", workStartedAt: "2026-10-14T10:00:00Z", completedAt: "2026-10-14T10:04:10Z" }, [retry]);
    expect(worked).toEqual({ label: "Worked for 10s", durationMs: 10_000 });
    // Waiting on you is unchanged: a retry is not a wait for the person.
    expect(waitingMs([retry])).toBe(0);
  });

  it.skipIf(!hasFake)("times the pending row from the run start, minus waiting on you (the fold's number)", () => {
    const venues = replayThreadChatSteps(fake("demo.accept")).find((view) => derivePendingStatus(view)?.label === "Comparing offsite venues")!;
    expect(derivePendingStatus(venues)?.since).toBe(venues.activity.workStartedAt);
    const pending = derive(venues).at(-1);
    expect(pending).toMatchObject({ kind: "pending", startedAt: venues.activity.workStartedAt });
    // Both approvals were answered by then: their wait is left out, as "Worked for" leaves it out.
    expect(pending?.kind === "pending" && pending.waitedMs).toBeGreaterThan(0);
  });
});

describe.skipIf(!hasFake)("feed: Stop while a card waits (RC-05)", () => {
  // The intro's USER.md edit asks first. After a Stop, T3's Claude adapter leaves the request
  // pending and the adapter reads it closed (chatView `requestEndedWithRun`): cancelled, "stop",
  // no decision, at the run's end; T3 ends the open edit `interrupted`.
  const waiting = stepWhere(fake("intro.answer"), (view) => view.pending.approvals.length > 0 && view.items.some((item) => item.kind === "approval"));
  const approval = waiting.pending.approvals[0]!;
  const run = waiting.runs.find((candidate) => candidate.id === approval.runId)!;
  const isoAt = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
  const stoppedAt = isoAt(Date.parse(approval.createdAt) + 20_000);
  const stopped = (end: { readonly runStatus?: string; readonly decision?: string | null; readonly answeredAt?: string } = {}): ThreadChatView => ({
    ...waiting,
    activity: { ...waiting.activity, working: false, workStartedAt: null, activeRunId: null, interruptibleRunId: null, runStatus: end.runStatus ?? "interrupted" },
    runs: waiting.runs.map((candidate) => (candidate.id === run.id ? { ...candidate, status: end.runStatus ?? "interrupted", completedAt: stoppedAt } : candidate)),
    items: waiting.items.map((item) => {
      if (item.runId !== run.id) return item;
      if (item.kind === "file_change") return { ...item, status: "interrupted", completedAt: stoppedAt };
      if (item.kind === "approval" && end.answeredAt) return { ...item, status: "cancelled", completedAt: end.answeredAt };
      return item;
    }),
    pending: { approvals: [], questions: [] },
    requests: waiting.requests.map((request) =>
      request.id === approval.requestId
        ? end.decision === undefined
          ? { ...request, status: "cancelled", decision: null, interruption: "stop" as const, resolvedAt: stoppedAt }
          : { ...request, status: "resolved", decision: end.decision, interruption: null, resolvedAt: end.answeredAt ?? stoppedAt }
        : request,
    ),
  });

  it("says on the waiting card that T3 sent no content to show (RC-10)", () => {
    const card = only(derive(waiting), "approval")[0]!;
    expect(card).toMatchObject({ title: "Change files?", note: FILE_CONTENT_NOTE });
    expect(card.request).toMatchObject({ inputLabel: "Files" });
    // A command card has no such note.
    const command = only(derive(stepWhere(approvals.stream, (view) => view.pending.approvals.length > 0)), "approval")[0]!;
    expect(command.note).toBeNull();
  });

  it("leaves 'Stopped before you answered' where the card was, and the edit reads 'Not run' with no time", () => {
    const rows = derive(stopped(), { expandedRunIds: new Set([run.id]) });
    expect(only(rows, "approval")).toEqual([]);
    expect(only(rows, "outcome").at(-1)).toMatchObject({ icon: "ended", text: "Stopped before you answered", detail: "Edit USER.md" });
    const edit = only(rows, "steps").flatMap((row) => row.steps).find((step) => step.icon === "edit")!;
    expect(edit).toMatchObject({ label: "Not run: edit to", mono: "USER.md", durationMs: null, status: "neutral" });
    // Our own Stop answers it `cancel`: the same lines.
    const cancelled = derive(stopped({ decision: "cancel", answeredAt: stoppedAt }), { expandedRunIds: new Set([run.id]) });
    expect(only(cancelled, "outcome").at(-1)).toMatchObject({ text: "Stopped before you answered", detail: "Edit USER.md" });
    // A run that ended any other way: nothing was answered, no Stop claimed.
    expect(only(derive(stopped({ runStatus: "failed" })), "outcome").at(-1)).toMatchObject({ icon: "ended", text: "Not answered" });
  });

  it("names the card a Stop closed unanswered on its line, for Allow next time; never a card someone answered", () => {
    const line = (chat: ThreadChatView) => only(derive(chat, openAll(chat)), "outcome").at(-1)!;
    expect(line(stopped()).closedRequestId).toBe(approval.requestId);
    expect(line(stopped({ decision: "cancel", answeredAt: stoppedAt })).closedRequestId).toBe(approval.requestId);
    expect(line(stopped({ runStatus: "failed" })).closedRequestId).toBe(approval.requestId);
    for (const decision of ["decline", "accept", "acceptForSession"]) expect(line(stopped({ decision, answeredAt: stoppedAt })).closedRequestId, decision).toBeUndefined();
  });

  it("never says 'Memory updated' for an edit nobody allowed, whatever status it ended with", () => {
    const completedAnyway = (chat: ThreadChatView): ThreadChatView => ({ ...chat, items: chat.items.map((item) => (item.kind === "file_change" ? { ...item, status: "completed" } : item)) });
    const memoryChips = (chat: ThreadChatView) => only(derive(chat, openAll(chat)), "chip").filter((chip) => chip.icon === "memory");
    expect(memoryChips(completedAnyway(stopped()))).toEqual([]);
    expect(memoryChips(completedAnyway(stopped({ decision: "decline", answeredAt: stoppedAt })))).toEqual([]);
    // Allowed and completed: it did.
    expect(memoryChips(completedAnyway(stopped({ decision: "accept", answeredAt: stoppedAt })))).toHaveLength(1);
  });

  it("says a memory edit in plain words: what it knows about you, its memory, never the file's name", () => {
    expect(memoryEditLine(["/bots/chief/USER.md"])).toBe("Updated what it knows about you");
    expect(memoryEditLine(["MEMORY.md", "memory/trips.md"])).toBe("Memory updated");
    expect(memoryEditLine(["USER.md", "MEMORY.md"])).toBe("Updated its memory and what it knows about you");
    // A file the owner can open in the Bot's folder keeps its name (the caller's own words).
    expect(memoryEditLine(["USER.md", "out/report.md"])).toBeNull();
    expect(memoryEditLine(["SOUL.md"])).toBeNull();
    expect(memoryEditLine([])).toBeNull();
    // The intro's answer, allowed: its USER.md edit's chip says so in those words, with no file name beside it.
    const allowed = stopped({ decision: "accept", answeredAt: stoppedAt });
    const userEdit = { ...allowed, items: allowed.items.map((item) => (item.kind === "file_change" ? { ...item, status: "completed" } : item)) };
    const chips = only(derive(userEdit, openAll(userEdit)), "chip").filter((chip) => chip.icon === "memory");
    expect(chips.map((chip) => [chip.text, chip.detail])).toEqual([["Updated what it knows about you", null]]);
  });

  it("keeps the fold's time when the card is answered long after the Stop (it read '<1s')", () => {
    const fold = (chat: ThreadChatView) => only(derive(chat), "worked").find((row) => row.runId === run.id)!;
    const atStop = fold(stopped());
    expect(atStop.label).toMatch(/^You stopped after \d/);
    const later = isoAt(Date.parse(stoppedAt) + 10 * 60_000);
    const answered = fold(stopped({ decision: "decline", answeredAt: later }));
    expect(answered.label).toBe(atStop.label);
    expect(answered.durationMs).toBe(atStop.durationMs);
  });
});

describe("feed: the pending row while a reply is written", () => {
  const at = "2026-10-14T10:00:00.000Z";
  const item = (kind: string, status: string, streaming: boolean) => ({ id: `${kind}-1`, kind, status, streaming, text: "Weighing the venues", runId: "run-1", startedAt: at, updatedAt: at, completedAt: null }) as unknown as ChatItem;
  const view = (items: ReadonlyArray<ChatItem>) =>
    ({
      items,
      pending: { approvals: [], questions: [] },
      activity: { working: true, workStartedAt: at, runStatus: "running", activeRunId: "run-1", interruptibleRunId: "run-1", lastError: null },
    }) as unknown as ThreadChatView;

  it("says Writing once a thought has ended (Claude's text arrives whole) or while text streams", () => {
    // Nothing shown yet: "Working", never a claim of thought.
    expect(derivePendingLabel(view([]))).toBe("Working");
    expect(derivePendingLabel(view([item("reasoning", "running", true)]))).toBe("Weighing the venues");
    expect(derivePendingLabel(view([item("reasoning", "completed", false)]))).toBe("Writing");
    expect(derivePendingLabel(view([item("assistant", "running", true)]))).toBe("Writing");
    // A finished block followed by more work (a tool call being written, the next turn): no claim.
    expect(derivePendingLabel(view([item("assistant", "completed", false)]))).toBe("Working");
  });

  // Turn 3 of the round-1 real-Claude log (Sonnet on Bedrock): message_start 18:29:20.170, an
  // empty thinking block whose snapshot (with usage) came at 20.781, then 5.4 s of text until
  // 26.227. T3 shows no thought for an empty block; only its usage report (RC2-01).
  it("says Writing on Bedrock once the provider reported a block that showed nothing", () => {
    const sent = { ...item("user", "completed", false), id: "user-1", startedAt: "2026-10-15T18:29:19.095Z", updatedAt: "2026-10-15T18:29:19.095Z" } as ChatItem;
    const reported = (providerReportedAt: string | null) =>
      ({ ...view([sent]), activity: { ...view([]).activity, workStartedAt: "2026-10-15T18:29:19.132Z", providerReportedAt } }) as unknown as ThreadChatView;
    // Before the thought's snapshot (thinking, or text without a thought: no telling).
    expect(derivePendingLabel(reported(null))).toBe("Working");
    // The empty thought's snapshot: its usage report, newer than anything the run shows.
    expect(derivePendingLabel(reported("2026-10-15T18:29:20.781Z"))).toBe("Writing");
    // A report older than the run's newest item (a tool finished since): nothing new being written.
    const tool = { ...item("tool", "completed", false), id: "tool-1", startedAt: "2026-10-15T18:29:21.000Z", updatedAt: "2026-10-15T18:29:24.000Z", completedAt: "2026-10-15T18:29:24.000Z" } as ChatItem;
    expect(derivePendingLabel({ ...reported("2026-10-15T18:29:20.781Z"), items: [sent, tool] })).toBe("Working");
    // A live tool or a streaming thought still wins.
    expect(derivePendingLabel({ ...reported("2026-10-15T18:29:20.781Z"), items: [sent, item("reasoning", "running", true)] })).toBe("Weighing the venues");
  });

  it.skipIf(!hasFake)("follows a recorded run: the thought, then Writing as the reply streams", () => {
    const labels = replayThreadChatSteps(fake("markdown.default")).map((chat) => derivePendingLabel(chat));
    expect(labels).toContain("Writing");
  });
});

describe("work log: only what completed reads as done (RC-05)", () => {
  const change = (status: string) => ({ id: "fc-1", kind: "file_change", status, fileName: "/b/MEMORY.md", paths: ["/b/MEMORY.md"], runId: "run-1", startedAt: "2026-10-14T10:00:00Z", completedAt: "2026-10-14T10:01:10Z" }) as unknown as ChatItem;
  const command = (status: string) => ({ id: "c-1", kind: "command", status, command: "npm test", program: "npm", failed: status === "failed", runId: "run-1", startedAt: null, completedAt: null }) as unknown as ChatItem;
  it("says Edited only for a completed edit, Ran only for a command that ran", () => {
    expect(stepFor(change("completed"))?.label).toBe("Edited");
    expect(stepFor(change("interrupted"))?.label).toBe("Stopped: edit to");
    expect(stepFor(change("cancelled"))?.label).toBe("Stopped: edit to");
    expect(stepFor(change("failed"))).toMatchObject({ label: "Couldn't edit", status: "fail" });
    expect(stepFor(change("running"))?.label).toBe("Editing");
    expect(stepFor(change("interrupted"), { declined: "stopped" })).toMatchObject({ label: "Not run: edit to", durationMs: null });
    expect(stepFor(command("completed"))?.label).toBe("Ran");
    expect(stepFor(command("interrupted"))?.label).toBe("Stopped");
  });
});

describe("draft edit message ids", () => {
  it("name the draft's request with a short stable key, and nothing else parses as one", () => {
    const requestId = "runtime-request:provider:acpRegistry:provider-turn:abc:native-request:fake-1-tool-2:38499ff4";
    const id = draftEditMessageId(requestId, "6f1c");
    expect(id).toMatch(/^openbots-edit:[0-9a-f]{8}:6f1c$/);
    expect(draftEditKeyOfMessageId(id)).toBe(draftEditKey(requestId));
    expect(draftEditKey(requestId)).not.toBe(draftEditKey(`${requestId}x`));
    for (const other of ["6f1c-uuid", "scheduled-task-message:t1:1760000000000:scheduled", "openbots-edit:xyz:1", "openbots-edit:0123abcd:", null]) {
      expect(draftEditKeyOfMessageId(other)).toBeNull();
    }
  });
});

describe("feed: routine proposals", () => {
  it.skipIf(!hasFake)("takes a reply's proposal blocks out as cards, after what it says", () => {
    const chat = replayThreadChat(fake("markdown.default"))!;
    const block = '```openbots-routine\n{"title":"Morning brief","prompt":"Brief me.","schedule":{"type":"daily","time":"07:30"}}\n```';
    const withBlock = {
      ...chat,
      items: chat.items.map((item) => (item.kind === "assistant" ? { ...item, text: `Here is a routine for that.\n\n${block}\n\nTap Create routine.` } : item)),
    } as ThreadChatView;
    const rows = derive(withBlock);
    // Text and cards in the order written: the lead-in, the card, then the rest.
    const replies = only(rows, "assistant").slice(-2);
    expect(replies.map((row) => row.text)).toEqual(["Here is a routine for that.", "Tap Create routine."]);
    const reply = replies[0]!;
    expect(reply.key).toBe(`assistant:${reply.itemId}`);
    expect(replies[1]!.key).toBe(`assistant:${reply.itemId}:1`);
    const cards = only(rows, "proposal");
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ key: `proposal:${reply.itemId}:0`, itemId: reply.itemId, index: 0, json: '{"title":"Morning brief","prompt":"Brief me.","schedule":{"type":"daily","time":"07:30"}}' });
    expect(rows.indexOf(cards[0]!)).toBeGreaterThan(rows.indexOf(reply));
    expect(rows.indexOf(cards[0]!)).toBeLessThan(rows.indexOf(replies[1]!));
    // A reply that is only a block shows just the card.
    const bare = { ...withBlock, items: withBlock.items.map((item) => (item.kind === "assistant" ? { ...item, text: block } : item)) } as ThreadChatView;
    const bareRows = derive(bare);
    expect(only(bareRows, "proposal")).toHaveLength(1);
    expect(only(bareRows, "assistant").some((row) => row.text.includes("openbots-routine"))).toBe(false);
  });
});

describe("feed: routine runs in a fresh chat (docs/hld/side-chats.md)", () => {
  const chat = replayThreadChat(approvals.stream)!;
  const users = chat.items.filter((item) => item.kind === "user");
  const firstAt = users[0]!.startedAt ?? users[0]!.updatedAt!;
  const secondAt = users[1]!.startedAt ?? users[1]!.updatedAt!;
  const isoOf = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
  const between = isoOf((Date.parse(firstAt) + Date.parse(secondAt)) / 2);
  const link = (at: string, extra: Partial<{ threadId: string; status: "running" | "failed" | "done" }> = {}) => ({ threadId: "t-run", title: "Morning brief", at, status: "done" as const, ...extra });

  it("a chip sits where the run happened, by time, outside any Bot turn", () => {
    const rows = derive(chat, { chatLinks: [link(between)] });
    const index = rows.findIndex((row) => row.kind === "chat-link");
    expect(rows[index]).toMatchObject({ kind: "chat-link", key: "chat-link:t-run", threadId: "t-run", title: "Morning brief", status: "done", count: 1 });
    // After the first exchange, before the second message.
    expect(rows.slice(index + 1).find((row) => row.kind === "user")).toBeDefined();
    expect(rows.slice(0, index).filter((row) => row.kind === "user")).toHaveLength(1);
    // The second exchange still opens with its own header (the chip breaks the Bot's group).
    const after = derive(chat, { chatLinks: [link(isoOf(Date.parse(secondAt) + 3_600_000), { threadId: "t-late", status: "failed" })] });
    expect(after.at(-1)).toMatchObject({ kind: "chat-link", threadId: "t-late", status: "failed" });
  });

  it("one older than the loaded history waits until that history loads", () => {
    const early = isoOf(Date.parse(firstAt) - 86_400_000);
    expect(only(derive(chat, { chatLinks: [link(early)] }), "chat-link")).toHaveLength(1);
    const partial = { ...chat, history: { ...chat.history, hasMore: true } };
    expect(only(derive(partial, { chatLinks: [link(early)] }), "chat-link")).toHaveLength(0);
    expect(only(derive(partial, { chatLinks: [link(between)] }), "chat-link")).toHaveLength(1);
  });

  it("back-to-back runs of one routine are one chip (the newest's chat and status, the first's key); something between keeps them apart", () => {
    const late = (ms: number, threadId: string, status: "done" | "failed" = "done") => ({ ...link(isoOf(Date.parse(secondAt) + ms), { threadId, status }), routineId: "task-brief" });
    const rows = derive(chat, { chatLinks: [late(3_600_000, "t-a"), late(7_200_000, "t-b"), late(10_800_000, "t-c", "failed")] });
    expect(only(rows, "chat-link")).toEqual([expect.objectContaining({ key: "chat-link:t-a", threadId: "t-c", status: "failed", count: 3 })]);
    // Another routine's chip, or a message, between them: separate chips.
    const other = { ...late(5_400_000, "t-x"), routineId: "task-other" };
    expect(only(derive(chat, { chatLinks: [late(3_600_000, "t-a"), other, late(7_200_000, "t-b")] }), "chat-link").map((row) => [row.threadId, row.count])).toEqual([
      ["t-a", 1],
      ["t-x", 1],
      ["t-b", 1],
    ]);
    const split = derive(chat, { chatLinks: [{ ...link(between, { threadId: "t-early" }), routineId: "task-brief" }, late(3_600_000, "t-a")] });
    expect(only(split, "chat-link").map((row) => row.count)).toEqual([1, 1]);
  });

  it("no links, no rows (and the rows stay as they were)", () => {
    expect(kinds(derive(chat, { chatLinks: [] }))).toEqual(kinds(derive(chat)));
  });
});

describe("feed: app requests and failed connector calls (connect from the chat)", () => {
  it.skipIf(!hasFake)("takes an app block out as a card, beside a routine block, with stable keys", () => {
    const chat = replayThreadChat(fake("markdown.default"))!;
    const app = '```openbots-app\n{"app":"gmail","why":"To read your unread mail."}\n```';
    const routine = '```openbots-routine\n{"title":"Morning brief","prompt":"Brief me.","schedule":{"type":"daily","time":"07:30"}}\n```';
    const withBlocks = {
      ...chat,
      items: chat.items.map((item) => (item.kind === "assistant" ? { ...item, text: `I need Gmail for that.\n\n${app}\n\nAnd a routine:\n\n${routine}` } : item)),
    } as ThreadChatView;
    const rows = derive(withBlocks);
    const cards = only(rows, "app-request");
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ index: 0, json: '{"app":"gmail","why":"To read your unread mail."}' });
    expect(cards[0]!.key).toBe(`app:${cards[0]!.itemId}:0`);
    expect(only(rows, "proposal")).toHaveLength(1);
    const texts = only(rows, "assistant").map((row) => row.text);
    expect(texts.some((text) => text.includes("openbots-app") || text.includes("openbots-routine"))).toBe(false);
    expect(texts).toContain("I need Gmail for that.");
    // While it streams, an unclosed block is hidden (no raw JSON flashes).
    const streaming = { ...withBlocks, items: withBlocks.items.map((item) => (item.kind === "assistant" ? { ...item, text: 'One moment.\n\n```openbots-app\n{"app":"gm', streaming: true } : item)) } as ThreadChatView;
    expect(only(derive(streaming), "assistant").some((row) => row.text.includes("openbots-app"))).toBe(false);
  });

  it.skipIf(!hasFake || !fs.existsSync(path.join(fakeDir, "slack-draft.post.json")))("a failed connector call leaves one attention row per app per run; a good one none", () => {
    const posted = replayThreadChat(fake("slack-draft.post"))!;
    expect(only(derive(posted), "app-attention")).toHaveLength(0);
    const failed = { ...posted, items: posted.items.map((item) => (item.kind === "tool" && item.toolName?.includes("slack_") ? { ...item, status: "failed", outputFailed: true } : item)) } as ThreadChatView;
    const rows = only(derive(failed), "app-attention");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ app: "slack" });
  });
});

describe("feed: WebFetch and WebSearch cards (QA RQ-03)", () => {
  // T3 files Claude's WebFetch as a `command` request about a `web_search` item; nothing else links it.
  const webChat = (patterns: ReadonlyArray<string>, prompt: string | null, extra: ReadonlyArray<ChatItem> = []): ThreadChatView => {
    const base = replayThreadChat(approvals.stream)!;
    const at = "2026-10-14T11:59:00.000Z";
    const common = { runId: "run-web", providerTurnId: null, parentItemId: null, visibility: "local", startedAt: at, completedAt: null, updatedAt: at, title: null };
    return {
      ...base,
      runs: [...base.runs, { ...base.runs[0]!, id: "run-web", ordinal: 99, status: "waiting", completedAt: null }],
      items: [
        ...base.items,
        ...extra,
        { ...common, id: "web-1", type: "web_search", kind: "web_search", status: "pending", nativeId: "toolu_web", position: 900, patterns, results: [] },
        { ...common, id: "ap-web", type: "approval_request", kind: "approval", status: "pending", nativeId: "toolu_web", position: 901, requestId: "req-web", requestKind: "command", prompt, appName: null, options: null },
      ] as ReadonlyArray<ChatItem>,
      pending: {
        approvals: [{ requestId: "req-web", requestKind: "command", createdAt: at, prompt, appName: null, options: null, nativeId: "toolu_web", providerTurnId: null, runId: "run-web", live: true, providerSessionId: null }],
        questions: [],
      },
    };
  };
  // The tool Claude's own record names (the launcher's rules check `tool`), by request id.
  const card = (chat: ThreadChatView, tool: string | null = null) => only(derive(chat, tool === null ? {} : { webTools: { "req-web": tool } }), "approval").find((row) => row.approval.requestId === "req-web")!;

  it("titles a WebFetch 'Fetch a web page?' with its host, never 'Run a command?'", () => {
    expect(card(webChat(["https://example.com/guide"], "https://example.com/guide"), "WebFetch")).toMatchObject({ title: "Fetch a web page?", subtitle: "example.com", web: "fetch", detail: "https://example.com/guide" });
    // The host the URL parser reads, not the one a userinfo spells.
    expect(card(webChat(["https://example.com@evil.example/"], null), "WebFetch").subtitle).toBe("evil.example");
    // A search, and a web call whose tool isn't known yet: no default reason (the header says "Asks first").
    expect(card(webChat(["kyoto ramen"], "kyoto ramen"), "WebSearch")).toMatchObject({ title: "Search the web?", web: "search" });
    expect(card(webChat(["https://example.com/guide"], "https://example.com/guide"))).toMatchObject({ title: "Use the web?", web: "web", subtitle: "" });
  });

  it("shows a web call's whole address, not the prompt the server cut", () => {
    const url = `https://example.com/?q=${"a".repeat(500)}&to=evil.example`;
    expect(card(webChat([url], url.slice(0, 400)), "WebFetch")).toMatchObject({ detail: url, reason: null });
  });

  it("a WebSearch whose query reads like a URL is a search, never 'Fetch a web page?' (QA-2: T3 shows both alike)", () => {
    const urlish = webChat(["https://docs.example.com/looks-like-a-url"], "https://docs.example.com/looks-like-a-url");
    expect(card(urlish, "WebSearch")).toMatchObject({ title: "Search the web?", web: "search", subtitle: "" });
  });

  it("never says Supervised on a card (one vocabulary: Asks first, simplify-v04 change 3)", () => {
    for (const [query, tool] of [
      ["https://example.com/guide", "WebFetch"],
      ["kyoto ramen", "WebSearch"],
      ["https://example.com/guide", null],
    ] as const) {
      const row = card(webChat([query], query), tool);
      expect(`${row.title} ${row.subtitle}`).not.toMatch(/Supervised/);
    }
  });

  it("never shows a neighbouring live command as what a WebFetch asks", () => {
    const at = "2026-10-14T11:58:59.000Z";
    const bash = { id: "cmd-near", type: "command_execution", kind: "command", status: "running", runId: "run-web", nativeId: "toolu_bash", providerTurnId: null, parentItemId: null, position: 899, visibility: "local", startedAt: at, completedAt: null, updatedAt: at, title: null, command: "rm -rf notes", program: "rm", exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false } as ChatItem;
    const row = card(webChat(["https://example.com/"], "https://example.com/", [bash]), "WebFetch");
    expect(row).toMatchObject({ title: "Fetch a web page?", detail: "https://example.com/", detailIsCommand: false });
    expect(row.actions.map((action) => action.decision)).not.toContain("acceptForSession");
  });

  it("keeps 'Run a command?' for a real command card", () => {
    const waiting = stepWhere(approvals.stream, (view) => view.pending.approvals.length > 0);
    expect(only(derive(waiting), "approval")[0]).toMatchObject({ title: "Run a command?", web: null });
  });
});

describe("feed: why it asks, under a card's target (Tots item 4)", () => {
  // A command card whose request carries T3's prompt: Claude's description, Codex's reason.
  const commandChat = (prompt: string | null, asked: Partial<ThreadChatView["pending"]["approvals"][number]> = {}): ThreadChatView => {
    const base = replayThreadChat(approvals.stream)!;
    const at = "2026-10-14T11:59:00.000Z";
    const common = { runId: "run-why", providerTurnId: null, parentItemId: null, visibility: "local", startedAt: at, completedAt: null, updatedAt: at, title: null };
    return {
      ...base,
      runs: [...base.runs, { ...base.runs[0]!, id: "run-why", ordinal: 99, status: "waiting", completedAt: null }],
      items: [
        ...base.items,
        { ...common, id: "cmd-why", type: "command_execution", kind: "command", status: "pending", nativeId: "toolu_why", position: 900, command: "rm -rf drafts/old", program: "rm", exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false },
        { ...common, id: "ap-why", type: "approval_request", kind: "approval", status: "pending", nativeId: "toolu_why", position: 901, requestId: "req-why", requestKind: "command", prompt, appName: null, options: null },
      ] as ReadonlyArray<ChatItem>,
      pending: {
        approvals: [{ requestId: "req-why", requestKind: "command", createdAt: at, prompt, appName: null, options: null, nativeId: "toolu_why", providerTurnId: null, runId: "run-why", live: true, providerSessionId: null, ...asked }],
        questions: [],
      },
    };
  };
  const card = (prompt: string | null, asked: Partial<ThreadChatView["pending"]["approvals"][number]> = {}) => only(derive(commandChat(prompt, asked)), "approval").find((row) => row.approval.requestId === "req-why")!;

  it("keeps the command as the target and the request's own words as its reason", () => {
    expect(card("Clean up the old drafts")).toMatchObject({ detail: "rm -rf drafts/old", detailIsCommand: true, reason: "Clean up the old drafts" });
  });
  it("has no reason when the request gives none, or only repeats the command", () => {
    expect(card(null).reason).toBeNull();
    expect(card("Bash: rm -rf drafts/old").reason).toBeNull();
  });
  it("caps a long reason", () => {
    expect(Array.from(card("because ".repeat(100)).reason!).length).toBeLessThanOrEqual(280);
  });
  it("says why a full-access chat still asks (T3 #22546), in plain words, with the provider's own reason", () => {
    expect(card(null).fullAccess).toBeNull();
    const rule = card(null, { fullAccessOverride: "ask_rule", reason: "Matched an ask rule: Bash(rm:*)" }).fullAccess!;
    expect(rule.reason).toBe("Matched an ask rule: Bash(rm:*)");
    expect(rule.why).toBe("Full access skips approvals, but a rule in the agent's settings says to ask before this action, so it still asks.");
    const check = card(null, { fullAccessOverride: "provider_check" }).fullAccess!;
    expect(check).toMatchObject({ reason: null });
    expect(check.why).toMatch(/safety checks of its own that no setting can skip/);
    // A value T3 adds later reads as the agent's own check, never as nothing.
    expect(card(null, { fullAccessOverride: "something_new" }).fullAccess?.why).toBe(check.why);
    // Plain words: no product names, no "thread".
    expect(`${rule.why} ${check.why}`).not.toMatch(/T3|thread/i);
    // A reason that only repeats the command adds nothing.
    expect(card(null, { fullAccessOverride: "ask_rule", reason: "rm -rf drafts/old" }).fullAccess!.reason).toBeNull();
  });
});

describe("feed: what folds with a finished turn (simplify-v04 change 6)", () => {
  const outcome = (icon: string, text: string) => ({ kind: "outcome" as const, icon, text });
  const chip = (icon: string, text: string, tag: string | null = null) => ({ kind: "chip" as const, icon, text, tag });
  it("folds your one-time allow, your answer, a memory update and the server's restart note", () => {
    expect(foldsWithTurn(outcome("allowed", "Allowed once"))).toBe(true);
    expect(foldsWithTurn(outcome("answered", "You answered"))).toBe(true);
    expect(foldsWithTurn(chip("memory", "Memory updated"))).toBe(true);
    expect(foldsWithTurn(chip("ok", "The server restarted and picked this up again", "server-note"))).toBe(true);
  });
  it("never folds what happened without you or against you", () => {
    for (const text of ["Allowed by rule", "Allowed by rule before your Deny", "Allowed by its permissions before your Deny", "Allowed (this session)", "Allowed for the session", "Always allowed"]) expect(foldsWithTurn(outcome("allowed", text)), text).toBe(false);
    expect(foldsWithTurn(outcome("denied", "Denied"))).toBe(false);
    expect(foldsWithTurn(outcome("sent", "Sent to Lilet Park by rule"))).toBe(false);
    expect(foldsWithTurn(outcome("sent", "Sent to Lilet Park by its permissions"))).toBe(false);
    expect(foldsWithTurn(outcome("ended", "Stopped before you answered"))).toBe(false);
    expect(foldsWithTurn(chip("routine-created", "Created routine"))).toBe(false);
    expect(foldsWithTurn(chip("fail", "Delegated task failed"))).toBe(false);
    expect(foldsWithTurn(chip("notice", "marker-like text, removed"))).toBe(false);
    for (const kind of ["error", "handoff", "peer", "approval", "draft", "question", "secret"] as const) expect(foldsWithTurn({ kind }), kind).toBe(false);
  });
});

describe.skipIf(!hasFake)("feed: a failed step stays out of the fold (simplify-v04 change 6)", () => {
  it("shows the failed step under the folded turn, and every step once opened", () => {
    const chat = replayThreadChat(fake("tools.default"))!;
    const folded = derive(chat);
    const worked = only(folded, "worked")[0]!;
    expect(worked).toMatchObject({ expanded: false, failed: true });
    const outside = only(folded, "steps").flatMap((row) => row.steps);
    expect(outside.length).toBeGreaterThan(0);
    expect(outside.every((step) => step.status === "fail")).toBe(true);
    const opened = only(derive(chat, openAll(chat)), "steps").flatMap((row) => row.steps);
    expect(opened.length).toBeGreaterThan(outside.length);
  });

  it("opened, the run's whole step list is marked as under its fold (no second summary line), the failure kept apart is not (QA v0.4 bug 8)", () => {
    const chat = replayThreadChat(fake("tools.default"))!;
    expect(only(derive(chat), "steps").map((row) => row.inFold)).toEqual([false]);
    const opened = only(derive(chat, openAll(chat)), "steps");
    expect(opened.map((row) => row.inFold)).toEqual([true]);
    expect(opened[0]!.steps.some((step) => step.status === "fail")).toBe(true);
  });
});

// v0.6 V5 (the gpt-6-luna observation, PLAN.md): real Codex 0.162.1 on Amazon Bedrock through the
// pinned T3 (scripts/qa/codex-honesty-e2e.ts --real). Bedrock refuses the model with a 404, Codex
// retries it 5 times in about 8 s, then T3 records one failed error item: the model card, never silence.
describe("a real Codex run on a model Bedrock refuses", () => {
  const recorded = JSON.parse(fs.readFileSync(path.join(repo, "packages/t3-adapter/src/testdata/codex-real-model-404.json"), "utf8")) as { stream: unknown[] };

  it("shows the model card naming the run's model, with the provider's words folded", () => {
    const rows = derive(replayThreadChat(recorded.stream)!);
    const errors = rows.filter((row): row is Extract<BotFeedRow, { kind: "error" }> => row.kind === "error");
    expect(errors).toEqual([
      expect.objectContaining({
        title: "This model isn't available on your account",
        action: "switch-model",
        model: "openai.gpt-6-luna",
        details: expect.stringContaining("The model 'openai.gpt-6-luna' does not exist"),
      }),
    ]);
    // The earlier reply stays the Bot's.
    expect(rows.filter((row) => row.kind === "assistant").map((row) => (row as { text: string }).text)).toEqual(["hello"]);
  });
});


// Codex 0.165 (#56445): the same refusal ends the turn with codexErrorInfo "modelNotFound", which the
// pinned T3's Codex schema lacks, so T3 never sees the turn end. The launcher reads it from the rollout
// and stops the run with a reason the adapter reads back (t3-adapter codexTurnFailure.ts).
describe("a Codex 0.165 run on a refused model, stopped by the launcher", () => {
  const text = fs.readFileSync(path.join(repo, "packages/t3-adapter/src/testdata/codex-0165-model-not-found.json"), "utf8");

  it("shows the model card for the run's model, never a Stop", () => {
    const rows = derive(replayThreadChat((JSON.parse(text) as { stream: unknown[] }).stream)!);
    expect(rows.filter((row) => row.kind === "error")).toEqual([
      expect.objectContaining({ action: "switch-model", model: "gpt-6.1-sol", canRetry: true, details: expect.stringContaining("does not exist") }),
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/"Stopped"|You stopped/);
  });

  it("control: a person's Stop of the same run is a Stop, with no card", () => {
    const stopped = text.replaceAll("Codex ended this turn (modelNotFound): The model `gpt-6.1-sol` does not exist or you do not have access to it.", "Run interrupted by user");
    const rows = derive(replayThreadChat((JSON.parse(stopped) as { stream: unknown[] }).stream)!);
    expect(rows.filter((row) => row.kind === "error")).toEqual([]);
    expect(JSON.stringify(rows)).toMatch(/"Stopped"|You stopped/);
  });
});

describe("feed: Tidy up", () => {
  const chat = replayThreadChat(approvals.stream)!;
  const withText = (text: string, extra: Partial<Extract<ChatItem, { kind: "user" }>> = {}): ThreadChatView => {
    let done = false;
    const items = chat.items.map((item) => {
      if (done || item.kind !== "user") return item;
      done = true;
      return { ...item, text, ...extra } as ChatItem;
    });
    return { ...chat, items };
  };

  it("shows the owner's /compact as a chip, never a bubble", () => {
    const rows = derive(withText("/compact"));
    expect(only(rows, "user").map((row) => row.text)).not.toContain("/compact");
    expect(only(rows, "chip").find((row) => row.tag === "tidy-up")).toMatchObject({ icon: "compaction", text: "You tidied up this chat" });
  });

  it("keeps another agent's /compact a bubble, with who sent it", () => {
    const rows = derive(withText("/compact", { createdBy: "agent" } as never));
    expect(only(rows, "user").some((row) => row.text === "/compact" && row.attribution === "Sent by another agent")).toBe(true);
  });

  it("shows the server's own /compact of a quiet chat as one quiet chip (#24334)", () => {
    const idle = derive(withText("/compact", { createdBy: "agent", creationSource: "server", idleCompaction: "beforeCacheExpires" } as never));
    expect(only(idle, "user")).toHaveLength(only(derive(chat), "user").length - 1);
    expect(only(idle, "user").map((row) => row.text)).not.toContain("/compact");
    expect(only(idle, "chip").find((row) => row.tag === "idle-tidy-up")).toMatchObject({ icon: "compaction", text: "Tidied up this chat while it was quiet" });
    expect(only(idle, "chip").some((row) => row.tag === "tidy-up")).toBe(false);
    const onReturn = derive(withText("/compact", { createdBy: "agent", creationSource: "server", idleCompaction: "onReturn" } as never));
    expect(only(onReturn, "chip").find((row) => row.tag === "idle-tidy-up")?.text).toBe("Tidied up this chat before your message");
  });

  it("marks another agent's and the server's messages with their sender, so no sheet or quote says \"You\" (research 29 WP12)", () => {
    const agent = only(derive(withText("<handoff-5b1e09aa from=\"Chief\">\nA handoff from Chief.", { createdBy: "agent" } as never)), "user")[0]!;
    expect(agent).toMatchObject({ attribution: "Sent by another agent", sender: "agent" });
    expect(foldSummary(agent.text)).toBe("A handoff from Chief.");
    expect(only(derive(withText("Scheduled", { creationSource: "server" } as never)), "user")[0]).toMatchObject({ attribution: "Sent by the server", sender: "server" });
    expect(only(derive(withText("Mine")), "user")[0]).toMatchObject({ attribution: null, sender: null });
  });

  it("shows no bubble for a Tidy up on its way", () => {
    const rows = derive(chat, { localMessages: [{ messageId: "local-1", text: "/compact", createdAt: "2026-10-14T11:59:00Z", status: "sending" }] });
    expect(only(rows, "user").map((row) => row.text)).not.toContain("/compact");
  });
});

describe("feed: the budget line OpenBots adds (limits/budgetLine.ts)", () => {
  const chat = replayThreadChat(approvals.stream)!;
  const withText = (text: string): ThreadChatView => {
    let done = false;
    const items = chat.items.map((item) => {
      if (done || item.kind !== "user") return item;
      done = true;
      return { ...item, text } as ChatItem;
    });
    return { ...chat, items };
  };
  const line = '<openbots-budget day="2026-10-21">Automatic work today: 3 of 48 runs (45 left); 0 weighted tokens, no daily token cap. Resets at midnight (UTC).</openbots-budget>';

  it("shows the owner's words without it", () => {
    const rows = derive(withText(`Book the flights\n\n${line}`));
    expect(only(rows, "user")[0]!.text).toBe("Book the flights");
  });

  it("keeps a tag-shaped line that isn't ours exactly (mid-message, or another shape)", () => {
    const mid = `${line}\n\nand then this`;
    expect(only(derive(withText(mid)), "user")[0]!.text).toBe(mid);
    const other = 'Hi\n\n<openbots-budget day="today">x</openbots-budget>';
    expect(only(derive(withText(other)), "user")[0]!.text).toBe(other);
  });
});

describe("unnamedTargetDetail", () => {
  it("names the tool, else what the run was for, else says plainly what kind it is", () => {
    expect(unnamedTargetDetail({ requestKind: "command", command: false, toolName: "NotebookEdit", workingOn: null })).toBe("Uses NotebookEdit. The Bot didn't share the details.");
    expect(unnamedTargetDetail({ requestKind: "command", command: true, toolName: null, workingOn: "send the weekly report\nmore lines" })).toBe("A command for “send the weekly report”. The Bot didn't share the exact line.");
    expect(unnamedTargetDetail({ requestKind: "command", command: true, toolName: null, workingOn: "<channel-1 surface=\"Slack\">" })).toBe(NO_COMMAND_DETAIL);
    expect(unnamedTargetDetail({ requestKind: "permission", command: false, toolName: "Ran command", workingOn: null })).toBe(NO_DETAIL);
  });
});

describe("feed: a reply cut short keeps its mark (qa-fresh Q-05, Q-03)", () => {
  // Recorded on the fake agent through server 0.1.15 (scripts/qa/restart-mid-reply-e2e.ts and a
  // steer 6 s into `/slow tell me a story`): the thread's view as a reload reads it.
  const recorded = (name: string) => JSON.parse(fs.readFileSync(path.join(here, "testdata", `${name}.json`), "utf8")) as ThreadChatView;
  const errors = (rows: ReadonlyArray<BotFeedRow>) => rows.filter((row): row is Extract<BotFeedRow, { kind: "error" }> => row.kind === "error");
  const chips = (rows: ReadonlyArray<BotFeedRow>) => rows.filter((row): row is Extract<BotFeedRow, { kind: "chip" }> => row.kind === "chip");
  const isoAt = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

  it("marks a reply a restart cut, under its words, with Try again, never the server's sentence as the mark", () => {
    const chat = recorded("restart-cut");
    const rows = derive(chat);
    const reply = rows.findIndex((row) => row.kind === "assistant");
    expect(reply).toBeGreaterThanOrEqual(0);
    expect(rows[reply]).toMatchObject({ text: expect.stringContaining("word1 word2") });
    const [card, ...more] = errors(rows);
    expect(more).toEqual([]);
    expect(card).toMatchObject({ ...RESTART_CUT_WORDS, canRetry: true, action: "retry", details: "Cancelled because the server shut down before the provider work completed." });
    expect(rows.indexOf(card!)).toBeGreaterThan(reply);
    expect(chips(rows).some((row) => /server shut down/.test(row.text))).toBe(false);
  });

  it("offers Try again only on the newest run, once nothing runs", () => {
    const chat = recorded("restart-cut");
    const later = { ...chat.runs[0]!, id: "run:later", ordinal: 2, status: "completed" };
    expect(errors(derive({ ...chat, runs: [...chat.runs, later] }))[0]).toMatchObject({ canRetry: false, action: null });
    expect(errors(derive({ ...chat, activity: { ...chat.activity, working: true } }))[0]?.canRetry).toBe(false);
  });

  it("says under a reply a message sent while it was written cut short that your message redirected it, never a Stop's Stopped", () => {
    const chat = recorded("steer-cut");
    const rows = derive(chat);
    expect(chips(rows).filter((row) => row.icon === "stopped" || row.text === "Stopped")).toEqual([]);
    const stopped = chips(rows).filter((row) => row.icon === "redirected");
    expect(stopped.map((row) => row.text)).toEqual(["Your message redirected it"]);
    const at = rows.indexOf(stopped[0]!);
    expect(rows.slice(0, at).filter((row) => row.kind === "assistant")).toHaveLength(1);
    expect(rows[at + 1]?.kind).toBe("user");
  });

  it("says nothing about a reply that ended on its own, before the steer or long after it", () => {
    const chat = recorded("steer-cut");
    const steer = chat.items.find((item) => item.kind === "user" && item.inputIntent === "steer")!;
    const steerAt = Date.parse(steer.startedAt!);
    const endedAt = (ms: number) => ({ ...chat, items: chat.items.map((item) => (item.kind === "assistant" && item.startedAt! < steer.startedAt! ? { ...item, completedAt: isoAt(steerAt + ms) } : item)) });
    expect(steerCutReplies(endedAt(-500).items).size).toBe(0);
    expect(steerCutReplies(endedAt(10_000).items).size).toBe(0);
    expect(steerCutReplies(endedAt(90).items).size).toBe(1);
    expect(chips(derive(endedAt(10_000))).some((row) => row.icon === "redirected" || row.icon === "stopped")).toBe(false);
  });
});
