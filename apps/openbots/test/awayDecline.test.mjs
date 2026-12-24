// "Declined while you were away" (control/awayDecline.mjs, bot-kit routines/away.ts), through the
// saved-rules answerer's watch against a fake T3: a routine's command card is declined at its
// deadline, the run gets the one fixed note once, the audit records both, and the routine's outcome
// names the card; a channel chat's card the same after its surface's idle limit; never an owner's
// chat, never a card the owner holds, never anything but `decline`; a note T3 refuses is recorded
// REDIRECT_NOT_DELIVERED and never sent again.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import * as Bots from "../src/control/bots.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { awayClass, awayDeclinesOf, createAwayDecliner, devAwayWaitMs, REDIRECT_NOT_DELIVERED, routineAwayWaitMs } from "../src/control/awayDecline.mjs";
import { createClaims } from "../src/control/ruleClaims.mjs";
import { createRulesAnswerer } from "../src/control/rulesAnswerer.mjs";
import { updatePermissions } from "../src/control/permissions.mjs";
import { readRuleAudit } from "../src/control/rules.mjs";
import { writeChannelsJson } from "../src/channels/config.mjs";
import { writeLimitsConfig } from "../src/limits/store.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { until } from "./until.mjs";

const away = await import("../../../packages/bot-kit/src/routines/away.ts");
const { routineRunOutcomes } = await import("../../../packages/bot-kit/src/routines/runs.ts");

const here = path.dirname(fileURLToPath(import.meta.url));
const roots = [];
after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function machine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-away-")));
  roots.push(root);
  const state = path.join(root, "home", "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  const paths = controlPaths(layout, { home: path.join(root, "home") });
  const folder = path.join(layout.projectsDir, "scout");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "bot.json"), "{}");
  const T = "2026-10-16T07:30:00Z";
  Bots.putBotState(paths, "scout", {
    stateVersion: 1,
    slug: "scout",
    environmentId: "env-1",
    projectId: "project-1",
    workspaceRoot: folder,
    homeThreadId: "thread-1",
    previousThreadIds: [],
    placement: { section: null, pinned: true, hidden: false, label: "Scout" },
    primary: false,
    providerInstanceId: "fake",
    model: null,
    install: { source: { kind: "authored" }, specId: "scout", version: "1.0.0", installedAt: T, baseFiles: {} },
    trust: { origin: "authored" },
    routines: {},
    grants: [],
    generated: {},
    memory: { audiences: {} },
    rooms: [],
    usage: { windowStartedAt: T, runs: 0 },
    createdAt: T,
    updatedAt: T,
  });
  return { root, paths, folder: fs.realpathSync(folder) };
}

/**
 * A chat with one command card (`rm -rf build`) in run-1: a routine's run (`task-1`), or the
 * owner's own turn (`owner: true`). T3's side: `respond` closes the card with its decision,
 * `deliver` adds the note as a user message (or throws, `refuse`).
 */
