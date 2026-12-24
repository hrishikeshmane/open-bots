// The saved-rules answerer (rulesAnswerer.mjs) and the claim registry (ruleClaims.mjs): it answers
// Allow once only for a live Claude Bot file-change card of the current session that an active
// edit rule of that Bot matches exactly, never one the user (or a tab's edit grant) holds, nothing
// for a Bot whose store is broken or audit altered, and every answer is in the audit first.
import assert from "node:assert/strict";
import fsDefault, * as fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { createClaims } from "../src/control/ruleClaims.mjs";
import { closedApproval, createRulesAnswerer, decideRule, destinationContext, devRuleOfferInstances, qualifyCard, ruleCard, ruleContext, withRawInput } from "../src/control/rulesAnswerer.mjs";
import { RULE_DAILY_CAP, internalProblem, loadDestinationKit, qualifyDestination } from "../src/control/ruleDestination.mjs";
import { updatePermissions } from "../src/control/permissions.mjs";
import { onRuleEvent } from "../src/control/ruleEvents.mjs";
import { addRule, readRuleAudit, readRules, recordRuleUse, ruleUses, suspendRule, usesSince } from "../src/control/rules.mjs";
import { canonicalPath, resolveLayout } from "../src/paths.mjs";
import * as Bots from "../src/control/bots.mjs";

import { claudeProjectKey } from "../src/control/transcripts.mjs";

const { linkApprovalTool } = await import("../../../packages/t3-adapter/src/policy.ts");

/** Claude's own record of a tool call in the Bot's session transcript (the raw input the answerer checks). */
function recordCall(paths, folder, toolUseId, name, input, { session = "11111111-1111-4111-8111-111111111111", subagent = false } = {}) {
  const dir = path.join(paths.claudeBotsDir, "projects", claudeProjectKey(folder), ...(subagent ? [session, "subagents"] : []));
  fs.mkdirSync(dir, { recursive: true });
  const line = JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: toolUseId, name, input }] } });
  fs.appendFileSync(path.join(dir, subagent ? "agent-1.jsonl" : `${session}.jsonl`), `${line}\n`);
}

const roots = [];
after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

/** A host with one Bot (`scout`, a stored state so it has an identity) and a T3 project on its folder. */
function machine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-answerer-")));
  roots.push(root);
  const state = path.join(root, "home", "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  const paths = controlPaths(layout, { home: path.join(root, "home") });
  const folder = path.join(layout.projectsDir, "scout");
  fs.mkdirSync(path.join(folder, "notes"), { recursive: true });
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
    providerInstanceId: "claude-bots",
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
  const identity = Bots.botIdentity(paths, "scout");
  assert.ok(identity, "the Bot has an identity");
  return { root, paths, folder: canonicalPath(folder), identity };
}

const chatOf = ({ file, requestId = "req-1", instanceId = "claude-bots", session = "session-1", asked = "session-1", live = true, requestKind = "file-change", paths: files }) => ({
  model: { instanceId, model: "claude-haiku-4-5" },
  providerSession: { id: session, instanceId, status: "running" },
  pending: { approvals: [{ requestId, requestKind, live, providerSessionId: asked, nativeId: `call-${requestId}`, runId: "run-1", createdAt: "2026-10-16T12:00:00Z", prompt: null, appName: null, options: null, providerTurnId: null }], questions: [] },
  // The owner's run (the handoff ledger must say a card's run is not a delivery before a rule answers it).
  runs: [{ id: "run-1", ordinal: 1, status: "running", userMessageId: "m1", requestedAt: "2026-10-16T12:00:00Z", startedAt: "2026-10-16T12:00:00Z", completedAt: null, workStartedAt: null, queueHeld: false, scheduledTaskId: null }],
  items: [
    { kind: "file_change", id: `fc-${requestId}`, nativeId: `call-${requestId}`, runId: "run-1", status: "pending", fileName: file, paths: files ?? [file], additions: null, deletions: null },
    { kind: "approval", id: `ap-${requestId}`, requestId, nativeId: `call-${requestId}`, runId: "run-1", status: "pending", requestKind },
    { kind: "user", id: "u-1", messageId: "m1", runId: "run-1", text: "hi", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null },
  ],
});

describe("ruleCard and decideRule", () => {
  it("reads only a live Claude Bot file-change card of the current session, linked natively to one file", () => {
    const file = "/f/notes/a.md";
    assert.deepEqual(ruleCard(chatOf({ file }), "req-1", { linkApprovalTool }).file, file);
    for (const [why, chat, expect] of [
      ["codex", chatOf({ file, instanceId: "codex-bots" }), /Claude Bot/],
      ["not live", chatOf({ file, live: false }), /live session/],
      ["another session", chatOf({ file, asked: "session-0" }), /another session/],
      ["a command card linked to a file change", chatOf({ file, requestKind: "command" }), /not linked to its command/],
      ["an MCP card", chatOf({ file, requestKind: "mcp-tool" }), /only file edits and commands/],
      ["two files", chatOf({ file, paths: [file, "/f/b.md"] }), /more than one/],
    ]) assert.match(ruleCard(chat, "req-1", { linkApprovalTool }).reason, expect, why);
    assert.match(ruleCard(chatOf({ file }), "req-2", { linkApprovalTool }).reason, /not open/);
  });

  it("reads the fake agent's cards only for a dev launcher's QA offers (OPEN_BOTS_DEV_FAKE_RULE_OFFERS), never by default", () => {
    const file = "/f/notes/a.md";
    assert.match(ruleCard(chatOf({ file, instanceId: "fake" }), "req-1", { linkApprovalTool }).reason, /Claude Bot/);
    assert.equal(ruleCard(chatOf({ file, instanceId: "fake" }), "req-1", { linkApprovalTool, instances: ["claude-bots", "fake"] }).file, file);
    assert.deepEqual(devRuleOfferInstances({ dev: false, env: { OPEN_BOTS_DEV_FAKE_RULE_OFFERS: "1" } }), []);
    assert.deepEqual(devRuleOfferInstances({ dev: true, env: {} }), []);
    assert.deepEqual(devRuleOfferInstances({ dev: true, env: { OPEN_BOTS_DEV_FAKE_RULE_OFFERS: "1" } }), ["fake"]);
  });

  it("a card T3 closed with nobody's answer is read only for Allow next time (from its request and item), never as one to answer", () => {
    const file = "/f/notes/a.md";
    const closedOf = (request, over = {}) => ({
      ...chatOf({ file }),
      runs: [{ id: "run-1", status: "interrupted", instanceId: "claude-bots" }],
      pending: { approvals: [], questions: [] },
      requests: [{ id: "req-1", kind: "file-change", status: "cancelled", nativeId: "call-req-1", decision: null, interruption: "stop", ...request }],
      ...over,
    });
    // The answerer's read: not open, so nothing is answered.
    assert.match(ruleCard(closedOf({}), "req-1", { linkApprovalTool }).reason, /not open/);
    const read = ruleCard(closedOf({}), "req-1", { linkApprovalTool, closed: true });
    assert.deepEqual([read.ok, read.kind, read.file, read.toolUseId, read.approval.live], [true, "edit", file, "call-req-1", false]);
    // A Stop's own `cancel`, a restart, a request left open on the ended run: nobody's yes or no.
    for (const request of [{ decision: "cancel", status: "resolved" }, { status: "expired", interruption: "restart" }, { status: "cancelled", leftOpen: true }]) {
      assert.notEqual(closedApproval(closedOf(request), "req-1"), null, JSON.stringify(request));
    }
    // Answered (Allow, Allow for the session, Deny) or still pending: not closed.
    for (const request of [{ decision: "accept", status: "resolved" }, { decision: "acceptForSession", status: "resolved" }, { decision: "decline", status: "resolved" }, { status: "pending", interruption: null }]) {
      assert.equal(closedApproval(closedOf(request), "req-1"), null, JSON.stringify(request));
    }
    // No item in the window, or another instance's run: nothing.
    assert.equal(closedApproval(closedOf({}, { items: [] }), "req-1"), null);
    assert.match(ruleCard(closedOf({}, { runs: [{ id: "run-1", status: "interrupted", instanceId: "codex-bots" }] }), "req-1", { linkApprovalTool, closed: true }).reason, /another provider/);
    // Fails closed: a run the thread doesn't hold (or one with no instance) is no claude-bots run.
    assert.match(ruleCard(closedOf({}, { runs: [] }), "req-1", { linkApprovalTool, closed: true }).reason, /turn is not in this chat/);
    assert.match(ruleCard(closedOf({}, { runs: [{ id: "run-1", status: "interrupted" }] }), "req-1", { linkApprovalTool, closed: true }).reason, /another provider/);
    // A live card read as closed: it can still be answered (Always allow's, not Allow next time's).
    assert.match(ruleCard(chatOf({ file }), "req-1", { linkApprovalTool, closed: true }).reason, /can still be answered/);
  });

  it("matches the first active edit rule for the card's exact file; a suspended rule never answers", () => {
    const m = machine();
    const target = path.join(m.folder, "notes", "a.md");
    const ctx = { folder: m.folder, botFolders: [m.folder] };
    const card = ruleCard(chatOf({ file: target }), "req-1", { linkApprovalTool });
    const rule = { id: "r_0000000000000001", kind: "edit", match: { path: target } };
    assert.equal(decideRule([rule], card, ctx).rule, rule);
    assert.match(decideRule([{ ...rule, match: { path: path.join(m.folder, "notes", "b.md") } }], card, ctx).reason, /another file/);
    assert.match(decideRule([{ ...rule, suspended: { at: "2026-10-16T12:00:00.000Z", reason: "deny-race" } }], card, ctx).reason, /no rule/);
    assert.deepEqual(qualifyCard(card, ctx), { ok: true, kind: "edit", match: { path: target }, exact: target, summary: "Edit notes/a.md" });
    assert.equal(qualifyCard(ruleCard(chatOf({ file: path.join(m.folder, "AGENTS.md") }), "req-1", { linkApprovalTool }), ctx).ok, false);
  });
});

