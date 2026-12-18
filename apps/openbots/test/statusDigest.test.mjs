// The status and waiting digest (control/statusDigest.mjs, research 28 §5 item 1): GET
// /v1/status/bots through the launcher's own server session and its own state, never a database.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { digestChatRow, heldChannelMessages, newestMessage, STATUS_ROUTE_SCOPES } from "../src/control/statusDigest.mjs";
import { importKit } from "../src/kit.mjs";
import { loadScriptClient } from "../src/limits/kit.mjs";
import { loadHandoffsKit, writeLedger } from "../src/control/handoffs.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";

const PROJECT = "5b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
const HOME = "57e43924-67b6-4dea-b8c9-10b68bd8f42f";
const SIDE = "6f0c2b8e-4f7d-4d4b-9b1e-2a1c3d4e5f60";
// The fixture's clock times, as of a "10:00" an hour ago (a fixed date aged out of bot-kit's 24 h
// hand-back window, HAND_BACK_MAX_AGE_MS, and the test failed from the next day on).
const TEN = Math.floor((Date.now() - 3_600_000) / 60_000) * 60_000;
const at = (hhmm) => {
  const [hours, minutes] = hhmm.split(":").map(Number);
  return new Date(TEN + ((hours - 10) * 60 + minutes) * 60_000).toISOString();
};

const stored = (workspaceRoot) => ({
  stateVersion: 1,
  slug: "chief",
  environmentId: "env-1",
  projectId: PROJECT,
  workspaceRoot,
  homeThreadId: HOME,
  previousThreadIds: [],
  chatThreadIds: [SIDE],
  placement: { section: null, pinned: false, hidden: false, label: null },
  primary: false,
  providerInstanceId: "fake",
  model: "default",
  install: { source: { kind: "authored" }, specId: "chief", version: "1.0.0", installedAt: "2026-10-14T07:30:00Z", baseFiles: {} },
  trust: { origin: "authored" },
  routines: {},
  grants: [],
  generated: {},
  memory: { audiences: {} },
  rooms: [],
  createdAt: "2026-10-14T07:30:00Z",
  updatedAt: "2026-10-14T07:30:00Z",
});

const summary = (id, overrides = {}) => ({
  id,
  projectId: PROJECT,
  title: id === HOME ? "Chief" : "Trip planning",
  status: "idle",
  pendingRuntimeRequest: null,
  lastError: null,
  latestRunCompletedAt: at("09:00"),
  latestRunStartedAt: at("08:59"),
  lastVisitedAt: at("09:30"),
  activityRunStatus: null,
  updatedAt: at("09:00"),
  pinnedAt: id === HOME ? at("07:30") : null,
  autoSettleDisabledAt: null,
  activeRunId: null,
  lastMessage: null,
  ...overrides,
});

// A real request id (QA P2-1: ~280 characters with `:` and `%`).
const REAL_ID =
  "runtime-request:provider:claudeAgent:provider-turn:provider-turn%3Aprovider%3AclaudeAgent%3Anative-turn%3Aturn%253Arun-attempt%253Arun%253Arun%25253Athread%25253Aa9a53a19-b975-4f5d-822a-884bdabec647%25253Aordinal%25253A1%253Aattempt%253A1:native-request:toolu_stub_bash_0_1:e99810b3-cb4f-4fe5-96c2-51faa3edda42";