function fakeT3({ owner = false, threadId = "thread-1", refuse = false, failResponds = 0, feedback = false } = {}) {
  const now = new Date().toISOString();
  const chat = {
    threadId,
    model: { instanceId: "fake", model: "fake" },
    providerSession: { id: "session-1", instanceId: "fake", status: "running" },
    pending: { approvals: [{ requestId: "req-c", requestKind: "command", live: true, providerSessionId: "session-1", nativeId: "call-c", runId: "run-1", createdAt: now, prompt: null, appName: null, options: null, providerTurnId: null, feedback }], questions: [] },
    runs: [{ id: "run-1", ordinal: 1, status: "running", userMessageId: "m1", requestedAt: now, startedAt: now, completedAt: null, workStartedAt: null, queueHeld: false, scheduledTaskId: owner ? null : "task-1" }],
    items: [
      { kind: "user", id: "u-1", messageId: "m1", runId: "run-1", text: owner ? "clean up" : "Nightly clean-up", createdBy: "user", creationSource: owner ? "web" : "server", scheduledTaskId: owner ? null : "task-1", senderThreadId: null },
      { kind: "command", id: "cmd-c", nativeId: "call-c", runId: "run-1", status: "pending", command: "rm -rf build", program: "rm", exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false },
      { kind: "approval", id: "ap-c", requestId: "req-c", nativeId: "call-c", runId: "run-1", status: "pending", requestKind: "command" },
    ],
    requests: [{ id: "req-c", kind: "command", status: "pending", nativeId: "call-c", decision: null }],
    queue: { messages: [] },
  };
  const responds = [];
  const delivers = [];
  const lookups = {
    threadChat: async () => structuredClone(chat),
    respond: async (thread, requestId, decision) => {
      responds.push([thread, requestId, decision]);
      if (failResponds > 0) {
        failResponds -= 1;
        throw new Error("the server is busy");
      }
      chat.pending.approvals = chat.pending.approvals.filter((approval) => approval.requestId !== requestId);
      for (const request of chat.requests) if (request.id === requestId) Object.assign(request, { status: "resolved", decision });
    },
    declineWithFeedback: async (thread, requestId, words) => {
      responds.push([thread, requestId, "decline", words]);
      chat.pending.approvals = chat.pending.approvals.filter((approval) => approval.requestId !== requestId);
      for (const request of chat.requests) if (request.id === requestId) Object.assign(request, { status: "resolved", decision: "decline" });
    },
    deliver: async (input) => {
      delivers.push(input);
      if (refuse) throw new Error("the server refused the message");
      chat.items.push({ kind: "user", id: `u-${input.messageId}`, messageId: input.messageId, runId: "run-1", text: input.text, createdBy: "user", creationSource: "server", scheduledTaskId: null, senderThreadId: null });
    },
    answer: async () => {
      throw new Error("no question is answered here");
    },
    pendingPreview: async () => null,
    runRoutineId: async () => null,
    routines: async () => [],
  };
  return { chat, responds, delivers, lookups };
}

/**
 * The answerer over the fake, the shell naming the card (again with `again`), the waits short. It runs
 * until `done` (what the test expects to happen), or for `settleMs` when nothing should.
 */
async function run(m, t3, { claims = createClaims(), waits = { routine: async () => 60, channel: async () => 60 }, settleMs = 400, done = null, threadId = "thread-1", retryMs = 50, attribution, log = () => {} } = {}) {
  const watch = async (_options, { signal, onOpen, onItem }) => {
    onOpen(t3.lookups);
    const snapshot = { kind: "snapshot", projects: [{ id: "project-1", title: "Scout", workspaceRoot: m.folder }], threads: [{ id: threadId, projectId: "project-1", pendingRuntimeRequest: { id: "req-c", kind: "command_execution_approval" } }] };
    onItem(snapshot);
    await new Promise((resolve) => signal.addEventListener("abort", resolve));
  };
  const answerer = createRulesAnswerer({ paths: m.paths, t3Url: "http://127.0.0.1:4773", session: { token: () => "t", invalidate: () => {} }, claims, watch, log, away: { waits, graceMs: 0, retryMs }, ...(attribution ? { attribution } : {}) });
  answerer.start();
  if (done === null) await new Promise((resolve) => setTimeout(resolve, settleMs));
  else await until("what the run is for", done);
  answerer.stop();
  return answerer.status();
}

/** The card was declined and its note accounted for: the last thing the decliner writes. */
const noted = (m) => () => awayAudit(m).some((entry) => entry.event === "away-note");
const awayAudit = (m) => (readRuleAudit(m.paths, "scout").entries ?? []).filter((entry) => entry.event.startsWith("away-"));

