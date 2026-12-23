// The saved-rules control API (rulesApi.mjs): "Always allow" makes the rule from the card the
// launcher reads itself (the browser names the card only), answers that card Allow once, and the
// Rules page, revoke, suspend and resume, the feed's uses and the claims all go through it.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { createBotsCli, targetHash } from "../src/botsCli.mjs";
import * as Bots from "../src/control/bots.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { createClaims } from "../src/control/ruleClaims.mjs";
import { readRuleAudit, readRules } from "../src/control/rules.mjs";
import { createRulesAnswerer } from "../src/control/rulesAnswerer.mjs";
import { rulesRoutes } from "../src/control/rulesApi.mjs";
import { forgetBrowserSites, startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { createControlCall } from "../src/controlCall.mjs";
import { canonicalPath, resolveLayout } from "../src/paths.mjs";
import { claudeProjectKey } from "../src/control/transcripts.mjs";

const T = "2026-10-16T07:30:00Z";

function request(port, { method = "GET", url, token, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode, json: raw ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(JSON.stringify(body));
    req.end();
  });
}

describe("saved rules control API", () => {
  let root;
  let server;
  let answerer;
  let port;
  let token;
  let folder;
  const answers = [];
  const claims = createClaims();
  let chat;
  let closedChat;
  let paths;
  let layout;
  let onAnswer = () => {};
  /** What the browser host says each computer token stands for (its `tokenInfo`). */
  const tokenInfos = new Map();

  before(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-rules-api-")));
    const state = path.join(root, "home", "opne-bots-dev");
    fs.mkdirSync(state, { recursive: true });
    layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
    paths = controlPaths(layout, { home: path.join(root, "home") });
    folder = path.join(layout.projectsDir, "scout");
    fs.mkdirSync(path.join(folder, "notes"), { recursive: true });
    fs.writeFileSync(path.join(folder, "bot.json"), "{}");
    folder = canonicalPath(folder);
    Bots.putBotState(paths, "scout", {
      stateVersion: 1, slug: "scout", environmentId: "env-1", projectId: "project-1", workspaceRoot: folder, homeThreadId: "thread-1", previousThreadIds: [],
      placement: { section: null, pinned: true, hidden: false, label: "Scout" }, primary: false, providerInstanceId: "claude-bots", model: null,
      install: { source: { kind: "authored" }, specId: "scout", version: "1.0.0", installedAt: T, baseFiles: {} }, trust: { origin: "authored" }, routines: {}, grants: [],
      generated: {}, memory: { audiences: {} }, rooms: [], usage: { windowStartedAt: T, runs: 0 }, createdAt: T, updatedAt: T,
    });
    const file = path.join(folder, "notes", "a.md");
    chat = (requestId, target = file, { live = true } = {}) => ({
      model: { instanceId: "claude-bots", model: "claude-haiku-4-5" },
      providerSession: { id: "session-1", instanceId: "claude-bots", status: "running" },
      pending: { approvals: [{ requestId, requestKind: "file-change", live, providerSessionId: "session-1", nativeId: `call-${requestId}`, runId: "run-1", createdAt: T, prompt: null, appName: null, options: null, providerTurnId: null }], questions: [] },
      // The owner's run (the handoff ledger must say a card's run is not a delivery before a rule answers it).
      runs: [{ id: "run-1", ordinal: 1, status: "running", instanceId: "claude-bots", userMessageId: "m1", requestedAt: "2026-10-16T12:00:00Z", startedAt: "2026-10-16T12:00:00Z", completedAt: null, workStartedAt: null, queueHeld: false, scheduledTaskId: null }],
      items: [
        { kind: "file_change", id: `fc-${requestId}`, nativeId: `call-${requestId}`, runId: "run-1", status: "pending", fileName: target, paths: [target], additions: null, deletions: null },
        { kind: "approval", id: `ap-${requestId}`, requestId, nativeId: `call-${requestId}`, runId: "run-1", status: "pending", requestKind: "file-change" },
        { kind: "user", id: "u-1", messageId: "m1", runId: "run-1", text: "hi", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null },
      ],
    });
    // A card T3 closed with nobody's answer (a Stop, a restart): gone from `pending`, still in the
    // chat as its request and its item (T3 drops closed requests from the pending list).
    closedChat = (requestId, target, { decision = null, status = "cancelled", interruption = "stop", runInstance = "claude-bots", leftOpen = undefined } = {}) => ({
      model: { instanceId: "claude-bots", model: "claude-haiku-4-5" },
      providerSession: { id: "session-2", instanceId: "claude-bots", status: "running" },
      // The owner's run (the ledger names no delivery in it).
      runs: [{ id: "run-1", ordinal: 1, status: "interrupted", instanceId: runInstance, userMessageId: "m1", requestedAt: T, startedAt: T, completedAt: T, workStartedAt: null, queueHeld: false, scheduledTaskId: null }],
      pending: { approvals: [], questions: [] },
      requests: [{ id: requestId, kind: "file-change", status, nativeId: `call-${requestId}`, decision, interruption: decision === null ? interruption : null, resolvedAt: T, ...(leftOpen === undefined ? {} : { leftOpen }) }],
      items: [
        { kind: "file_change", id: `fc-${requestId}`, nativeId: `call-${requestId}`, runId: "run-1", status: "interrupted", fileName: target, paths: [target], additions: null, deletions: null },
        { kind: "approval", id: `ap-${requestId}`, requestId, nativeId: `call-${requestId}`, runId: "run-1", status: "cancelled", requestKind: "file-change", prompt: null, appName: null, options: null, providerTurnId: null, startedAt: T, updatedAt: T },
        { kind: "user", id: "u-1", messageId: "m1", runId: "run-1", text: "hi", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null },
      ],
    });
    // Claude's own record of the call (the raw input the launcher checks before it saves or answers).
    const recordDir = path.join(paths.claudeBotsDir, "projects", claudeProjectKey(folder));
    fs.mkdirSync(recordDir, { recursive: true });
    const record = (id, target) => JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name: "Write", input: { file_path: target, content: "x" } }] } });
    const recorded = [["call-req-1", file], ...["n", "s", "r", "u"].map((name) => [`call-req-${name}`, path.join(folder, "notes", `${name}.md`)])];
    fs.writeFileSync(path.join(recordDir, "11111111-1111-4111-8111-111111111111.jsonl"), recorded.map(([id, target]) => `${record(id, target)}\n`).join(""));
    let current = chat("req-1");
    const watch = async (_options, { signal, onOpen, onItem }) => {
      onOpen({ threadChat: async () => current, respond: async (...args) => {
        answers.push(args);
        onAnswer();
      }, pendingPreview: async () => null, runRoutineId: async () => null, routines: async () => [] });
      onItem({ kind: "snapshot", projects: [{ id: "project-1", title: "Scout", workspaceRoot: folder }], threads: [{ id: "thread-1", projectId: "project-1", pendingRuntimeRequest: null }] });
      await new Promise((resolve) => signal.addEventListener("abort", resolve));
    };
    answerer = createRulesAnswerer({ paths, t3Url: "http://127.0.0.1:4773", session: { token: () => "t" }, claims, watch, computerTokenInfo: async (botId, value) => (botId === "scout" ? (tokenInfos.get(value) ?? null) : null) });
    answerer.start();
    answerer.setChat = (next) => (current = next);
    answerer.chatNow = () => current;
    token = ensureControlToken(paths.controlDir);
    server = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, rulesAnswerer: answerer, ruleClaims: claims });
    port = server.address().port;
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  after(() => {
    answerer?.stop();
    server?.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("checks a card, makes the rule from it (answering it Allow once), lists it, and refuses a persona file", async () => {
    const card = { threadId: "thread-1", requestId: "req-1" };
    assert.deepEqual((await request(port, { method: "POST", url: "/v1/bots/scout/rules/check", token, body: card })).json, { offered: true, kind: "edit", summary: "Edit notes/a.md", exact: path.join(folder, "notes", "a.md"), next: false, saved: false, tool: null, note: null, reason: null });
    // The bytes the user saw must be the rule's: anything else (another path, a trailing space, a missing exact) is refused.
    for (const exact of [path.join(folder, "notes", "b.md"), `${path.join(folder, "notes", "a.md")} `, undefined]) {
      const refused = await request(port, { method: "POST", url: "/v1/bots/scout/rules", token, body: { ...card, exact } });
      assert.equal(refused.status, exact === undefined ? 400 : 409, String(exact));
    }
    assert.equal(answers.length, 0, "no card answered while refused");
    const created = await request(port, { method: "POST", url: "/v1/bots/scout/rules", token, body: { ...card, exact: path.join(folder, "notes", "a.md") } });
    assert.equal(created.status, 200, JSON.stringify(created.json));
    assert.deepEqual(created.json.rule.match, { path: path.join(folder, "notes", "a.md") });
    assert.equal(created.json.answered, true);
    assert.deepEqual(answers.at(-1), ["thread-1", "req-1", "accept"], "the card it came from: Allow once");
    const listed = await request(port, { url: "/v1/bots/scout/rules", token });
    assert.equal(listed.json.status, "ok");
    assert.equal(listed.json.rules.length, 1);
    // A persona file is not offered, and can't be made a rule.
    answerer.setChat(chat("req-2", path.join(folder, "AGENTS.md")));
    const persona = { threadId: "thread-1", requestId: "req-2" };
    assert.equal((await request(port, { method: "POST", url: "/v1/bots/scout/rules/check", token, body: persona })).json.offered, false);
    assert.equal((await request(port, { method: "POST", url: "/v1/bots/scout/rules", token, body: { ...persona, exact: path.join(folder, "AGENTS.md") } })).status, 409);
    // Another Bot's name, a bad body.
    assert.equal((await request(port, { method: "POST", url: "/v1/bots/other/rules/check", token, body: card })).status, 404);
    assert.equal((await request(port, { method: "POST", url: "/v1/bots/scout/rules", token, body: { threadId: "x y" } })).status, 400);
  });

  it("suspends, resumes and revokes a rule; claims a card for the user", async () => {
    const [rule] = (await request(port, { url: "/v1/bots/scout/rules", token })).json.rules;
    const suspended = await request(port, { method: "POST", url: `/v1/bots/scout/rules/${rule.id}/suspend`, token, body: { reason: "deny-race", requestId: "req-7" } });
    assert.equal(suspended.json.rule.suspended.reason, "deny-race");
    const resumed = await request(port, { method: "POST", url: `/v1/bots/scout/rules/${rule.id}/resume`, token, body: {} });
    assert.equal(resumed.json.rule.suspended, undefined);
    assert.deepEqual((await request(port, { method: "POST", url: "/v1/rules/claims", token, body: { threadId: "thread-1", requestId: "req-9", owner: "user" } })).json, { claimed: true, holder: "user" });
    assert.equal(claims.claim("thread-1", "req-9", "rule"), false, "the answerer leaves it to the user");
    assert.equal((await request(port, { method: "POST", url: "/v1/rules/claims", token, body: { threadId: "thread-1", requestId: "req-9", owner: "rule" } })).status, 400, "only user or grant");
    assert.equal((await request(port, { method: "DELETE", url: `/v1/bots/scout/rules/${rule.id}`, token })).json.revoked, true);
    assert.deepEqual((await request(port, { url: "/v1/bots/scout/rules", token })).json.rules, []);
    assert.equal((await request(port, { method: "DELETE", url: "/v1/bots/scout/rules/not-an-id", token })).status, 400);
    assert.deepEqual((await request(port, { url: "/v1/bots/scout/rules/uses?thread=thread-1", token })).json, { uses: [] });
    // Who closed the thread's cards (closers.mjs): the feed's "Declined while you were away".
    assert.deepEqual((await request(port, { url: "/v1/bots/scout/rules/closers?thread=thread-1", token })).json, { closers: {} });
    assert.equal((await request(port, { url: "/v1/bots/scout/rules/closers", token })).status, 400, "a thread is named");
  });

  it("says where an edit really goes when a link leads its path out of the folder, on a card that never gets a rule", async () => {
    const outside = path.join(root, "outside-the-folder");
    fs.mkdirSync(outside, { recursive: true });
    fs.symlinkSync(outside, path.join(folder, "shared"));
    answerer.setChat(chat("req-l", path.join(folder, "shared", "plan.md")));
    const checked = async (bot) => (await request(port, { method: "POST", url: `/v1/bots/${bot}/rules/check`, token, body: { threadId: "thread-1", requestId: "req-l" } })).json;
    const said = await checked("scout");
    assert.deepEqual([said.offered, said.leadsTo], [false, path.join(fs.realpathSync(outside), "plan.md")]);
    fs.unlinkSync(path.join(folder, "shared"));
    assert.equal("leadsTo" in (await checked("scout")), false, "no link, nothing said");
    answerer.setChat(chat("req-1"));
  });

  it("the session's edit grant takes the folder's turn, is refused without it, and is checked once it has it", async () => {
    const file = path.join(folder, "notes", "a.md");
    const check = async () => (await request(port, { method: "POST", url: "/v1/bots/edit-check", token, body: { folder, files: [file] } })).json;
    const { folderTurns } = answerer;
    const note = folderTurns.noteEdit;
    const asked = [];
    let dropped = 0;
    let turn = null;
    let meanwhile = () => {};
    folderTurns.noteEdit = async (...args) => {
      asked.push(args);
      meanwhile();
      return turn;
    };
    try {
      assert.deepEqual(await check(), { allowed: false, reason: "a command is running in the Bot's folder", paths: [] });
      turn = { drop: () => (dropped += 1) };
      assert.equal((await check()).allowed, true);
      assert.deepEqual([asked.at(-1), dropped], [[fs.realpathSync(folder), [file]], 0]);
      // The folder became a link while the turn was waited for: refused, and the turn given back.
      const notes = path.join(folder, "notes");
      const had = fs.existsSync(notes);
      if (had) fs.renameSync(notes, `${notes}-kept`);
      meanwhile = () => fs.symlinkSync(root, notes);
      assert.deepEqual([(await check()).allowed, dropped], [false, 1]);
      fs.unlinkSync(notes);
      if (had) fs.renameSync(`${notes}-kept`, notes);
    } finally {
      folderTurns.noteEdit = note;
    }
  });

  /** A command allowed just now, that no chat shows yet; it goes once the last test's edit shows as written. */
  const commandRuns = async () => {
    const shown = chat("req-h");
    const over = { ...shown, items: shown.items.map((item) => ({ ...item, status: "completed" })) };
    const now = answerer.chatNow();
    answerer.setChat(over);
    let command;
    const end = await new Promise((began) => (command = answerer.folderTurns.command({ folder, threadId: "thread-1", requestId: "req-c" }, () => new Promise((resolve) => began(resolve)))));
    answerer.setChat(now);
    return { command, end };
  };

  it("allows an edit in the folder's turn: at once, not while a command runs, never as another Bot's or to a place the card didn't say", async () => {
    const allow = async (body, bot = "scout") => (await request(port, { method: "POST", url: `/v1/bots/${bot}/allow-edit`, token, body: { threadId: "thread-1", place: null, ...body } }));
    const before = answers.length;
    answerer.setChat(chat("req-h"));
    for (const bad of [{ requestId: "req-h", place: undefined }, { requestId: "req-h", place: "" }, { requestId: "req-h", session: "yes" }, { requestId: "req-h", waitMs: -1 }, { requestId: "x y" }]) assert.equal((await allow(bad)).status, 400, JSON.stringify(bad));
    assert.deepEqual((await allow({ requestId: "req-h" }, "other")).json, { state: "gone", reason: "not a chat of this Bot" });
    assert.deepEqual((await allow({ requestId: "req-h", place: "/somewhere/else.md" })).json, { state: "changed", place: null });
    assert.equal((await allow({ requestId: "req-none" })).json.state, "gone");
    const { command, end } = await commandRuns();
    assert.deepEqual((await allow({ requestId: "req-h" })).json, { state: "waiting", command: { command: null, threadId: null } });
    assert.equal(answers.length, before, "nothing sent by any of these");
    end(false);
    await command;
    assert.deepEqual((await allow({ requestId: "req-h" })).json, { state: "sent", session: false });
    assert.deepEqual(answers.slice(before), [["thread-1", "req-h", "accept"]]);
    const grant = { url: "/v1/bots/scout/edit-grant?thread=thread-1", token };
    assert.deepEqual((await request(port, grant)).json, { granted: null, allowed: {}, waiting: {} });
    assert.equal((await request(port, { ...grant, url: "/v1/bots/scout/edit-grant" })).status, 400);
    assert.deepEqual((await request(port, { ...grant, method: "DELETE" })).json, { ended: false });
    answerer.setChat(chat("req-1"));
  });

  it("openbots answer says it isn't known when the launcher's answer is lost after the edit was allowed", async () => {
    answerer.setChat(chat("req-lost"));
    const before = answers.length;
    onAnswer = () => server.closeAllConnections();
    const notes = [];
    const call = createControlCall({ layout, port, die: assert.fail, running: () => true });
    const card = { chat: "Scout", chatId: "thread-1", requestId: "req-lost", kind: "approval", label: "Wants to edit files", since: null, target: { kind: "files", text: path.join(folder, "notes", "a.md"), cut: false, exact: true } };
    const cli = createBotsCli({
      values: { decision: "allow", "user-approved": true, expect: targetHash(card) },
      positionals: ["answer", "req-lost"],
      say: () => {},
      die: (message, word) => {
        throw Object.assign(new Error(message), { word });
      },
      confirm: async () => true,
      api: async () => ({ bots: [{ slug: "scout", name: "Scout", routines: [], waiting: { cards: [card] } }] }),
      apiTry: call.apiTry,
      withSession: () => assert.fail("no send of its own"),
      statusKit: async () => ({ targetLines: () => [], terminalSafe: (text) => ({ text }) }),
      recordAnswer: (note) => notes.push(note.requestId),
      forgetAnswer: () => notes.pop(),
    });
    try {
      await assert.rejects(cli.answer(), (error) => error.word === "NOT_KNOWN");
    } finally {
      onAnswer = () => {};
    }
    assert.deepEqual([answers.slice(before), notes], [[["thread-1", "req-lost", "accept"]], ["req-lost"]], "it was allowed, and the terminal's note says by whom");
    // A no the launcher speaks is no lost answer.
    await assert.rejects(call.apiTry("POST", "/v1/bots/scout/allow-edit", {}), (error) => error.word === "BAD_REQUEST" && error.lost === false);
    answerer.setChat(chat("req-1"));
  });

  it("an Allow is its caller's: it waits ten seconds at most, ends when they leave or are signed out, and a phone's is its own", async () => {
    let given;
    const [, , allowEdit] = rulesRoutes({ paths, claims, readJson: async () => ({ threadId: "thread-1", requestId: "req-1", place: null, waitMs: 60_000 }), answerer: { handAllows: { allow: async (...args) => (given = args.at(-1)) } } }).find(([method, route]) => method === "POST" && route.at(-1) === "allow-edit");
    const socket = { destroyed: false };
    const alive = () => true;
    await allowEdit({ socket }, { bot: "scout" }, { deviceId: "phone-1", alive });
    assert.deepEqual([given.waitMs, given.by, given.alive, given.left()], [10_000, "phone-1", alive, false]);
    socket.destroyed = true;
    assert.equal(given.left(), true);
    await allowEdit({ socket }, { bot: "scout" }, { deviceId: null, alive });
    assert.equal(given.by, "computer");
  });

  it("Always allow takes the turn for a page that says where the card's file goes; an older page's is answered at once, as before", async () => {
    const file = path.join(folder, "notes", "a.md");
    const always = async (body) => (await request(port, { method: "POST", url: "/v1/bots/scout/rules", token, body: { threadId: "thread-1", requestId: "req-1", exact: file, ...body } })).json;
    answerer.setChat(chat("req-1"));
    const before = answers.length;
    const { command, end } = await commandRuns();
    const waits = await always({ place: null });
    assert.deepEqual([waits.answered, waits.allowed, answers.length - before], [false, { state: "waiting", command: { command: null, threadId: null } }, 0]);
    const old = await always({});
    assert.deepEqual([old.answered, "allowed" in old, answers.length - before], [true, false, 1]);
    end(false);
    await command;
    assert.deepEqual((await always({ place: null })).allowed, { state: "sent", session: false });
    assert.equal(answers.length - before, 2);
    await request(port, { method: "DELETE", url: `/v1/bots/scout/rules/${old.rule.id}`, token });
  });

  it("Allow next time: a card whose session ended gives its rule and answers nothing; an open card can't use it", async () => {
    const target = path.join(folder, "notes", "n.md");
    answerer.setChat(chat("req-n", target, { live: false }));
    const card = { threadId: "thread-1", requestId: "req-n" };
    assert.deepEqual((await request(port, { method: "POST", url: "/v1/bots/scout/rules/check", token, body: card })).json, { offered: true, kind: "edit", summary: "Edit notes/n.md", exact: target, next: true, saved: false, tool: null, note: null, reason: null });
    const before = answers.length;
    assert.equal((await request(port, { method: "POST", url: "/v1/bots/scout/rules", token, body: { ...card, exact: target } })).status, 409, "Always allow on an ended card");
    assert.equal((await request(port, { method: "POST", url: "/v1/bots/scout/rules", token, body: { ...card, exact: target, nextTime: "yes" } })).status, 400);
    const saved = await request(port, { method: "POST", url: "/v1/bots/scout/rules", token, body: { ...card, exact: target, nextTime: true } });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.deepEqual([saved.json.rule.match, saved.json.answered], [{ path: target }, false]);
    assert.equal(answers.length, before, "nothing answered");
    // An open card is Always allow's, not Allow next time's.
    answerer.setChat(chat("req-1"));
    assert.equal((await request(port, { method: "POST", url: "/v1/bots/scout/rules", token, body: { threadId: "thread-1", requestId: "req-1", exact: path.join(folder, "notes", "a.md"), nextTime: true } })).status, 409);
  });

  it("Allow next time on a card T3 closed with nobody's answer (a Stop, a restart): read back from T3, checked against Claude's record, the rule only", async () => {
    const check = (requestId) => request(port, { method: "POST", url: "/v1/bots/scout/rules/check", token, body: { threadId: "thread-1", requestId } });
    const create = (requestId, exact, nextTime = true) => request(port, { method: "POST", url: "/v1/bots/scout/rules", token, body: { threadId: "thread-1", requestId, exact, nextTime } });
    // Stopped before anyone answered: no longer pending, still offered, as "Allow next time".
    const stopped = path.join(folder, "notes", "s.md");
    answerer.setChat(closedChat("req-s", stopped));
    assert.deepEqual((await check("req-s")).json, { offered: true, kind: "edit", summary: "Edit notes/s.md", exact: stopped, next: true, saved: false, tool: null, note: null, reason: null });
    const before = answers.length;
    assert.equal((await create("req-s", stopped, false)).status, 409, "Always allow on a closed card");
    const saved = await create("req-s", stopped);
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.deepEqual([saved.json.rule.match, saved.json.answered], [{ path: stopped }, false]);
    assert.equal(answers.length, before, "nothing answered");
    // The card stays on screen: it says its rule is saved now.
    assert.equal((await check("req-s")).json.saved, true);
    // The audit says the rule came from "Allow next time" (and an "Always allow" rule's line doesn't).
    const audit = readRuleAudit(paths, "scout");
    const created = audit.entries.filter((entry) => entry.event === "created");
    assert.equal(created.find((entry) => entry.requestId === "req-s")?.nextTime, true);
    assert.equal(created.find((entry) => entry.requestId === "req-1")?.nextTime, undefined);
    // An audit that no longer verifies answers nothing: the card never says "Rule saved" then.
    const auditFile = path.join(paths.rulesDir, "scout.audit.jsonl");
    const intact = fs.readFileSync(auditFile);
    fs.writeFileSync(auditFile, Buffer.concat([intact, Buffer.from('{"seq":999}\n')]));
    try {
      const tampered = (await check("req-s")).json;
      assert.deepEqual([tampered.next, tampered.saved], [true, false]);
    } finally {
      fs.writeFileSync(auditFile, intact);
    }
    assert.equal((await check("req-s")).json.saved, true, "verified again once restored");
    // Our own Stop answered it `cancel` (nothing allowed or denied), and a request T3 left open on the ended run: the same.
    for (const [why, over] of [["cancel", { decision: "cancel", status: "resolved" }], ["left open", { status: "cancelled", leftOpen: true }]]) {
      answerer.setChat(closedChat("req-s", stopped, over));
      assert.equal((await check("req-s")).json.next, true, why);
    }
    // A server restart (expired, "the server restarted").
    const restarted = path.join(folder, "notes", "r.md");
    answerer.setChat(closedChat("req-r", restarted, { status: "expired", interruption: "restart" }));
    const offer = (await check("req-r")).json;
    assert.deepEqual([offer.offered, offer.next, offer.saved], [true, true, false]);
    assert.equal((await create("req-r", restarted)).status, 200);
    assert.equal(answers.length, before, "still nothing answered");
  });

  it("closed cards get no rule when someone answered them, another provider asked, or Claude has no record of the call", async () => {
    const check = (requestId) => request(port, { method: "POST", url: "/v1/bots/scout/rules/check", token, body: { threadId: "thread-1", requestId } });
    const target = path.join(folder, "notes", "u.md");
    // The user's Deny, the user's (or a rule's) Allow: answered, not ended.
    for (const decision of ["decline", "accept", "acceptForSession"]) {
      answerer.setChat(closedChat("req-u", target, { decision, status: "resolved" }));
      const seen = (await check("req-u")).json;
      assert.deepEqual([seen.offered, seen.next, seen.reason], [false, false, "the card is not open"], decision);
      assert.equal((await request(port, { method: "POST", url: "/v1/bots/scout/rules", token, body: { threadId: "thread-1", requestId: "req-u", exact: target, nextTime: true } })).status, 409, decision);
    }
    // Asked by a run on another instance (the thread moved to claude-bots later), or by a run the thread doesn't hold.
    answerer.setChat(closedChat("req-u", target, { runInstance: "codex-bots" }));
    assert.match((await check("req-u")).json.reason, /another provider/);
    answerer.setChat({ ...closedChat("req-u", target), runs: [] });
    assert.match((await check("req-u")).json.reason, /turn is not in this chat/);
    // No record of the call in Claude's transcript (by its tool_use id; an old card's is out of reach): not offered, and never saved.
    const unrecorded = path.join(folder, "notes", "x.md");
    answerer.setChat(closedChat("req-x", unrecorded));
    const unseen = (await check("req-x")).json;
    assert.deepEqual([unseen.offered, unseen.next], [false, true]);
    assert.match(unseen.reason, /the call Claude recorded/);
    const refused = await request(port, { method: "POST", url: "/v1/bots/scout/rules", token, body: { threadId: "thread-1", requestId: "req-x", exact: unrecorded, nextTime: true } });
    assert.equal(refused.status, 409);
    assert.match(JSON.stringify(refused.json), /the call Claude recorded/);
    assert.equal((await request(port, { url: "/v1/bots/scout/rules", token })).json.rules.some((rule) => rule.match.path === unrecorded), false);
    // Its item gone from the chat's window: nothing to read back.
    answerer.setChat({ ...closedChat("req-u", target), items: [] });
    assert.equal((await check("req-u")).json.reason, "the card is not open");
  });

  it("Allow for this site: a computer confirm to open a site is offered as browser-site, saved with its line and answered Allow once; a send never; Sign out may forget them", async () => {
    const CONFIRM = "mcp__computer__preview_confirm";
    const confirmChat = (requestId, input) => ({
      ...chat(requestId),
      pending: { approvals: [{ requestId, requestKind: "command", live: true, providerSessionId: "session-1", nativeId: `call-${requestId}`, runId: "run-1", createdAt: T, prompt: null, appName: null, options: null, providerTurnId: null }], questions: [] },
      items: [
        { kind: "tool", id: `t-${requestId}`, nativeId: `call-${requestId}`, runId: "run-1", status: "pending", toolName: CONFIRM, toolSource: { key: "mcp:computer", name: "computer", kind: "integration" }, input: { kind: "object", value: input }, title: null, detail: null },
        { kind: "approval", id: `ap-${requestId}`, requestId, nativeId: `call-${requestId}`, runId: "run-1", status: "pending", requestKind: "command" },
        { kind: "user", id: "u-1", messageId: "m1", runId: "run-1", text: "hi", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null },
      ],
    });
    const recordDir = path.join(paths.claudeBotsDir, "projects", claudeProjectKey(folder));
    const record = (id, input) => fs.appendFileSync(path.join(recordDir, "11111111-1111-4111-8111-111111111111.jsonl"), `${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name: CONFIRM, input }] } })}\n`);
    const open = { token: "cu_BBBBBBBBBBBBBBBBBBBBBB", summary: "Open news.test? https://news.test/today" };
    const send = { token: "cu_CCCCCCCCCCCCCCCCCCCCCC", summary: "Send data (POST) to news.test? https://news.test/comment (fields: text)" };
    tokenInfos.set(open.token, { site: "news.test", kind: "navigate", method: "GET", url: "https://news.test/today", summary: open.summary });
    tokenInfos.set(send.token, { site: "news.test", kind: "send", method: "POST", url: "https://news.test/comment", summary: send.summary });
    record("call-req-bs", open);
    record("call-req-bx", send);
    const check = (requestId) => request(port, { method: "POST", url: "/v1/bots/scout/rules/check", token, body: { threadId: "thread-1", requestId } });

    answerer.setChat(confirmChat("req-bx", send));
    assert.deepEqual((await check("req-bx")).json, { offered: false, kind: "browser-site", summary: null, exact: null, next: false, saved: false, tool: null, note: "Only opening a site can be allowed for good; sending data asks each time.", reason: "Only opening a site can be allowed for good; sending data asks each time." });
    assert.equal((await request(port, { method: "POST", url: "/v1/bots/scout/rules", token, body: { threadId: "thread-1", requestId: "req-bx", exact: "news.test" } })).status, 409);

    answerer.setChat(confirmChat("req-bs", open));
    assert.deepEqual((await check("req-bs")).json, { offered: true, kind: "browser-site", summary: "Use news.test in the browser", exact: "news.test", next: false, saved: false, tool: null, note: null, reason: null });
    const before = answers.length;
    const created = await request(port, { method: "POST", url: "/v1/bots/scout/rules", token, body: { threadId: "thread-1", requestId: "req-bs", exact: "news.test" } });
    assert.equal(created.status, 200, JSON.stringify(created.json));
    assert.deepEqual([created.json.rule.kind, created.json.rule.match, created.json.rule.label, created.json.answered], ["browser-site", { site: "news.test" }, "Use news.test in the browser", true]);
    assert.deepEqual(answers.slice(before), [["thread-1", "req-bs", "accept"]]);
    // The host spent the token (or it expired): nothing more is offered for that card.
    tokenInfos.delete(open.token);
    assert.match((await check("req-bs")).json.reason, /no longer has this step/);

    const identity = Bots.botIdentity(paths, "scout");
    assert.equal(forgetBrowserSites(paths, "scout"), 1);
    assert.equal(readRules(paths, "scout", { identity }).rules.some((rule) => rule.kind === "browser-site"), false);
    assert.ok(readRules(paths, "scout", { identity }).rules.length > 0, "other rules stay");
    assert.equal(forgetBrowserSites(paths, "scout"), 0);
  });
});