function request(port, { url, token }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method: "GET", path: url, headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${token}` } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString("utf8") || "null") }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("GET /v1/status/bots", () => {
  let root;
  let paths;
  let server;
  let port;
  let token;
  let folder;
  const calls = [];
  const connect = async (run) =>
    run({
      listProjects: async () => [{ id: PROJECT, workspaceRoot: folder }],
      listThreads: async () => [summary(HOME), summary(SIDE, { pendingRuntimeRequest: { id: REAL_ID, kind: "command", createdAt: at("10:00") }, latestRunCompletedAt: null, latestRunStartedAt: at("09:58") })],
      listRoutines: async () => [{ id: "r1", title: "Morning brief", enabled: true, projectId: PROJECT, threadId: HOME, nextRunAt: "2099-01-01T07:00:00.000Z", lastRunStatus: "succeeded" }],
      threadChat: async (threadId) => {
        calls.push(["chat", threadId]);
        if (threadId === HOME) return { items: [{ kind: "assistant", text: "Two hotels fit. Your call.", streaming: false }], pending: { approvals: [], questions: [] } };
        // The side chat's card, as the app renders it: the command it would run (bot-kit status `cardTarget`).
        const nativeId = "toolu_01HXa9QeZr3vYk2mN8pL4sT6";
        return {
          items: [
            { id: "i-cmd", kind: "command", command: "git push origin main\u001b[2K", program: "git", runId: "run-1", nativeId, exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false },
            { id: "i-ask", kind: "approval", requestId: REAL_ID, requestKind: "command", prompt: null, appName: null, options: null, runId: "run-1", nativeId },
          ],
          pending: { approvals: [{ requestId: REAL_ID, requestKind: "command", createdAt: at("10:00"), prompt: null, appName: null, options: null, nativeId, providerTurnId: null, runId: "run-1", live: true }], questions: [] },
        };
      },
      pendingPreview: async (threadId, requestId) => {
        calls.push(["preview", threadId, requestId]);
        return { requestId, requestKind: "command", tool: { kind: "command" } };
      },
    });
  const limits = { botStatus: async () => ({ today: { automaticRuns: 5 }, limits: { runsPerDay: 48 }, pause: null }) };

  before(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-status-")));
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
    paths = controlPaths(layout, { home: root });
    token = ensureControlToken(paths.controlDir);
    folder = path.join(paths.projectsDir, "chief");
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "bot.json"), JSON.stringify({ specVersion: 1, id: "chief", version: "1.0.0", name: "Chief of Staff", description: "QA", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "test" } }));
    fs.mkdirSync(path.join(paths.botsStateDir, "chief"), { recursive: true });
    fs.writeFileSync(path.join(paths.botsStateDir, "chief", "state.json"), `${JSON.stringify(stored(folder))}\n`);
    // Two Slack messages held for the owner (the channel session was off), one already delivered.
    const channels = paths.channelsDir ?? path.join(paths.root, "channels");
    fs.mkdirSync(channels, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(channels, "host.json"), JSON.stringify({ records: [{ botId: "chief", state: "held" }, { botId: "chief", state: "stale" }, { botId: "chief", state: "delivered" }] }));
    // Two handoffs from chief wait for the owner's tap (the handoff ledger): a count, not a yes.
    const handoffs = await loadHandoffsKit();
    const tap = (n) => ({ id: `ho_000000000000000${n}`, key: `handoff:i${n}:0`, source: { botId: "chief", identity: "aaaaaaaaaaaa", threadId: HOME, itemId: `i${n}`, index: 0, runId: `r${n}` }, target: { botId: "scout", identity: "bbbbbbbbbbbb", threadId: "thread-b" }, chain: { rootKind: "owner", hop: 1 }, task: "t", context: "", files: [], reply: true, removed: 0, state: "awaiting-owner", reason: null, consent: null, delivery: null, answer: null, createdAt: at("09:10"), updatedAt: at("09:10") });
    writeLedger(paths, [tap(1), tap(2)], { problemOf: handoffs.handoffRecordProblem, openStates: handoffs.OPEN_HANDOFF_STATES });
    // The notifier's ledger: a card that went stale an hour ago, and one from last week.
    fs.mkdirSync(paths.notificationsDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(paths.notificationsDir, "push-log.json"), JSON.stringify({ closed: [{ event: "stale-request", requestId: "old-1", bot: "chief", threadId: HOME, at: Date.now() - 3_600_000 }, { event: "stale-request", requestId: "old-0", bot: "chief", threadId: HOME, at: Date.now() - 8 * 86_400_000 }, { event: "request-answered", requestId: "a-1", bot: "chief", threadId: HOME, at: Date.now() }] }));
    server = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, resweepMs: [], t3Connect: connect, limits });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  it("is a read (a phone may see it)", () => {
    assert.equal(ROUTE_SCOPES["GET /v1/status/bots"], "read");
    assert.deepEqual(STATUS_ROUTE_SCOPES, { "GET /v1/status/bots": "read" });
  });

  it("answers each Bot's last run, what waits on the owner, the next routine, today's runs and one health word", async () => {
    const answer = await request(port, { url: "/v1/status/bots", token });
    assert.equal(answer.status, 200, JSON.stringify(answer.json));
    const [chief] = answer.json.bots;
    assert.equal(chief.slug, "chief");
    assert.equal(chief.name, "Chief of Staff");
    assert.equal(chief.health, "waiting");
    assert.deepEqual(chief.runsToday, { count: 5, cap: 48, paused: false });
    assert.deepEqual(chief.nextRoutine, { id: "r1", title: "Morning brief", at: "2099-01-01T07:00:00.000Z" });
    assert.deepEqual(chief.lastRun, { at: at("09:00"), chat: "Chief of Staff", outcome: "ok", line: "Two hotels fit. Your call." });
    assert.deepEqual(chief.waiting.byKind, { approval: 1, question: 0, "sign-in": 0 });
    assert.deepEqual(chief.waiting.cards.map((card) => [card.chat, card.requestId, card.label]), [["Trip planning", REAL_ID, "Wants to run a command"]]);
    assert.deepEqual(chief.waiting.cards[0].target, { kind: "command", text: "git push origin main", cut: false, exact: false }, "printed terminal-safe; the escape stripped, so not exact (never allowed from the terminal)");
    assert.equal(chief.waiting.heldMessages, 2);
    assert.deepEqual(chief.waiting.asksYou, { chat: "Chief of Staff", chatId: HOME, line: "Two hotels fit. Your call." });
    assert.equal(chief.waiting.handoffs, 2, "each waiting handoff counts");
    assert.equal(chief.waiting.count, 6);
    assert.equal(chief.staleToday, 1, "the notifier's stale-request entry of the last day");
    assert.deepEqual(answer.json.totals, { bots: 1, waiting: 1, failing: 0 });
    assert.ok(calls.some(([kind, , id]) => kind === "preview" && id === REAL_ID), "the card's detail is read through the session");
  });

  it("reads the limits once for every Bot, not once per Bot", async () => {
    const asked = { readers: 0, one: 0 };
    const batched = { botStatus: async () => ((asked.one += 1), { today: { automaticRuns: 1 }, limits: { runsPerDay: 9 }, pause: null }), botStatusReader: async () => ((asked.readers += 1), () => ({ today: { automaticRuns: 2 }, limits: { runsPerDay: 9 }, pause: null })) };
    const own = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, resweepMs: [], t3Connect: connect, limits: batched });
    try {
      const answer = await request(own.address().port, { url: "/v1/status/bots", token });
      assert.equal(answer.status, 200, JSON.stringify(answer.json));
      assert.deepEqual(answer.json.bots[0].runsToday, { count: 2, cap: 9, paused: false });
      assert.deepEqual(asked, { readers: 1, one: 0 });
      // A reader that fails leaves the count unknown, as a failed botStatus did.
      batched.botStatusReader = async () => {
        throw new Error("damaged");
      };
      const unread = await request(own.address().port, { url: "/v1/status/bots", token });
      assert.equal(unread.json.bots[0].runsToday, null);
    } finally {
      own.close();
    }
  });

  it("is a 503 with its word when the launcher has no server session", async () => {
    const bare = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, resweepMs: [] });
    try {
      const answer = await request(bare.address().port, { url: "/v1/status/bots", token });
      assert.equal(answer.status, 503);
      assert.equal(answer.json.word, "UNAVAILABLE");
    } finally {
      bare.close();
    }
  });

  it("reads a chat's newest message and the held channel messages on their own", () => {
    assert.deepEqual(newestMessage({ items: [{ kind: "user", text: "hi", scheduledTaskId: null, senderThreadId: null }, { kind: "assistant", text: "Shall I?", streaming: false }, { kind: "assistant", text: "writ", streaming: true }] }), { role: "assistant", text: "Shall I?" });
    assert.deepEqual(newestMessage({ items: [{ kind: "user", text: "go", scheduledTaskId: "r1", senderThreadId: null }] }), { role: "user", text: "go", fromUser: false });
    assert.equal(newestMessage(null), null);
    assert.deepEqual([...heldChannelMessages(paths)], [["chief", 2]]);
  });
});

describe("digestChatRow (fix-codex-modelnotfound follow-up 4)", () => {
  const RUN = "run:thread:home:ordinal:2";
  const MESSAGE = "The model `gpt-6.1-sol` does not exist or you do not have access to it.";
  const row = { id: "home", status: "interrupted", latestRunId: RUN, lastError: null };
  // The chat view after the launcher stopped the run (t3-adapter codexTurnFailure.ts reads it back as failed).
  const view = { runs: [{ id: "run:thread:home:ordinal:1", ordinal: 1, status: "completed" }, { id: RUN, ordinal: 2, status: "failed" }], items: [{ kind: "error", runId: RUN, code: "modelNotFound", message: MESSAGE }] };

  it("reads a Codex run the launcher stopped as the failure it was, and the digest says so", async () => {
    const script = await loadScriptClient();
    const status = await importKit("bot-kit/status");
    const mapped = digestChatRow(row, view, script);
    assert.deepEqual(mapped, { ...row, status: "failed", lastError: MESSAGE });
    const chat = { ...mapped, title: "Ana", home: true, pendingRuntimeRequest: null, latestRunCompletedAt: "2026-10-29T04:00:00.000Z", lastVisitedAt: null, activityRunStatus: null, lastMessage: null };
    const digest = status.buildDigest({ now: Date.parse("2026-10-29T05:00:00.000Z"), bots: [{ slug: "ana", name: "Ana", chats: [chat], routines: [], runsToday: null, handoffsWaiting: 0, heldMessages: 0 }] });
    assert.deepEqual([digest.bots[0].lastRun.outcome, digest.bots[0].lastRun.line, digest.bots[0].health], ["failed", "Model not available", "failing"]);
  });

  it("leaves a person's Stop, an unread chat and another run as the shell has them", async () => {
    const script = await loadScriptClient();
    assert.equal(digestChatRow(row, null, script), row);
    assert.equal(digestChatRow(row, { ...view, items: [] }, script), row);
    assert.deepEqual(digestChatRow({ ...row, latestRunId: "run:other" }, view, script), { ...row, latestRunId: "run:other" });
  });
});