describe("declined while you were away: routine runs", () => {
  it("declines a routine's command card at its deadline, sends the one note once, records both, and the outcome names it", async () => {
    const m = machine();
    const t3 = fakeT3();
    // Not before its deadline.
    await run(m, t3, { waits: { routine: async () => 60_000 }, settleMs: 100 });
    assert.deepEqual(t3.responds, []);
    const status = await run(m, t3, { done: noted(m) });
    assert.deepEqual(t3.responds, [["thread-1", "req-c", "decline"]]);
    assert.equal(t3.delivers.length, 1);
    assert.deepEqual(
      { ...t3.delivers[0] },
      { threadId: "thread-1", messageId: away.awayMessageId("req-c"), commandId: `${away.awayMessageId("req-c")}:note`, text: away.AWAY_REDIRECT_TEXT, intent: "auto" },
    );
    assert.equal(
      away.AWAY_REDIRECT_TEXT,
      "OpenBots declined this because you weren't there to decide. Don't run it again and don't work around the check; use a safer way or skip that step, and carry on.",
    );
    assert.deepEqual(status.away, { declined: 1, notes: 1, undelivered: 0 });
    // The ledger: the decline first (with what it asked), then the note.
    const audit = awayAudit(m);
    assert.deepEqual(
      audit.map((entry) => [entry.event, entry.requestId, entry.class ?? null, entry.what ?? null, entry.delivered ?? null]),
      [
        ["away-declined", "req-c", "routine", "rm -rf build", null],
        ["away-note", "req-c", null, null, true],
      ],
    );
    assert.equal(readRuleAudit(m.paths, "scout").status, "verified");
    // The routine's outcome (the row's marker reads it) names the card, from the chat alone.
    const outcome = routineRunOutcomes(t3.chat).get("task-1");
    assert.equal(outcome.declinedAway, "Declined while you were away: run `rm -rf build` (command)");
    // Once per card: the launcher starting again (a fresh decliner) sees the audit and does nothing.
    t3.chat.pending.approvals.push({ ...t3.chat.pending.approvals[0] ?? {}, requestId: "req-c", requestKind: "command", live: true, runId: "run-1", createdAt: new Date().toISOString() });
    await run(m, t3);
    assert.equal(t3.responds.length, 1);
    assert.equal(t3.delivers.length, 1);
  });

  it("puts the note in the decline itself where the provider takes words with it (T3's feedback, Claude): no second message", async () => {
    const m = machine();
    const t3 = fakeT3({ feedback: true });
    const status = await run(m, t3, { done: noted(m) });
    assert.deepEqual(t3.responds, [["thread-1", "req-c", "decline", away.AWAY_REDIRECT_TEXT]]);
    assert.deepEqual(t3.delivers, [], "no separate note message");
    assert.deepEqual(status.away, { declined: 1, notes: 1, undelivered: 0 });
    assert.deepEqual(
      awayAudit(m).map((entry) => [entry.event, entry.delivered ?? null, entry.via ?? null]),
      [
        ["away-declined", null, null],
        ["away-note", true, "feedback"],
      ],
    );
    assert.equal(readRuleAudit(m.paths, "scout").status, "verified");
  });

  it("records a note T3 refused as REDIRECT_NOT_DELIVERED, tries it once, and the report says so", async () => {
    const m = machine();
    const t3 = fakeT3({ refuse: true });
    const status = await run(m, t3, { done: noted(m) });
    assert.deepEqual(t3.responds, [["thread-1", "req-c", "decline"]]);
    assert.equal(t3.delivers.length, 1);
    assert.deepEqual(status.away, { declined: 1, notes: 0, undelivered: 1 });
    const note = awayAudit(m).find((entry) => entry.event === "away-note");
    assert.deepEqual([note.delivered, note.code, note.error], [false, REDIRECT_NOT_DELIVERED, "the server refused the message"]);
    const ledger = awayDeclinesOf(m.paths, "scout", { threadId: "thread-1" });
    assert.deepEqual(ledger.map((entry) => [entry.requestId, entry.delivered, entry.what]), [["req-c", false, "rm -rf build"]]);
    assert.equal(away.awayDeclinedLine(away.awayDeclines(t3.chat, "run-1", ledger)), "Declined while you were away: run `rm -rf build` (command; the note to carry on wasn't delivered)");
    await run(m, t3);
    assert.equal(t3.delivers.length, 1, "never sent again");
  });

  it("never fires for the owner's own chat (home or side chat), a card the owner holds, or with the wait off", async () => {
    const m = machine();
    const owner = fakeT3({ owner: true });
    await run(m, owner);
    assert.deepEqual([owner.responds, owner.delivers], [[], []]);
    // A routine's card the owner has on screen: they are there.
    const held = fakeT3();
    const claims = createClaims();
    claims.claim("thread-1", "req-c", "user");
    await run(m, held, { claims });
    assert.deepEqual([held.responds, held.delivers], [[], []]);
    // Off (awayDeclineMinutes 0 in the limits config).
    writeLimitsConfig(m.paths, { version: 1, defaults: { runsPerDay: 48, weightedTokensPerDay: null, awayDeclineMinutes: 0 }, bots: {} });
    assert.equal(await routineAwayWaitMs(m.paths), null);
    const off = fakeT3();
    await run(m, off, { waits: null });
    assert.deepEqual([off.responds, off.delivers], [[], []]);
    assert.deepEqual(awayAudit(m), []);
  });

  it("reads the chat of the owner's own card once, and looks again for one that isn't there yet or isn't attributed yet", async () => {
    const reads = (t3) => {
      const count = { chat: 0 };
      const real = t3.lookups.threadChat;
      t3.lookups.threadChat = async (id) => ((count.chat += 1), real(id));
      return count;
    };
    const owner = fakeT3({ owner: true });
    const once = reads(owner);
    const asks = machine();
    // At this level the answerer has nothing to answer and reads no chat: every read is the watcher's.
    await updatePermissions(asks.paths, { bot: "scout", level: "ask" });
    await run(asks, owner, { settleMs: 600 });
    assert.equal(once.chat, 1);
    for (const [why, hide] of [
      ["the card isn't in the chat yet", (chat) => ({ pending: { ...chat.pending, approvals: [] } })],
      ["its run isn't in the chat yet", () => ({ runs: [], items: [] })],
    ]) {
      const m = machine();
      const late = fakeT3();
      const real = late.lookups.threadChat;
      let looks = 0;
      late.lookups.threadChat = async (id) => {
        const chat = await real(id);
        looks += 1;
        return looks === 1 ? { ...chat, ...hide(chat) } : chat;
      };
      await run(m, late, { done: noted(m) });
      assert.deepEqual(late.responds, [["thread-1", "req-c", "decline"]], why);
    }
  });

  it("looks again at a card of a handoff's run: its chat may turn out to be a channel's", async () => {
    const m = machine();
    const t3 = fakeT3({ owner: true, threadId: "chat-slack" });
    // Its channel is written down while the run is attributed: a channel's run reads as a handoff's.
    const attribution = async () => {
      writeChannelsJson(m.paths, ["chats.json"], { slack: { botId: "scout", threadId: "chat-slack", surface: "slack" } });
      return { origin: "handoff", attended: false };
    };
    await run(m, t3, { threadId: "chat-slack", done: noted(m), attribution });
    assert.deepEqual(t3.responds, [["chat-slack", "req-c", "decline"]]);
  });

  it("is done with the owner's own card at once: no wait is looked up and no timer set", async () => {
    const m = machine();
    const t3 = fakeT3({ owner: true });
    const waits = [];
    const timers = [];
    const problems = [];
    const watcher = createAwayDecliner({
      paths: m.paths,
      claims: createClaims(),
      attribution: async () => ({ origin: "owner", attended: true }),
      lookups: () => t3.lookups,
      botOf: () => ({ botId: "scout", identity: Bots.botIdentity(m.paths, "scout") }),
      waits: { routine: async () => (waits.push("routine"), 0), channel: async () => (waits.push("channel"), 0) },
      setTimer: (_go, ms) => timers.push(ms),
      log: (line) => problems.push(line),
    });
    await watcher.consider("thread-1", "req-c");
    watcher.stop();
    assert.deepEqual([waits, timers, problems, t3.responds], [[], [], [], []]);
  });

  it("declines nothing when the card turns out to be the owner's by the time its wait is over", async () => {
    const m = machine();
    const t3 = fakeT3();
    let asked = 0;
    const attribution = async () => ((asked += 1), asked === 1 ? { origin: "routine", attended: true } : { origin: "owner", attended: true });
    await updatePermissions(m.paths, { bot: "scout", level: "ask" });
    const lines = [];
    await run(m, t3, { attribution, settleMs: 500, log: (line) => lines.push(line) });
    assert.equal(asked, 2);
    assert.deepEqual([t3.responds, t3.delivers, lines.filter((line) => line.startsWith("away:"))], [[], [], []]);
  });

  it("a run the note started (a follow-up) is declined too, with no second note", () => {
    const routine = { kind: "routine", followUp: true };
    assert.deepEqual(awayClass({ origin: "unknown", run: { userMessageId: away.awayMessageId("req-c") }, isAwayMessageId: away.isAwayMessageId }), routine);
    assert.equal(awayClass({ origin: "unknown", run: { userMessageId: "m-9" }, isAwayMessageId: away.isAwayMessageId }), null);
    assert.equal(awayClass({ origin: "owner", run: { userMessageId: "m-9" }, isAwayMessageId: away.isAwayMessageId }), null);
    assert.equal(awayClass({ origin: "handoff", run: { userMessageId: "m-9" }, isAwayMessageId: away.isAwayMessageId }), null);
  });
});