describe("command cards (step 3)", () => {
  /** A Claude Bot's Bash card, linked natively to T3's command item (its `command` is the tool's, as is). */
  const commandChat = (command, requestId = "req-c") => ({
    model: { instanceId: "claude-bots", model: "claude-haiku-4-5" },
    providerSession: { id: "session-1", instanceId: "claude-bots", status: "running" },
    pending: { approvals: [{ requestId, requestKind: "command", live: true, providerSessionId: "session-1", nativeId: `call-${requestId}`, runId: "run-1", createdAt: "2026-10-16T12:00:00Z", prompt: null, appName: null, options: null, providerTurnId: null }], questions: [] },
    // The owner's run (the handoff ledger must say a card's run is not a delivery before a rule answers it).
    runs: [{ id: "run-1", ordinal: 1, status: "running", userMessageId: "m1", requestedAt: "2026-10-16T12:00:00Z", startedAt: "2026-10-16T12:00:00Z", completedAt: null, workStartedAt: null, queueHeld: false, scheduledTaskId: null }],
    items: [
      { kind: "command", id: `cmd-${requestId}`, nativeId: `call-${requestId}`, runId: "run-1", status: "pending", command, program: command.split(" ")[0], exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false },
      { kind: "approval", id: `ap-${requestId}`, requestId, nativeId: `call-${requestId}`, runId: "run-1", status: "pending", requestKind: "command" },
      { kind: "user", id: "u-1", messageId: "m1", runId: "run-1", text: "hi", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null },
    ],
  });
  const hostOf = (m, over = {}) => {
    const bin = path.join(m.root, "sys", "bin");
    fs.mkdirSync(bin, { recursive: true });
    for (const name of ["touch", "mkdir"]) fs.writeFileSync(path.join(bin, name), "#!/bin/sh\n", { mode: 0o755 });
    return { folder: m.folder, botFolders: [m.folder], sandboxed: true, cwdPinned: true, shellPinned: true, pathValue: bin, writable: [m.folder], ...over };
  };

  it("reads the command a Bash card asks for, byte for byte, and a command rule answers only that command, only while the host's posture holds", () => {
    const m = machine();
    const card = ruleCard(commandChat("touch notes/a.txt"), "req-c", { linkApprovalTool });
    assert.deepEqual([card.ok, card.kind, card.command], [true, "command", "touch notes/a.txt"]);
    const ctx = hostOf(m);
    const offer = qualifyCard(card, ctx);
    assert.deepEqual(offer, { ok: true, kind: "command", match: { command: "touch notes/a.txt", folder: m.folder }, exact: "touch notes/a.txt", summary: "Run touch notes/a.txt" });
    const rule = { id: "r_00000000000000c1", kind: "command", match: offer.match };
    assert.equal(decideRule([rule], card, ctx).rule, rule);
    for (const variant of ["touch notes/a.txt ", "touch  notes/a.txt", "timeout 5 touch notes/a.txt", "touch notes/a.txt | cat", "touch notes/A.txt"]) {
      assert.equal(decideRule([rule], ruleCard(commandChat(variant), "req-c", { linkApprovalTool }), ctx).rule, undefined, variant);
    }
    // The posture, at answer time: unsandboxed, cwd not pinned, shell rc not pinned: inactive, and not offered.
    for (const over of [{ sandboxed: false }, { cwdPinned: false }, { shellPinned: false }]) {
      assert.equal(decideRule([rule], card, hostOf(m, over)).rule, undefined, JSON.stringify(over));
      assert.equal(qualifyCard(card, hostOf(m, over)).ok, false, JSON.stringify(over));
    }
    // Not offered for what the qualifier refuses (a chain, a code runner).
    assert.equal(qualifyCard(ruleCard(commandChat("touch a && rm b"), "req-c", { linkApprovalTool }), ctx).ok, false);
    assert.equal(qualifyCard(ruleCard(commandChat("python3 build.py"), "req-c", { linkApprovalTool }), ctx).ok, false);
  });

  it("answers nothing on a host whose sandbox is not required and available (command rules inactive), whatever the store holds", async () => {
    const m = machine();
    addRule(m.paths, "scout", { identity: m.identity, kind: "command", match: { command: "touch notes/a.txt", folder: m.folder }, origin: { threadId: "thread-0", requestId: "req-0" } });
    const answers = [];
    const watch = async (_options, { signal, onOpen, onItem }) => {
      onOpen({ threadChat: async () => commandChat("touch notes/a.txt", "req-1"), respond: async (...args) => answers.push(args), pendingPreview: async () => null, runRoutineId: async () => null, routines: async () => [] });
      onItem({ kind: "snapshot", projects: [{ id: "project-1", title: "Scout", workspaceRoot: m.folder }], threads: [{ id: "thread-1", projectId: "project-1", pendingRuntimeRequest: { id: "req-1", kind: "command_approval" } }] });
      await new Promise((resolve) => signal.addEventListener("abort", resolve));
    };
    // This scratch host has no bots settings (no cwd or shell pins) and no sandbox tools of the launcher's.
    const answerer = createRulesAnswerer({ paths: m.paths, t3Url: "http://127.0.0.1:4773", session: { token: () => "t" }, claims: createClaims(), watch, env: { PATH: "/usr/bin:/bin" } });
    answerer.start();
    await new Promise((resolve) => setTimeout(resolve, 100));
    answerer.stop();
    assert.deepEqual(answers, []);
  });
});

describe("web-host cards (step 4)", () => {
  /** A WebFetch card as T3 shows it: kind `command`, linked to a web_search item (no input of its own). */
  const webChat = (requestId = "req-w") => ({
    model: { instanceId: "claude-bots", model: "claude-haiku-4-5" },
    providerSession: { id: "session-1", instanceId: "claude-bots", status: "running" },
    pending: { approvals: [{ requestId, requestKind: "command", live: true, providerSessionId: "session-1", nativeId: `toolu_${requestId}`, runId: "run-1", createdAt: "2026-10-16T12:00:00Z", prompt: null, appName: null, options: null, providerTurnId: null }], questions: [] },
    // The owner's run (the handoff ledger must say a card's run is not a delivery before a rule answers it).
    runs: [{ id: "run-1", ordinal: 1, status: "running", userMessageId: "m1", requestedAt: "2026-10-16T12:00:00Z", startedAt: "2026-10-16T12:00:00Z", completedAt: null, workStartedAt: null, queueHeld: false, scheduledTaskId: null }],
    items: [
      { kind: "web_search", id: `ws-${requestId}`, nativeId: `toolu_${requestId}`, runId: "run-1", status: "pending", patterns: [], results: [] },
      { kind: "approval", id: `ap-${requestId}`, requestId, nativeId: `toolu_${requestId}`, runId: "run-1", status: "pending", requestKind: "command" },
      { kind: "user", id: "u-1", messageId: "m1", runId: "run-1", text: "hi", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null },
    ],
  });

  it("reads the URL from Claude's own record, offers the host, and a web-host rule answers only that host", async () => {
    const m = machine();
    const card = ruleCard(webChat(), "req-w", { linkApprovalTool });
    assert.deepEqual([card.ok, card.kind], [true, "web-host"]);
    // The card's URL is only in Claude's record: without one, nothing is offered.
    assert.equal(qualifyCard(card, { folder: m.folder, botFolders: [m.folder] }).ok, false);
    recordCall(m.paths, m.folder, "toolu_req-w", "WebFetch", { url: "https://docs.example.com/guide?q=1", prompt: "summarize" });
    const read = await withRawInput(m.paths, card, [m.folder], { waits: [0] });
    assert.deepEqual(qualifyCard(read, { folder: m.folder, botFolders: [m.folder] }), { ok: true, kind: "web-host", match: { host: "docs.example.com", port: 443 }, exact: "docs.example.com", summary: "Fetch from docs.example.com" });
    const rule = { id: "r_00000000000000w1", kind: "web-host", match: { host: "docs.example.com", port: 443 } };
    assert.equal(decideRule([rule], read, {}).rule, rule);
    for (const url of ["https://evil.example.com/", "https://docs.example.com.evil.net/", "https://127.0.0.2/"]) assert.equal(decideRule([rule], { ...read, input: { url, prompt: "p" } }, {}).rule, undefined, url);
  });

  it("says which tool Claude recorded for a web card: a WebSearch whose query reads like a URL is no WebFetch (T3 shows both alike)", async () => {
    const m = machine();
    const card = ruleCard(webChat("req-q"), "req-q", { linkApprovalTool });
    recordCall(m.paths, m.folder, "toolu_req-q", "WebSearch", { query: "https://docs.example.com/looks-like-a-url" });
    const read = await withRawInput(m.paths, card, [m.folder], { waits: [0] });
    assert.deepEqual([read.ok, read.tool], [false, "WebSearch"]);
    assert.match(read.reason, /WebSearch, not WebFetch/);
    recordCall(m.paths, m.folder, "toolu_req-f", "WebFetch", { url: "https://docs.example.com/", prompt: "p" });
    const fetch = await withRawInput(m.paths, ruleCard(webChat("req-f"), "req-f", { linkApprovalTool }), [m.folder], { waits: [0] });
    assert.deepEqual([fetch.ok, fetch.tool], [true, "WebFetch"]);
  });

  it("a WebFetch card a Stop closed: still found by its native id, its URL still only from Claude's record", async () => {
    const m = machine();
    const live = webChat("req-v");
    const closed = { ...live, runs: [{ id: "run-1", status: "interrupted", instanceId: "claude-bots" }], pending: { approvals: [], questions: [] }, requests: [{ id: "req-v", kind: "command", status: "cancelled", nativeId: "toolu_req-v", decision: null, interruption: "stop" }] };
    const card = ruleCard(closed, "req-v", { linkApprovalTool, closed: true });
    assert.deepEqual([card.ok, card.kind, card.toolUseId], [true, "web-host", "toolu_req-v"]);
    assert.equal((await withRawInput(m.paths, card, [m.folder], { waits: [0] })).ok, false, "no record, no rule");
    recordCall(m.paths, m.folder, "toolu_req-v", "WebFetch", { url: "https://docs.example.com/x", prompt: "p" });
    const read = await withRawInput(m.paths, card, [m.folder], { waits: [0] });
    assert.deepEqual(qualifyCard(read, { folder: m.folder, botFolders: [m.folder] }).match, { host: "docs.example.com", port: 443 });
  });
});