describe("declined while you were away: channel chats", () => {
  it("declines a channel chat's card after its surface's idle limit and sends the note once", async () => {
    const m = machine();
    writeChannelsJson(m.paths, ["chats.json"], { slack: { botId: "scout", threadId: "chat-slack", surface: "slack" } });
    // The owner's message from Slack (a server-made message: the ledger calls the run a handoff's).
    const t3 = fakeT3({ owner: true, threadId: "chat-slack" });
    t3.chat.items[0] = { ...t3.chat.items[0], creationSource: "server" };
    let asked = null;
    await run(m, t3, { threadId: "chat-slack", done: noted(m), waits: { routine: async () => 60_000, channel: async (surface) => ((asked = surface), 60) } });
    assert.equal(asked, "slack");
    assert.deepEqual(t3.responds, [["chat-slack", "req-c", "decline"]]);
    assert.equal(t3.delivers.length, 1);
    assert.equal(t3.delivers[0].text, away.AWAY_REDIRECT_TEXT);
    assert.deepEqual(awayDeclinesOf(m.paths, "scout", { threadId: "chat-slack" }).map((entry) => [entry.requestId, entry.kind, entry.delivered]), [["req-c", "command", true]]);
    assert.equal(awayAudit(m)[0].class, "channel");
  });
});

describe("declined while you were away: never accepts", () => {
  it("sends only `decline`, whatever the card, and its source names no other decision", async () => {
    for (const options of [{}, { refuse: true }, { owner: true }]) {
      const m = machine();
      const t3 = fakeT3(options);
      await run(m, t3);
      for (const [, , decision] of t3.responds) assert.equal(decision, "decline", JSON.stringify(options));
    }
    const source = fs.readFileSync(path.join(here, "..", "src", "control", "awayDecline.mjs"), "utf8").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(source, /accept|acceptForSession|"allow"/);
    assert.match(source, /export const AWAY_DECISION = "decline";/);
    assert.equal([...source.matchAll(/\.respond\(/g)].length, 1, "one respond call, with AWAY_DECISION");
    assert.match(source, /\.respond\(threadId, requestId, AWAY_DECISION\)/);
  });

  it("takes QA's short wait only on a dev launcher", () => {
    assert.equal(devAwayWaitMs({ dev: true, env: { OPEN_BOTS_DEV_AWAY_DECLINE_MS: "5000" } }), 5000);
    assert.equal(devAwayWaitMs({ dev: false, env: { OPEN_BOTS_DEV_AWAY_DECLINE_MS: "5000" } }), null);
    assert.equal(devAwayWaitMs({ dev: true, env: { OPEN_BOTS_DEV_AWAY_DECLINE_MS: "10" } }), null);
  });
});

describe("the report line (bot-kit away.ts)", () => {
  it("names each card with what it asked and its kind; title-only names the kinds alone", () => {
    const declines = [
      { requestId: "a", kind: "command", what: "rm -rf build", delivered: true },
      { requestId: "b", kind: "file-change", what: "notes/a.md", delivered: true },
    ];
    assert.equal(away.awayDeclinedLine(declines), "Declined while you were away: run `rm -rf build` (command); change `notes/a.md` (file change)");
    assert.equal(away.awayDeclinedLine(declines, { detail: false }), "Declined while you were away: a command; a file change");
    assert.equal(away.awayDeclinedLine([]), null);
    // A card the owner declined in the app is not "while you were away" (no note, no ledger entry).
    const chat = fakeT3().chat;
    chat.requests[0].decision = "decline";
    assert.deepEqual(away.awayDeclines(chat, "run-1"), []);
    assert.notEqual(away.awayMessageId("req-c"), away.awayMessageId("req-d"));
  });
});

describe("declined while you were away: review round 2", () => {
  it("never shares the rules answerer's claim: a card a saved rule holds isn't declined, and its claim stays", async () => {
    const m = machine();
    const t3 = fakeT3();
    const claims = createClaims();
    assert.ok(claims.claim("thread-1", "req-c", "rule"), "the rules answerer holds it (its default claimant)");
    await run(m, t3, { claims });
    assert.deepEqual(t3.responds, []);
    assert.equal(claims.holder("thread-1", "req-c"), "rule", "the decliner never freed the answerer's claim");
  });

  it("records the decline only after it went through; a failed decline is tried again, never reported", async () => {
    const m = machine();
    const t3 = fakeT3({ failResponds: 1 });
    const status = await run(m, t3, { done: noted(m) });
    assert.deepEqual(t3.responds, [["thread-1", "req-c", "decline"], ["thread-1", "req-c", "decline"]], "tried again after the failure");
    assert.deepEqual(awayAudit(m).map((entry) => entry.event), ["away-declined", "away-note"], "one decline recorded, after it went through");
    assert.equal(status.away.declined, 1);
    const never = fakeT3({ failResponds: 99 });
    const n = machine();
    const failed = await run(n, never, {
      done: async () => {
        if (never.responds.length < 3) return false;
        await new Promise((resolve) => setTimeout(resolve, 200));
        return true;
      },
    });
    assert.deepEqual(awayAudit(n), [], "a decline that never went through is never in the ledger");
    assert.equal(failed.away.declined, 0);
    assert.equal(never.responds.length, 3, "a few tries, not a storm");
  });

  it("declines a card whose run already ended, but starts no new run with the note", async () => {
    const m = machine();
    const t3 = fakeT3();
    Object.assign(t3.chat.runs[0], { status: "completed", completedAt: new Date().toISOString() });
    await run(m, t3, { done: noted(m) });
    assert.deepEqual(t3.responds, [["thread-1", "req-c", "decline"]]);
    assert.deepEqual(t3.delivers, [], "no note into an ended run (it would start a new one)");
    const note = awayAudit(m).find((entry) => entry.event === "away-note");
    assert.deepEqual([note?.delivered, note?.skipped], [false, "run-ended"]);
    // The report names the decline and never claims a note went missing: none was due.
    assert.deepEqual(awayDeclinesOf(m.paths, "scout", { threadId: "thread-1" }).map((entry) => [entry.requestId, entry.delivered]), [["req-c", true]]);
  });
});