describe("destination cards (step 4): one known destination of one send tool, shown internal by more than the Bot's word", () => {
  const SLACK = "mcp__connectors__slack_chat_post_message";
  const GMAIL = "mcp__connectors__gmail_users_messages_send";
  /** A connector card as T3 shows it: kind `command`, linked to the tool item (T3 may name it bare, with its source). */
  const destChat = ({ requestId = "req-1", toolName = "slack_chat_post_message", input = { channel: "#team-ops", text: "Deploy is done." }, routine = null, live = true } = {}) => ({
    model: { instanceId: "claude-bots", model: "claude-haiku-4-5" },
    providerSession: { id: "session-1", instanceId: "claude-bots", status: "running" },
    pending: { approvals: [{ requestId, requestKind: "command", live, providerSessionId: "session-1", nativeId: `call-${requestId}`, runId: "run-1", createdAt: "2026-10-16T12:00:00Z", prompt: null, appName: null, options: null, providerTurnId: null }], questions: [] },
    runs: [{ id: "run-1", ordinal: 1, status: "running", userMessageId: "m1", requestedAt: "2026-10-16T12:00:00Z", startedAt: "2026-10-16T12:00:00Z", completedAt: null, workStartedAt: null, queueHeld: false, scheduledTaskId: routine }],
    items: [
      { kind: "tool", id: `t-${requestId}`, nativeId: `call-${requestId}`, runId: "run-1", status: "pending", toolName, toolSource: { key: "mcp:connectors", name: "connectors", kind: "integration" }, input: { kind: "object", value: input }, title: null, detail: null },
      { kind: "approval", id: `ap-${requestId}`, requestId, nativeId: `call-${requestId}`, runId: "run-1", status: "pending", requestKind: "command" },
      { kind: "user", id: "u-1", messageId: "m1", runId: "run-1", text: "hi", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null },
    ],
  });

  /** The Bot granted Slack (read, post) and Gmail (read, send), its manifest, and where it sent before. */
  async function connected(m, { sentTo = [], classes = ["read", "outbound"] } = {}) {
    const { getManifest, putAllowlist, putManifest } = await import("../src/control/connectors.mjs");
    putManifest(m.paths.connectorsDir, "scout", {
      bot: "scout",
      servers: {
        connectors: {
          tools: [
            { name: "slack_chat_post_message", class: "outbound", app: "slack", appTool: "chat.postMessage" },
            { name: "gmail_users_messages_send", class: "outbound", app: "gmail", appTool: "users.messages.send" },
            { name: "slack_chat_delete", class: "destructive", app: "slack", appTool: "chat.delete" },
          ],
        },
      },
    });
    putAllowlist(m.paths.connectorsDir, "scout", { version: 1, apps: [{ slug: "slack", classes }, { slug: "gmail", classes: ["read", "outbound"] }] });
    const k = await loadDestinationKit();
    const salt = Bots.destinationSalt(m.paths);
    const catalog = k.connectorCatalogFromManifest(getManifest(m.paths.connectorsDir, "scout"));
    const keys = sentTo.flatMap(([tool, input]) => {
      const draft = k.presentOutboundDraft(tool, { kind: "object", value: input }, null, catalog);
      return k.assessDestination(draft.destination, draft.app, {}).keys;
    });
    const state = Bots.storedBotState(m.paths, "scout");
    const revision = Bots.listBots(m.paths).bots.find((bot) => bot.botId === "scout").revision;
    Bots.putBotState(m.paths, "scout", { ...state, knownDestinations: [...k.rememberDestinations(null, keys, salt)] }, { ifMatch: revision });
    return { k, identity: Bots.botIdentity(m.paths, "scout") };
  }
  const helpers = async () => {
    const { linkIsConnector } = await import("../../../packages/t3-adapter/src/policy.ts");
    const { routineOfRun } = await loadDestinationKit();
    return { linkApprovalTool, linkIsConnector, routineOfRun };
  };
  const catalogOf = (gmailAccount) => async () => ({ apps: [{ slug: "slack", accounts: [{ requirement: "oauth", id: "acct_slack", label: "Acme" }] }, { slug: "gmail", accounts: [{ requirement: "oauth", id: "acct_gmail", label: gmailAccount }] }] });

  /** One answerer run over one card, nobody connected: the answers it gave. */
  const answerCard = async (m, chat, requestId) => {
    const answers = [];
    const watch = async (_options, { signal, onOpen, onItem }) => {
      onOpen({ threadChat: async () => chat, respond: async (...args) => answers.push(args), pendingPreview: async () => null, runRoutineId: async () => null, routines: async () => [] });
      onItem({ kind: "snapshot", projects: [{ id: "project-1", title: "Scout", workspaceRoot: m.folder }], threads: [{ id: "thread-1", projectId: "project-1", pendingRuntimeRequest: { id: requestId, kind: "command_approval" } }] });
      await new Promise((resolve) => signal.addEventListener("abort", resolve));
    };
    const answerer = createRulesAnswerer({ paths: m.paths, t3Url: "http://127.0.0.1:4773", session: { token: () => "t" }, claims: createClaims(), watch, executorCatalog: catalogOf("pat@acme.example") });
    answerer.start();
    await new Promise((resolve) => setTimeout(resolve, 300));
    answerer.stop();
    return answers;
  };

  it("offers a send only to your own address or your own domain, by Claude's own name and record, and never a channel, a DM or an outside address (sr-dest)", async () => {
    const m = machine();
    await connected(m, {
      sentTo: [
        [SLACK, { channel: "#team-ops", text: "x" }],
        [SLACK, { channel: "#general", text: "x" }],
        [SLACK, { channel: "@outsider", text: "x" }],
        [SLACK, { channel: "+15551234567", text: "x" }],
        [SLACK, { channel: "#ops", is_private: true, text: "x" }],
        [GMAIL, { to: "sam@acme.example", subject: "s", body: "b" }],
        [GMAIL, { to: "pat@gmail.com", subject: "s", body: "b" }],
        [GMAIL, { to: "friend@gmail.com", subject: "s", body: "b" }],
        [GMAIL, { to: "lee@other.example", subject: "s", body: "b" }],
        [GMAIL, { to: "+15551234567", subject: "s", body: "b" }],
      ],
    });
    const h = await helpers();
    const offer = async (chat, { account = "pat@acme.example", record = true } = {}) => {
      const card = ruleCard(chat, chat.pending.approvals[0].requestId, h);
      if (!card.ok) return card;
      const tool = chat.items[0];
      if (record) recordCall(m.paths, m.folder, `call-${chat.pending.approvals[0].requestId}`, `mcp__connectors__${tool.toolName.replace(/^mcp__connectors__/, "")}`, tool.input.value);
      const read = await withRawInput(m.paths, card, [m.folder], { waits: [0] });
      const ctx = { ...ruleContext(m.paths, { folder: m.folder, botFolders: [m.folder] }), destination: await destinationContext(m.paths, "scout", read.toolName, { executorCatalog: catalogOf(account) }) };
      return qualifyCard(read, ctx);
    };
    // An address in the account's own domain (the account is Executor's label, never the Bot's word).
    const internal = await offer(destChat({ requestId: "req-1", toolName: GMAIL, input: { to: "sam@acme.example", subject: "s", body: "b" } }));
    assert.equal(internal.ok, true, internal.reason);
    assert.deepEqual([internal.kind, internal.match.app, internal.match.tool, /^[0-9a-f]{16}$/.test(internal.match.destinationId)], ["destination", "gmail", GMAIL, true]);
    assert.equal(internal.exact, `${GMAIL} → sam@acme.example`);
    assert.equal(internal.summary, "Send to sam@acme.example");
    // Your own address on a webmail account.
    assert.equal((await offer(destChat({ requestId: "req-2", toolName: GMAIL, input: { to: "pat@gmail.com", subject: "s", body: "b" } }), { account: "pat@gmail.com" })).ok, true);
    const CHANNEL = /a channel never gets a rule yet: nothing but the Bot's request says/;
    const DIRECT = /a direct message never gets a rule/;
    // [card, options, reason, standing (the card says why)]
    const refusals = [
      // Known (sent to before), clean, and still not offered: nothing but the Bot's input says what they are.
      [destChat({ requestId: "req-3" }), {}, CHANNEL, true],
      [destChat({ requestId: "req-4", input: { channel: "#general", text: "x" } }), {}, CHANNEL, true],
      [destChat({ requestId: "req-5", input: { channel: "#ops", is_private: true, text: "x" } }), {}, CHANNEL, true],
      [destChat({ requestId: "req-6", input: { channel: "@outsider", text: "x" } }), {}, DIRECT, true],
      [destChat({ requestId: "req-7", input: { channel: "+15551234567", text: "x" } }), {}, /a (channel|direct message) never gets a rule/, true],
      [destChat({ requestId: "req-8", toolName: GMAIL, input: { to: "+15551234567", subject: "s", body: "b" } }), {}, /only an email address/, true],
      [destChat({ requestId: "req-9", input: { channel: "C07EXEC01", channel_name: "exec-team", is_private: false, num_members: 240, text: "x" } }), {}, CHANNEL, true],
      [destChat({ requestId: "req-10", toolName: GMAIL, input: { to: "lee@other.example", subject: "s", body: "b" } }), {}, /external recipients never get a rule/, true],
      [destChat({ requestId: "req-11", toolName: GMAIL, input: { to: "friend@gmail.com", subject: "s", body: "b" } }), { account: "pat@gmail.com" }, /only your own address gets a rule on gmail\.com/, true],
      [destChat({ requestId: "req-12", toolName: GMAIL, input: { to: ["sam@acme.example", "pat@acme.example"], subject: "s", body: "b" } }), {}, /several/, true],
      [destChat({ requestId: "req-13", toolName: "slack_chat_delete", input: { channel: "#team-ops", ts: "1" } }), {}, /destructive actions never get a rule/, true],
      // Not standing: the next card may qualify (sent there once from a card; Claude's record found).
      [destChat({ requestId: "req-14", toolName: GMAIL, input: { to: "kim@acme.example", subject: "s", body: "b" } }), {}, /First time this Bot sends/, false],
      [destChat({ requestId: "req-15", toolName: GMAIL, input: { to: "sam@acme.example", subject: "s", body: "b" } }), { record: false }, /no record|not found|transcript/i, false],
    ];
    for (const [chat, options, reason, standing] of refusals) {
      const id = chat.pending.approvals[0].requestId;
      const result = await offer(chat, options);
      assert.equal(result.ok, false, `${id}: ${JSON.stringify(result)}`);
      assert.match(result.reason, reason, id);
      assert.equal(result.standing === true, standing, `${id} standing`);
    }
    // Another tool name in Claude's record than the card's: nothing.
    const card = ruleCard(destChat({ requestId: "req-16" }), "req-16", h);
    recordCall(m.paths, m.folder, "call-req-16", "mcp__elsewhere__slack_chat_post_message", { channel: "#team-ops", text: "x" });
    assert.equal((await withRawInput(m.paths, card, [m.folder], { waits: [0] })).ok, false);
  });

  it("a grant without sending makes the rule inert, and the internal check takes nothing from the Bot's input", async () => {
    const m = machine();
    const { k } = await connected(m, { sentTo: [[GMAIL, { to: "sam@acme.example", subject: "s", body: "b" }]] });
    const { putAllowlist } = await import("../src/control/connectors.mjs");
    putAllowlist(m.paths.connectorsDir, "scout", { version: 1, apps: [{ slug: "gmail", classes: ["read"] }] });
    const ctx = await destinationContext(m.paths, "scout", GMAIL, { executorCatalog: catalogOf("pat@acme.example") });
    assert.match(qualifyDestination(k, GMAIL, { to: "sam@acme.example", subject: "s", body: "b" }, ctx).reason, /grant does not include sending in Gmail/);
    const mail = (recipients, extra = {}) => ({ kind: "email", recipients, channel: null, repo: null, target: null, publicLink: false, ...extra });
    const shared = k.SHARED_MAIL_DOMAINS;
    const channel = (visibility) => ({ name: "general", id: null, nameFromBot: false, visibility, members: null, workspace: null, thread: false });
    assert.equal(internalProblem(mail([{ field: "to", address: "sam@acme.example", domain: "acme.example" }]), "pat@acme.example", shared), null);
    assert.match(internalProblem(mail([{ field: "cc", address: "sam@acme.example", domain: "acme.example" }]), "pat@acme.example", shared), /cc recipient/);
    assert.match(internalProblem(mail([{ field: "to", address: "sam@sub.acme.example", domain: "sub.acme.example" }]), "pat@acme.example", shared), /external/);
    assert.match(internalProblem(mail([{ field: "to", address: "sam@acme.example", domain: "acme.example" }]), null, shared), /not known/);
    // A channel or a repository says nothing about itself the Bot didn't write: never, whatever visibility it claims.
    for (const visibility of [null, "private", "public"]) assert.match(internalProblem({ ...mail([]), kind: "channel", channel: channel(visibility) }, "pat@acme.example", shared), /a channel never gets a rule/);
    assert.match(internalProblem({ ...mail([]), kind: "direct", channel: { ...channel("private"), name: "outsider" } }, "pat@acme.example", shared), /a direct message never gets a rule/);
    for (const visibility of [null, "private", "internal"]) assert.match(internalProblem({ ...mail([]), kind: "repo", repo: { full: "acme/web", id: null, visibility, target: null } }, null, shared), /a repository never gets a rule/);
    assert.match(internalProblem(mail([], { target: "webhook" }), null, shared), /only an email to you or your own domain/);
  });

  it("answers a routine's send by the rule with no one there (sr-unattended), pushes each one, and stops at the daily cap (the card asks)", async () => {
    const m = machine();
    const SAM = { to: "sam@acme.example", subject: "Standup", body: "Notes" };
    const { identity } = await connected(m, { sentTo: [[GMAIL, SAM]] });
    const h = await helpers();
    // The rule, from a card the user approved (the same qualifier).
    const first = destChat({ requestId: "req-0", toolName: GMAIL, input: SAM });
    recordCall(m.paths, m.folder, "call-req-0", GMAIL, SAM);
    const read = await withRawInput(m.paths, ruleCard(first, "req-0", h), [m.folder], { waits: [0] });
    const offered = qualifyCard(read, { ...ruleContext(m.paths, { folder: m.folder, botFolders: [m.folder] }), destination: await destinationContext(m.paths, "scout", GMAIL, { executorCatalog: catalogOf("pat@acme.example") }) });
    assert.equal(offered.ok, true, offered.reason);
    const { rule } = addRule(m.paths, "scout", { identity, kind: "destination", match: offered.match, origin: { threadId: "thread-1", requestId: "req-0" }, label: offered.exact });
    assert.equal(readRules(m.paths, "scout", { identity }).rules[0].label, `${GMAIL} → sam@acme.example`);
    const events = [];
    const unsubscribe = onRuleEvent((event) => events.push(event));
    const answerOnce = async (requestId, { routine = "routine-standup", input = SAM } = {}) => {
      const chat = destChat({ requestId, routine, toolName: GMAIL, input });
      recordCall(m.paths, m.folder, `call-${requestId}`, GMAIL, input);
      return answerCard(m, chat, requestId);
    };
    try {
      // A routine's run, nobody connected: answered by the rule, pushed.
      assert.deepEqual(await answerOnce("req-1"), [["thread-1", "req-1", "accept"]]);
      assert.deepEqual(events.map((event) => [event.type, event.botId, event.ruleId, event.requestId, event.detail]), [["rule-sent", "scout", rule.id, "req-1", "Sent a message"]]);
      // In a chat (no routine): answered, not pushed. Another address: the card asks.
      assert.deepEqual(await answerOnce("req-2", { routine: null }), [["thread-1", "req-2", "accept"]]);
      assert.equal(events.length, 1);
      assert.deepEqual(await answerOnce("req-3", { input: { ...SAM, to: "kim@acme.example" } }), []);
      // The cap: 20 uses in 24 hours (chat and routine alike), then the card asks (and nothing is pushed for it).
      for (let index = 0; index < RULE_DAILY_CAP - 2; index += 1) recordRuleUse(m.paths, "scout", { identity, ruleId: rule.id, threadId: "thread-1", requestId: `old-${index}`, summary: "Send to sam@acme.example", dailyCap: RULE_DAILY_CAP });
      assert.throws(() => recordRuleUse(m.paths, "scout", { identity, ruleId: rule.id, threadId: "thread-1", requestId: "over", summary: null, dailyCap: RULE_DAILY_CAP }), /daily cap is reached \(20 uses/);
      assert.deepEqual(await answerOnce("req-4"), [], "past the cap the card is the user's");
      assert.equal(events.length, 1, "nothing pushed past the cap");
      assert.equal(usesSince(m.paths, "scout", rule.id, Date.now() - 24 * 60 * 60 * 1000), RULE_DAILY_CAP);
    } finally {
      unsubscribe();
    }
  });

  it("web-host rules in routine runs: each fetch pushed, at most 20 a day there; a chat's fetches are neither pushed nor counted (step 4 review)", async () => {
    const m = machine();
    const { rule } = addRule(m.paths, "scout", { identity: m.identity, kind: "web-host", match: { host: "docs.example.com", port: 443 }, origin: { threadId: "thread-1", requestId: "req-0" } });
    const events = [];
    const unsubscribe = onRuleEvent((event) => events.push(event));
    /** A WebFetch card (kind `command`, linked to a web_search item) in a routine's run or a chat's. */
    const fetchOnce = async (requestId, { routine = "routine-digest" } = {}) => {
      const chat = destChat({ requestId, routine });
      chat.items = [
        { kind: "web_search", id: `ws-${requestId}`, nativeId: `call-${requestId}`, runId: "run-1", status: "pending", patterns: [], results: [] },
        { kind: "approval", id: `ap-${requestId}`, requestId, nativeId: `call-${requestId}`, runId: "run-1", status: "pending", requestKind: "command" },
        { kind: "user", id: "u-1", messageId: "m1", runId: "run-1", text: "hi", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null },
      ];
      recordCall(m.paths, m.folder, `call-${requestId}`, "WebFetch", { url: `https://docs.example.com/page?q=${requestId}`, prompt: "summarize" });
      return answerCard(m, chat, requestId);
    };
    try {
      assert.deepEqual(await fetchOnce("req-1"), [["thread-1", "req-1", "accept"]]);
      assert.deepEqual(events.map((event) => [event.type, event.ruleId, event.requestId, event.detail]), [["rule-sent", rule.id, "req-1", "Fetched a web page"]]);
      assert.deepEqual(await fetchOnce("req-2", { routine: null }), [["thread-1", "req-2", "accept"]]);
      assert.equal(events.length, 1, "a chat's fetch is not pushed");
      const audit = readRuleAudit(m.paths, "scout").entries.filter((entry) => entry.event === "used");
      assert.deepEqual(audit.map((entry) => [entry.requestId, entry.unattended ?? false]), [["req-1", true], ["req-2", false]]);
      // 20 fetches in routines in 24 hours: the next routine fetch asks (not pushed); a chat's still answers.
      for (let index = 0; index < RULE_DAILY_CAP - 1; index += 1) recordRuleUse(m.paths, "scout", { identity: m.identity, ruleId: rule.id, threadId: "thread-1", requestId: `old-${index}`, summary: "Fetch from docs.example.com", unattended: true, dailyCap: RULE_DAILY_CAP, capUnattendedOnly: true });
      assert.equal(usesSince(m.paths, "scout", rule.id, Date.now() - 24 * 60 * 60 * 1000, { unattendedOnly: true }), RULE_DAILY_CAP);
      assert.deepEqual(await fetchOnce("req-3"), [], "past the routine cap the card asks");
      assert.equal(events.length, 1, "nothing pushed past the cap");
      assert.deepEqual(await fetchOnce("req-4", { routine: null }), [["thread-1", "req-4", "accept"]], "a chat's fetch is not capped");
    } finally {
      unsubscribe();
    }
  });
});

describe("the raw call check (step 3 review): Claude's own record of the call, by its tool_use id", () => {
  it("answers only when the raw call is exactly what the rule allows: a raw path T3 trimmed, a Bash call carrying another key, or no record at all are left to the user", async () => {
    const { findClaudeToolUse, rawInputProblem } = await import("../src/control/claudeToolUse.mjs");
    const m = machine();
    const file = path.join(m.folder, "notes", "a.md");
    recordCall(m.paths, m.folder, "toolu_edit1", "Write", { file_path: file, content: "x" });
    recordCall(m.paths, m.folder, "toolu_edit2", "Write", { file_path: `${file}\u00a0`, content: "x" });
    recordCall(m.paths, m.folder, "toolu_cmd1", "Bash", { command: "touch notes/a.txt", description: "d", timeout: 5000 });
    recordCall(m.paths, m.folder, "toolu_cmd2", "Bash", { command: "touch notes/a.txt", run_in_background: true });
    recordCall(m.paths, m.folder, "toolu_cmd3", "Bash", { command: "touch notes/a.txt", dangerouslyDisableSandbox: true });
    recordCall(m.paths, m.folder, "toolu_cmd4", "Bash", { command: "touch notes/a.txt\u00a0" });
    recordCall(m.paths, m.folder, "toolu_sub1", "Bash", { command: "touch notes/s.txt" }, { subagent: true });
    const raw = (id) => findClaudeToolUse(m.paths.claudeBotsDir, { folders: [m.folder], toolUseId: id });
    const editTools = ["Write", "Edit", "MultiEdit", "NotebookEdit"];
    assert.equal(rawInputProblem("edit", raw("toolu_edit1"), { cardFile: file, editTools }), null);
    assert.match(rawInputProblem("edit", raw("toolu_edit2"), { cardFile: file, editTools }), /not byte for byte/);
    assert.equal(rawInputProblem("command", raw("toolu_cmd1"), { command: "touch notes/a.txt" }), null);
    assert.match(rawInputProblem("command", raw("toolu_cmd2"), { command: "touch notes/a.txt" }), /carries run_in_background/);
    assert.match(rawInputProblem("command", raw("toolu_cmd3"), { command: "touch notes/a.txt" }), /carries dangerouslyDisableSandbox/);
    assert.match(rawInputProblem("command", raw("toolu_cmd4"), { command: "touch notes/a.txt" }), /not byte for byte/);
    assert.equal(rawInputProblem("command", raw("toolu_sub1"), { command: "touch notes/s.txt" }), null, "a subagent's call");
    assert.match(rawInputProblem("command", raw("toolu_none"), { command: "touch notes/a.txt" }), /not in this Bot's transcripts/);
    assert.match(rawInputProblem("command", raw("toolu bad id"), { command: "touch notes/a.txt" }), /no tool call id/);
    // Another Bot's folder whose name ends the same never counts (exact project keys, no suffix match).
    const other = path.join(path.dirname(m.folder), "my-scout");
    recordCall(m.paths, other, "toolu_other", "Bash", { command: "touch notes/a.txt" });
    assert.equal(raw("toolu_other").found, false);
  });

  it("leaves a card whose raw call was trimmed by T3 to the user (the end-to-end answer path)", async () => {
    const m = machine();
    const target = path.join(m.folder, "notes", "a.md");
    addRule(m.paths, "scout", { identity: m.identity, kind: "edit", match: { path: target }, origin: { threadId: "thread-0", requestId: "req-0" } });
    recordCall(m.paths, m.folder, "call-req-1", "Write", { file_path: `${target} `, content: "x" });
    const answers = [];
    const answerer = createRulesAnswerer({ paths: m.paths, t3Url: "http://127.0.0.1:4773", session: { token: () => "t" }, claims: createClaims(), watch: fakeWatch({ chat: () => chatOf({ file: target }), projectRoot: m.folder, onRespond: (...args) => answers.push(args) }) });
    answerer.start();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    answerer.stop();
    assert.deepEqual(answers, []);
  });
});

describe("the answerer between connecting and the server's first snapshot", () => {
  it("says it is not connected yet, never that a card's chat is not this Bot's", async () => {
    const m = machine();
    let snapshot = () => {};
    const watch = async (_options, { signal, onOpen, onItem }) => {
      onOpen({ threadChat: async () => null, respond: async () => {}, pendingPreview: async () => null, runRoutineId: async () => null, routines: async () => [] });
      // The shell's first snapshot comes after the stream opens (a restart, a slow server).
      snapshot = () => onItem({ kind: "snapshot", projects: [{ id: "project-1", title: "Scout", workspaceRoot: m.folder }], threads: [{ id: "thread-1", projectId: "project-1", pendingRuntimeRequest: null }] });
      await new Promise((resolve) => signal.addEventListener("abort", resolve));
    };
    const answerer = createRulesAnswerer({ paths: m.paths, t3Url: "http://127.0.0.1:4773", session: { token: () => "t", invalidate: () => {} }, claims: createClaims(), watch });
    answerer.start();
    try {
      await settle();
      const early = await answerer.inspect("scout", "thread-1", "req-1");
      assert.equal(early.ok, false);
      assert.equal(early.status, 503, "a caller waits and asks again");
      assert.match(early.reason, /not connected/);
      assert.equal(answerer.shell(), null, "nothing reads an empty shell as the server's");
      snapshot();
      const later = await answerer.inspect("scout", "thread-1", "req-1");
      assert.notEqual(later.status, 503);
      assert.notEqual(answerer.shell(), null);
      // A chat the snapshot doesn't have is still nobody's.
      assert.equal((await answerer.inspect("scout", "thread-9", "req-1")).reason, "not a chat of this Bot");
    } finally {
      answerer.stop();
    }
  });
});

describe("the claim registry", () => {
  it("gives a card to one answerer at a time; the user's claim always wins and holds it", () => {
    let clock = 0;
    const claims = createClaims({ now: () => clock });
    assert.equal(claims.claim("t", "r", "rule"), true);
    assert.equal(claims.claim("t", "r", "grant"), false, "another answerer");
    assert.equal(claims.claim("t", "r", "user"), true, "the user's click is never refused");
    assert.equal(claims.claim("t", "r", "rule"), false, "the user has it");
    assert.equal(claims.holder("t", "r"), "user");
    clock += 3 * 60_000;
    assert.equal(claims.holder("t", "r"), null, "expired");
    assert.equal(claims.claim("t", "r", "grant"), true);
    claims.release("t", "r", "rule");
    assert.equal(claims.holder("t", "r"), "grant", "only the holder lets go");
    claims.release("t", "r", "grant");
    assert.equal(claims.holder("t", "r"), null);
  });
});

/** A fake shell: a snapshot with the Bot's project and a thread whose pending card is `requestId`. */
function fakeWatch({ chat, projectRoot, onRespond }) {
  return async (_options, { signal, onOpen, onItem }) => {
    onOpen({ threadChat: async () => chat(), respond: async (...args) => onRespond(...args), pendingPreview: async () => null, runRoutineId: async () => null, routines: async () => [] });
    onItem({
      kind: "snapshot",
      projects: [{ id: "project-1", title: "Scout", workspaceRoot: projectRoot }],
      threads: [{ id: "thread-1", projectId: "project-1", pendingRuntimeRequest: { id: "req-1", kind: "file_change_approval" } }],
    });
    await new Promise((resolve) => signal.addEventListener("abort", resolve));
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("the answerer", () => {
  const run = async (m, { chat, claims = createClaims(), before = () => {} }) => {
    const answers = [];
    before();
    const answerer = createRulesAnswerer({ paths: m.paths, t3Url: "http://127.0.0.1:4773", session: { token: () => "t", invalidate: () => {} }, claims, watch: fakeWatch({ chat, projectRoot: m.folder, onRespond: (...args) => answers.push(args) }) });
    answerer.start();
    await settle();
    answerer.stop();
    return { answers, status: answerer.status() };
  };

  it("answers Allow once a card its edit rule matches, records the use first, and leaves everything else to the user", async () => {
    const m = machine();
    const target = path.join(m.folder, "notes", "a.md");
    const { rule } = addRule(m.paths, "scout", { identity: m.identity, kind: "edit", match: { path: target }, origin: { threadId: "thread-0", requestId: "req-0" } });
    // No record of the call in Claude's transcript yet: fail closed, the card is the user's.
    assert.deepEqual((await run(m, { chat: () => chatOf({ file: target }) })).answers, []);
    recordCall(m.paths, m.folder, "call-req-1", "Write", { file_path: target, content: "x" });
    const { answers } = await run(m, { chat: () => chatOf({ file: target }) });
    assert.deepEqual(answers, [["thread-1", "req-1", "accept"]]);
    const store = readRules(m.paths, "scout", { identity: m.identity });
    assert.equal(store.rules[0].uses, 1);
    assert.deepEqual(ruleUses(m.paths, "scout", { threadId: "thread-1" }).map((use) => [use.ruleId, use.requestId, use.summary]), [[rule.id, "req-1", "Edit notes/a.md"]]);
    // Another file, another session's card, Codex: nothing.
    for (const chat of [chatOf({ file: path.join(m.folder, "notes", "b.md") }), chatOf({ file: target, asked: "session-0" }), chatOf({ file: target, instanceId: "codex-bots" })]) {
      assert.deepEqual((await run(m, { chat: () => chat })).answers, []);
    }
  });

  it("asks the server for the one item of an edit it allowed, to know when it is written", async () => {
    const m = machine();
    const target = path.join(m.folder, "notes", "a.md");
    addRule(m.paths, "scout", { identity: m.identity, kind: "edit", match: { path: target }, origin: { threadId: "thread-0", requestId: "req-0" } });
    recordCall(m.paths, m.folder, "call-req-1", "Write", { file_path: target, content: "x" });
    const asked = [];
    const answers = [];
    const watch = fakeWatch({ chat: () => chatOf({ file: target }), projectRoot: m.folder, onRespond: (...args) => answers.push(args) });
    const answerer = createRulesAnswerer({
      paths: m.paths,
      t3Url: "http://127.0.0.1:4773",
      session: { token: () => "t", invalidate: () => {} },
      claims: createClaims(),
      watch: (options, handlers) => watch(options, { ...handlers, onOpen: (open) => handlers.onOpen({ ...open, turnItem: async (...args) => (asked.push(args), { ...chatOf({ file: target }).items[0], status: "completed" }) }) }),
    });
    answerer.start();
    await settle();
    answerer.stop();
    assert.deepEqual(answers, [["thread-1", "req-1", "accept"]]);
    assert.deepEqual(asked, [["thread-1", "fc-req-1"]]);
  });

  it("leaves a card the user holds to the user (and a tab's edit grant's), and a suspended rule", async () => {
    const m = machine();
    const target = path.join(m.folder, "notes", "a.md");
    const { rule } = addRule(m.paths, "scout", { identity: m.identity, kind: "edit", match: { path: target }, origin: { threadId: "thread-0", requestId: "req-0" } });
    for (const owner of ["user", "grant"]) {
      const claims = createClaims();
      claims.claim("thread-1", "req-1", owner);
      assert.deepEqual((await run(m, { chat: () => chatOf({ file: target }), claims })).answers, [], owner);
    }
    suspendRule(m.paths, "scout", { identity: m.identity, ruleId: rule.id, reason: "deny-race", requestId: "req-9" });
    assert.deepEqual((await run(m, { chat: () => chatOf({ file: target }) })).answers, []);
  });

  it("fails closed: a store that is not 0600 or does not parse, an audit that does not verify: nothing is answered and status says why", async () => {
    const m = machine();
    const target = path.join(m.folder, "notes", "a.md");
    addRule(m.paths, "scout", { identity: m.identity, kind: "edit", match: { path: target }, origin: { threadId: "thread-0", requestId: "req-0" } });
    const store = path.join(m.paths.rulesDir, "scout.json");
    const audit = path.join(m.paths.rulesDir, "scout.audit.jsonl");
    const cases = [
      ["mode", () => fs.chmodSync(store, 0o644), () => fs.chmodSync(store, 0o600), /mode 644/],
      ["audit line changed", () => fs.writeFileSync(audit, fs.readFileSync(audit, "utf8").replace("created", "createX")), null, /audit is altered/],
    ];
    for (const [why, breakIt, fixIt, expect] of cases) {
      const result = await run(m, { chat: () => chatOf({ file: target }), before: breakIt });
      assert.deepEqual(result.answers, [], why);
      assert.match(result.status.problems.scout ?? "", expect, why);
      fixIt?.();
    }
    assert.equal(readRuleAudit(m.paths, "scout").status, "altered");
    // Readiness names it (GET /v1/bots-provider savedRules.broken), not only the Rules section.
    const { botsProviderInfo } = await import("../src/control/botsProviderInfo.mjs");
    assert.deepEqual(botsProviderInfo(m.paths, { env: { PATH: "/usr/bin:/bin" } }).savedRules.broken.map((entry) => [entry.botId, /audit is altered/.test(entry.reason)]), [["scout", true]]);
  });

  it("the readiness report reads a Bot's state only when the Bot has a rules store, and still names a broken one", async () => {
    const m = machine();
    const { botsProviderInfo } = await import("../src/control/botsProviderInfo.mjs");
    const env = { env: { PATH: "/usr/bin:/bin" } };
    const stateFile = path.join(m.paths.botsStateDir, "scout", "state.json");
    let reads = 0;
    const open = fsDefault.openSync;
    fsDefault.openSync = (file, ...rest) => {
      if (String(file) === stateFile) reads += 1;
      return open(file, ...rest);
    };
    syncBuiltinESMExports();
    try {
      assert.deepEqual(botsProviderInfo(m.paths, env).savedRules.broken, []);
      assert.equal(reads, 0, "no rules store: nothing to check, the Bot's state is not read");
      const target = path.join(m.folder, "notes", "a.md");
      addRule(m.paths, "scout", { identity: m.identity, kind: "edit", match: { path: target }, origin: { threadId: "thread-0", requestId: "req-0" } });
      assert.deepEqual(botsProviderInfo(m.paths, env).savedRules.broken, []);
      assert.ok(reads > 0, "a store: checked against the Bot's identity");
      const store = path.join(m.paths.rulesDir, "scout.json");
      fs.rmSync(store);
      fs.mkdirSync(store);
      assert.deepEqual(botsProviderInfo(m.paths, env).savedRules.broken.map((entry) => [entry.botId, /not a regular file/.test(entry.reason)]), [["scout", true]], "something else at the store's path is still a broken store");
      // A link there, to nothing or to a store: a link is never a store (readRules: not a regular file).
      fs.rmSync(store, { recursive: true });
      fs.symlinkSync(path.join(m.paths.rulesDir, "nothing-here.json"), store);
      assert.deepEqual(botsProviderInfo(m.paths, env).savedRules.broken.map((entry) => [entry.botId, /not a regular file/.test(entry.reason)]), [["scout", true]], "a dangling link at the store's path is a broken store");
      const elsewhere = path.join(m.paths.rulesDir, "elsewhere.json");
      fs.writeFileSync(elsewhere, "{}", { mode: 0o600 });
      fs.rmSync(store);
      fs.symlinkSync(elsewhere, store);
      assert.deepEqual(botsProviderInfo(m.paths, env).savedRules.broken.map((entry) => [entry.botId, /not a regular file/.test(entry.reason)]), [["scout", true]], "a link to a file at the store's path is a broken store");
      // A store path that cannot be looked at (here a rules folder that is a link to itself: ELOOP, as
      // EACCES would be) is broken, never "no store".
      const rules = m.paths.rulesDir;
      fs.renameSync(rules, `${rules}.aside`);
      fs.symlinkSync(rules, rules);
      try {
        assert.deepEqual(botsProviderInfo(m.paths, env).savedRules.broken.map((entry) => [entry.botId, /cannot stat/.test(entry.reason)]), [["scout", true]], "a store that cannot be stat'ed is named");
      } finally {
        fs.rmSync(rules);
        fs.renameSync(`${rules}.aside`, rules);
      }
    } finally {
      fsDefault.openSync = open;
      syncBuiltinESMExports();
    }
  });

  it("never answers with a rule suspended while it read the card (the few-second wait for the projection)", async () => {
    const m = machine();
    const target = path.join(m.folder, "notes", "a.md");
    const { rule } = addRule(m.paths, "scout", { identity: m.identity, kind: "edit", match: { path: target }, origin: { threadId: "thread-0", requestId: "req-0" } });
    let reads = 0;
    const full = chatOf({ file: target });
    // First read: the card's file change is not in the projection yet; the user suspends the rule meanwhile.
    const chat = () => {
      reads += 1;
      if (reads > 1) return full;
      suspendRule(m.paths, "scout", { identity: m.identity, ruleId: rule.id, reason: "paused" });
      return { ...full, items: full.items.filter((item) => item.kind !== "file_change") };
    };
    const answers = [];
    const answerer = createRulesAnswerer({ paths: m.paths, t3Url: "http://127.0.0.1:4773", session: { token: () => "t" }, claims: createClaims(), watch: fakeWatch({ chat, projectRoot: m.folder, onRespond: (...args) => answers.push(args) }) });
    answerer.start();
    await new Promise((resolve) => setTimeout(resolve, 600));
    answerer.stop();
    assert.ok(reads >= 2, "it read the card again");
    assert.deepEqual(answers, []);
    assert.equal(readRules(m.paths, "scout", { identity: m.identity }).rules[0].uses, 0, "no use recorded");
  });

  it("adds a rule audit first: a store write that fails leaves created and revoked in the audit, and no live rule", () => {
    const m = machine();
    const target = path.join(m.folder, "notes", "a.md");
    addRule(m.paths, "scout", { identity: m.identity, kind: "edit", match: { path: target }, origin: { threadId: "thread-0", requestId: "req-0" } });
    const store = path.join(m.paths.rulesDir, "scout.json");
    // The store's rename fails (a full disk, say), after the audit line was written.
    const rename = fsDefault.renameSync;
    fsDefault.renameSync = (from, to) => {
      // The launcher renames inside the open rules folder (/proc/self/fd/N/scout.json on Linux).
      if (to === store || (String(to).startsWith("/proc/self/fd/") && path.join(fs.realpathSync(path.dirname(String(to))), path.basename(String(to))) === store)) throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
      return rename(from, to);
    };
    syncBuiltinESMExports();
    try {
      assert.throws(() => addRule(m.paths, "scout", { identity: m.identity, kind: "edit", match: { path: path.join(m.folder, "notes", "b.md") }, origin: { threadId: "thread-0", requestId: "req-1" } }), /ENOSPC/);
    } finally {
      fsDefault.renameSync = rename;
      syncBuiltinESMExports();
    }
    assert.equal(readRules(m.paths, "scout", { identity: m.identity }).rules.length, 1, "the store still has only the first rule");
    const audit = readRuleAudit(m.paths, "scout");
    assert.equal(audit.status, "verified");
    assert.deepEqual(audit.entries.slice(-2).map((entry) => [entry.event, entry.by ?? null]), [["created", null], ["revoked", "store-write-failed"]]);
  });
});

describe("the answerer's watch drops the session on a refused bearer only", () => {
  it("keeps it when the guard refuses a pid of exactly 401 (nothing was sent), drops it on a real 401", async () => {
    const { ServerNotOurs } = await import("../src/serverGuard.mjs");
    const m = machine();
    for (const [refusal, expected] of [
      [new ServerNotOurs({ ok: false, exposed: true, reason: "another process of yours (pid 401) listens on 127.0.0.1:4773, not this install's (pid 1)" }), []],
      [new Error("401 Unauthorized"), ["invalidate"]],
    ]) {
      const calls = [];
      const session = {
        token: () => {
          if (refusal instanceof ServerNotOurs) throw refusal;
          return "t";
        },
        invalidate: () => calls.push("invalidate"),
      };
      const answerer = createRulesAnswerer({ paths: m.paths, t3Url: "http://127.0.0.1:4773", session, claims: createClaims(), watch: async () => { throw refusal; } });
      answerer.start();
      await settle();
      answerer.stop();
      assert.deepEqual(calls, expected, refusal.message);
    }
  });
});

describe("T3's resume question on a routine's run", () => {
  const T3_QUESTION = "This session is 2h 5m old and uses 140,000 tokens. Compact it before continuing?";
  const question = (text) => ({ id: text, header: "Resume session", question: text, options: [], multiSelect: false, allowCustomAnswer: true, required: true, initialAnswer: null, ...(text === T3_QUESTION ? { kind: "resume-compaction" } : {}) });
  const chatWith = ({ text = T3_QUESTION, scheduledTaskId = "task-1" } = {}) => ({
    runs: [{ id: "run-1", scheduledTaskId }],
    pending: { approvals: [], questions: [{ requestId: "req-1", runId: "run-1", questions: [question(text)], live: true }] },
  });
  const run = async (m, chat) => {
    const answers = [];
    const watch = async (_options, { signal, onOpen, onItem }) => {
      onOpen({ threadChat: async () => chat, answer: async (...args) => answers.push(args), respond: async () => {}, pendingPreview: async () => null, runRoutineId: async () => null, routines: async () => [] });
      onItem({ kind: "snapshot", projects: [{ id: "project-1", title: "Scout", workspaceRoot: m.folder }], threads: [{ id: "thread-1", projectId: "project-1", pendingRuntimeRequest: { id: "req-1", kind: "user_input" } }] });
      await new Promise((resolve) => signal.addEventListener("abort", resolve));
    };
    const answerer = createRulesAnswerer({ paths: m.paths, t3Url: "http://127.0.0.1:4773", session: { token: () => "t", invalidate: () => {} }, claims: createClaims(), watch });
    answerer.start();
    await new Promise((resolve) => setTimeout(resolve, 150));
    answerer.stop();
    return { answers, status: answerer.status() };
  };

  it("answers Keep everything (T3's own label) for a routine's run", async () => {
    const m = machine();
    const { answers, status } = await run(m, chatWith());
    assert.deepEqual(answers, [["thread-1", "req-1", { [T3_QUESTION]: "Keep full history" }]]);
    assert.equal(status.answeredQuestions, 1);
  });

  it("leaves it to the owner on their own turn, and never answers a Bot's own question", async () => {
    const m = machine();
    assert.deepEqual((await run(m, chatWith({ scheduledTaskId: null }))).answers, []);
    assert.deepEqual((await run(m, chatWith({ text: "Which venue?" }))).answers, []);
  });
});

describe("browser-site cards (computer phase 2): Allow for this site, made here, never answered here", () => {
  const CONFIRM = "mcp__computer__preview_confirm";
  const TOKEN = "cu_AAAAAAAAAAAAAAAAAAAAAA";
  const SUMMARY = "Open news.test? https://www.news.test/today";
  /** A computer confirm card as T3 shows it: kind `command`, linked to the tool item (named in full, or bare with its source). */
  const confirmChat = ({ requestId = "req-c", toolName = CONFIRM, source = "mcp:computer", input = { token: TOKEN, summary: SUMMARY } } = {}) => ({
    model: { instanceId: "claude-bots", model: "claude-haiku-4-5" },
    providerSession: { id: "session-1", instanceId: "claude-bots", status: "running" },
    pending: { approvals: [{ requestId, requestKind: "command", live: true, providerSessionId: "session-1", nativeId: `call-${requestId}`, runId: "run-1", createdAt: "2026-10-16T12:00:00Z", prompt: null, appName: null, options: null, providerTurnId: null }], questions: [] },
    runs: [{ id: "run-1", ordinal: 1, status: "running", userMessageId: "m1", requestedAt: "2026-10-16T12:00:00Z", startedAt: "2026-10-16T12:00:00Z", completedAt: null, workStartedAt: null, queueHeld: false, scheduledTaskId: null }],
    items: [
      { kind: "tool", id: `t-${requestId}`, nativeId: `call-${requestId}`, runId: "run-1", status: "pending", toolName, toolSource: { key: source, name: "computer", kind: "integration" }, input: { kind: "object", value: input }, title: null, detail: null },
      { kind: "approval", id: `ap-${requestId}`, requestId, nativeId: `call-${requestId}`, runId: "run-1", status: "pending", requestKind: "command" },
      { kind: "user", id: "u-1", messageId: "m1", runId: "run-1", text: "hi", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null },
    ],
  });
  const navigate = { site: "news.test", kind: "navigate", method: "GET", url: "https://www.news.test/today", summary: SUMMARY };

  it("reads a computer confirm card (either spelling), its token and summary only from Claude's own record", async () => {
    const m = machine();
    for (const chat of [confirmChat(), confirmChat({ toolName: "preview_confirm" })]) {
      const card = ruleCard(chat, "req-c", { linkApprovalTool });
      assert.deepEqual([card.ok, card.kind, card.toolUseId], [true, "browser-site", "call-req-c"]);
    }
    // Another server's preview_confirm is not the computer's.
    assert.notEqual(ruleCard(confirmChat({ toolName: "preview_confirm", source: "mcp:other" }), "req-c", { linkApprovalTool }).kind, "browser-site");
    const card = ruleCard(confirmChat(), "req-c", { linkApprovalTool });
    assert.equal((await withRawInput(m.paths, card, [m.folder], { waits: [0] })).ok, false, "no record, no rule");
    recordCall(m.paths, m.folder, "call-req-c", "mcp__computer__preview_navigate", { url: "https://news.test" });
    assert.match((await withRawInput(m.paths, card, [m.folder], { waits: [0] })).reason, /not mcp__computer__preview_confirm/);
    recordCall(m.paths, m.folder, "call-req-d", CONFIRM, { token: TOKEN, summary: SUMMARY });
    const read = await withRawInput(m.paths, ruleCard(confirmChat({ requestId: "req-d" }), "req-d", { linkApprovalTool }), [m.folder], { waits: [0] });
    assert.deepEqual(read.input, { token: TOKEN, summary: SUMMARY });
  });

  it("qualifies only an open whose summary is the browser's, to a whole site; a send or a click never (the card says why)", () => {
    const card = { ok: true, kind: "browser-site", input: { token: TOKEN, summary: SUMMARY } };
    assert.deepEqual(qualifyCard(card, { browserStep: navigate }), { ok: true, kind: "browser-site", match: { site: "news.test" }, exact: "news.test", summary: "Use news.test in the browser" });
    for (const kind of ["send", "click"]) {
      const no = qualifyCard(card, { browserStep: { ...navigate, kind } });
      assert.deepEqual([no.ok, no.standing, no.reason], [false, true, "Only opening a site can be allowed for good; sending data asks each time."]);
    }
    assert.match(qualifyCard(card, { browserStep: null }).reason, /no longer has this step/);
    assert.match(qualifyCard(card, {}).reason, /no longer has this step/);
    assert.match(qualifyCard(card, { browserStep: { ...navigate, summary: `${SUMMARY} ` } }).reason, /summary is not the browser's/);
    assert.match(qualifyCard({ ...card, input: { token: TOKEN, summary: "Open evil.test? https://evil.test/" } }, { browserStep: navigate }).reason, /summary is not the browser's/);
    assert.match(qualifyCard(card, { browserStep: { ...navigate, site: "www.news.test" } }).reason, /not a whole site/);
    assert.match(qualifyCard(card, { browserStep: { ...navigate, site: "93.184.216.34" } }).reason, /IP address/);
    assert.match(qualifyCard(card, { browserStep: { ...navigate, site: "xn--bcher-kva.example" } }).reason, /internationalized/);
    assert.match(qualifyCard({ ...card, input: { summary: SUMMARY } }, { browserStep: navigate }).reason, /no token/);
  });

  it("decideRule never answers it, even with a rule for the site", () => {
    const rule = { id: "r_00000000000000b1", kind: "browser-site", match: { site: "news.test" } };
    assert.equal(decideRule([rule], { ok: true, kind: "browser-site", input: { token: TOKEN, summary: SUMMARY } }, {}).rule, undefined);
  });

  it("the answerer leaves a confirm card to the owner, rule or not, and asks the host nothing", async () => {
    const m = machine();
    addRule(m.paths, "scout", { identity: m.identity, kind: "browser-site", match: { site: "news.test" }, origin: { threadId: "thread-1", requestId: "req-0" } });
    recordCall(m.paths, m.folder, "call-req-c", CONFIRM, { token: TOKEN, summary: SUMMARY });
    const answers = [];
    let asked = 0;
    const chat = confirmChat();
    const watch = async (_options, { signal, onOpen, onItem }) => {
      onOpen({ threadChat: async () => chat, respond: async (...args) => answers.push(args), pendingPreview: async () => null, runRoutineId: async () => null, routines: async () => [] });
      onItem({ kind: "snapshot", projects: [{ id: "project-1", title: "Scout", workspaceRoot: m.folder }], threads: [{ id: "thread-1", projectId: "project-1", pendingRuntimeRequest: { id: "req-c", kind: "command_approval" } }] });
      await new Promise((resolve) => signal.addEventListener("abort", resolve));
    };
    const answerer = createRulesAnswerer({ paths: m.paths, t3Url: "http://127.0.0.1:4773", session: { token: () => "t" }, claims: createClaims(), watch, computerTokenInfo: async () => (asked++, navigate) });
    answerer.start();
    await new Promise((resolve) => setTimeout(resolve, 300));
    // "Allow for this site" on the same card: the rule (with its line) and Allow once, so the replay runs.
    const made = await answerer.createFromCard("scout", "thread-1", "req-c", { exact: "news.test" });
    answerer.stop();
    assert.equal(asked, 1, "only the offer asked the host");
    assert.deepEqual([made.ok, made.existing, made.answered, made.summary, made.rule.label], [true, true, true, "Use news.test in the browser", undefined]);
    assert.deepEqual(answers, [["thread-1", "req-c", "accept"]], "only the owner's Allow for this site answered it");
  });
});

describe("a helper's card (B2): answered as the run of the parent that started the helper", () => {
  const helperWatch = ({ helper, parent, onRespond }) => async (_options, { signal, onOpen, onItem }) => {
    onOpen({ threadChat: async (id) => (id === "thread-2" ? helper : parent()), respond: async (...args) => onRespond(...args), pendingPreview: async () => null, runRoutineId: async () => null, routines: async () => [] });
    onItem({
      kind: "snapshot",
      projects: [{ id: "project-1", title: "Scout", workspaceRoot: helper.root }],
      threads: [
        { id: "thread-1", projectId: "project-1", pendingRuntimeRequest: null },
        { id: "thread-2", projectId: "project-1", helperOf: "thread-1", pendingRuntimeRequest: { id: "req-1", kind: "file_change_approval" } },
      ],
    });
    await new Promise((resolve) => signal.addEventListener("abort", resolve));
  };

  it("answers a helper's in-folder edit by the Bot's level when the parent's run is the owner's, and leaves it to the owner otherwise", async () => {
    const m = machine();
    await updatePermissions(m.paths, { bot: "scout", level: "important" });
    const target = path.join(m.folder, "notes", "a.md");
    recordCall(m.paths, m.folder, "call-req-1", "Write", { file_path: target, content: "x" });
    const base = chatOf({ file: target });
    const helper = { ...base, root: m.folder, threadId: "thread-2", helperOf: "thread-1", items: base.items.map((item) => (item.kind === "user" ? { ...item, createdBy: "agent", creationSource: "mcp", senderThreadId: "thread-1" } : item)) };
    const parentWith = (message) => ({
      ...base,
      threadId: "thread-1",
      helperOf: null,
      pending: { approvals: [], questions: [] },
      runs: [{ ...base.runs[0], id: "p-run", userMessageId: "pm" }],
      items: [{ kind: "user", id: "u-p", messageId: "pm", runId: "p-run", text: "look into it", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null, ...message }, { kind: "subagent", id: "sa-1", runId: "p-run", childThreadId: "thread-2", status: "running", prompt: "edit a.md", progress: null, result: null }],
    });
    const run = async (parent) => {
      const answers = [];
      const answerer = createRulesAnswerer({ paths: m.paths, t3Url: "http://127.0.0.1:4773", session: { token: () => "t", invalidate: () => {} }, claims: createClaims(), watch: helperWatch({ helper, parent, onRespond: (...args) => answers.push(args) }) });
      answerer.start();
      await settle();
      answerer.stop();
      return answers;
    };
    assert.deepEqual(await run(() => parentWith({})), [["thread-2", "req-1", "accept"]], "the owner's run: the level answers");
    assert.deepEqual(await run(() => parentWith({ scheduledTaskId: "task-1" })), [["thread-2", "req-1", "accept"]], "a routine's run: the level answers");
    assert.deepEqual(await run(() => parentWith({ createdBy: "agent", creationSource: "server" })), [], "a run nobody can attribute: the owner's");
    assert.deepEqual(await run(() => Promise.reject(new Error("gone"))), [], "the parent can't be read: the owner's");
  });
});

describe("a Claude session an older page allowed for the session", () => {
  it("is looked for when the server's list is read and after a turn, not in a chat that was deleted or once it stopped", async () => {
    const m = machine();
    const asked = [];
    const at = new Date().toISOString();
    let list = () => {};
    const row = (id, over = {}) => ({ id, projectId: "project-1", providerInstanceId: "claude-bots", activeRunId: null, pendingRuntimeRequest: null, latestRunCompletedAt: null, ...over });
    const card = (id) => ({ kind: "thread", thread: row(id, { activeRunId: "r", pendingRuntimeRequest: { id: `q-${id}`, kind: "command" } }) });
    const over = (id) => ({ kind: "thread", thread: row(id) });
    const watch = async (_options, { signal, onOpen, onItem }) => {
      onOpen({ threadChat: async () => ({ items: [], pending: { approvals: [], questions: [] } }), endSessionAllows: async (id) => (asked.push(id), "asks"), respond: async () => {}, pendingPreview: async () => null, runRoutineId: async () => null, routines: async () => [] });
      onItem({ kind: "snapshot", projects: [{ id: "project-1", title: "Scout", workspaceRoot: m.folder }], threads: [row("just-ended", { latestRunCompletedAt: at }), row("never-ran"), row("long-quiet", { latestRunCompletedAt: "2026-10-16T12:00:00Z" })] });
      list = onItem;
      await new Promise((resolve) => signal.addEventListener("abort", resolve));
    };
    const answerer = createRulesAnswerer({ paths: m.paths, t3Url: "http://127.0.0.1:4773", session: { token: () => "t", invalidate: () => {} }, claims: createClaims(), watch });
    answerer.start();
    await settle();
    assert.deepEqual(asked, ["just-ended"]);
    // Afterwards a change that is no turn has none looked at; a turn has, its card listed or not.
    list({ kind: "thread", thread: row("just-ended", { latestRunCompletedAt: at, title: "Renamed" }) });
    await settle();
    assert.deepEqual(asked, ["just-ended"]);
    list({ kind: "thread", thread: row("just-ended", { activeRunId: "r" }) });
    list(over("just-ended"));
    list(card("carded"));
    list(over("carded"));
    list(card("deleted"));
    list({ kind: "thread-removed", threadId: "deleted" });
    list(over("deleted"));
    // A new chat, listed before its first turn.
    list(over("new"));
    await settle();
    assert.deepEqual(asked, ["just-ended", "just-ended", "carded"]);
    list(card("stopped"));
    answerer.stop();
    list(over("stopped"));
    await settle();
    assert.deepEqual(asked, ["just-ended", "just-ended", "carded"]);
  });
});

describe("an edit allowed by hand, in a group chat", () => {
  it("takes the turn in that chat's own folder, for the Bot whose seat it is and no other", async () => {
    const m = machine();
    const seat = path.join(m.paths.roomsDir, "team", "scout");
    const beside = path.join(m.paths.roomsDir, "team", "ana");
    for (const dir of [seat, beside]) fs.mkdirSync(path.join(dir, "notes"), { recursive: true });
    const answers = [];
    let runs = false;
    let card = chatOf({ file: path.join(seat, "notes", "a.md") });
    const watch = async (_options, { signal, onOpen, onItem }) => {
      onOpen({ threadChat: async (id) => (id === "s1" ? card : { items: runs ? [{ kind: "command", status: "running", command: "make", nativeId: "c" }] : [], pending: { approvals: [] } }), respond: async (...args) => answers.push(args), pendingPreview: async () => null, runRoutineId: async () => null, routines: async () => [] });
      onItem({
        kind: "snapshot",
        projects: [{ id: "p1", title: "Team", workspaceRoot: seat }, { id: "p2", title: "Team", workspaceRoot: beside }, { id: "p3", title: "Scout", workspaceRoot: m.folder }, { id: "p4", title: "Inside", workspaceRoot: path.join(m.folder, "notes") }, { id: "p5", title: "Mine", workspaceRoot: "/srv/scout" }],
        threads: [{ id: "s1", projectId: "p1", activeRunId: "r", pendingRuntimeRequest: null }, { id: "s2", projectId: "p1", activeRunId: "r2", pendingRuntimeRequest: null }, { id: "in", projectId: "p4", pendingRuntimeRequest: null }, { id: "mine", projectId: "p5", pendingRuntimeRequest: null }],
      });
      await new Promise((resolve) => signal.addEventListener("abort", resolve));
    };
    const answerer = createRulesAnswerer({ paths: m.paths, t3Url: "http://127.0.0.1:4773", session: { token: () => "t", invalidate: () => {} }, claims: createClaims(), watch });
    answerer.start();
    await settle();
    try {
      assert.equal((await answerer.handAllows.allow("ana", "s1", "req-1")).state, "gone");
      // A chat in a folder of no Bot's is the caller's to answer; one opened inside a Bot's folder isn't.
      assert.equal((await answerer.handAllows.allow("scout", "mine", "req-1")).state, "direct");
      assert.equal((await answerer.handAllows.allow("notes", "in", "req-1")).state, "gone");
      runs = true;
      assert.deepEqual(await answerer.handAllows.allow("scout", "s1", "req-1"), { state: "waiting", command: { command: "make", threadId: "s2" } });
      runs = false;
      assert.deepEqual(await answerer.handAllows.allow("scout", "s1", "req-1", { session: true }), { state: "sent", session: false });
      assert.deepEqual(answers, [["s1", "req-1", "accept"]]);
      // A card that names no one file gets no rule, and can be allowed; a command, or a Codex Bot's edit, is the caller's.
      card = chatOf({ file: "/x/a.md", requestId: "req-2", paths: ["/x/a.md", "/x/b.md"] });
      assert.equal((await answerer.handAllows.allow("scout", "s1", "req-2")).state, "sent");
      card = chatOf({ file: "/x/a.md", requestId: "req-3", requestKind: "command" });
      assert.equal((await answerer.handAllows.allow("scout", "s1", "req-3")).state, "direct");
      card = chatOf({ file: "/x/a.md", requestId: "req-4", instanceId: "codex-bots" });
      assert.equal((await answerer.handAllows.allow("scout", "s1", "req-4")).state, "direct");
      card = chatOf({ file: "/x/a.md", requestId: "req-5", live: false });
      assert.equal((await answerer.handAllows.allow("scout", "s1", "req-5")).state, "gone");
      assert.equal(answers.length, 2);
    } finally {
      answerer.stop();
    }
    assert.deepEqual(await answerer.handAllows.allow("scout", "s1", "req-1"), { state: "unavailable" }, "not connected: nothing is sent");
  });
});

describe("Allow edits this session, kept by the launcher", () => {
  it("answers that chat's next edit card as it comes, at a level that asks for everything", async () => {
    const m = machine();
    const answers = [];
    const at = (requestId) => {
      const chat = chatOf({ file: path.join(m.folder, "notes", `${requestId}.md`), requestId });
      return { ...chat, providerSession: { ...chat.providerSession, createdAt: "2026-10-16T12:00:00Z" } };
    };
    let chat = at("req-1");
    let comes;
    const watch = async (_options, { signal, onOpen, onItem }) => {
      onOpen({ threadChat: async () => chat, respond: async (...args) => answers.push(args), pendingPreview: async () => null, runRoutineId: async () => null, routines: async () => [] });
      onItem({ kind: "snapshot", projects: [{ id: "p1", title: "Scout", workspaceRoot: m.folder }], threads: [{ id: "thread-1", projectId: "p1", pendingRuntimeRequest: null }] });
      comes = (requestId) => {
        chat = at(requestId);
        onItem({ kind: "thread", thread: { id: "thread-1", projectId: "p1", activeRunId: "run-1", pendingRuntimeRequest: { id: requestId, kind: "file_change_approval" } } });
      };
      await new Promise((resolve) => signal.addEventListener("abort", resolve));
    };
    const answerer = createRulesAnswerer({ paths: m.paths, t3Url: "http://127.0.0.1:4773", session: { token: () => "t", invalidate: () => {} }, claims: createClaims(), watch });
    answerer.start();
    await settle();
    try {
      comes("req-0");
      await settle();
      assert.deepEqual(answers, [], "without the grant it asks");
      chat = at("req-1");
      assert.deepEqual(await answerer.handAllows.allow("scout", "thread-1", "req-1", { session: true }), { state: "sent", session: true });
      comes("req-2");
      await settle();
      assert.deepEqual(answers, [["thread-1", "req-1", "accept"], ["thread-1", "req-2", "accept"]]);
    } finally {
      answerer.stop();
    }
  });
});
