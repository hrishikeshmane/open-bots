import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import * as Bots from "../src/control/bots.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { FALLBACK_LEDGER_FILE, readFallbackLedger, recordFallbackSwitch } from "../src/limits/fallbackLedger.mjs";
import { createFallbackWorker, FALLBACK_RELIST_MS, FRESH_FAILURE_MS, PENDING_GIVE_UP_MS, providerReady } from "../src/limits/fallbackWorker.mjs";
import { LIMITS_DIR } from "../src/limits/store.mjs";
import { resolveLayout } from "../src/paths.mjs";

const kit = await import("../../../packages/bot-kit/src/fallback/index.ts");

const NOW = 1_800_000_000_000;
const iso = (ms) => new Date(ms).toISOString();
const OWN = { instanceId: "claude-bots", model: "claude-sonnet-5-5", options: [{ id: "effort", value: "medium" }] };
const BACKUP = { instanceId: "codex-bots", model: "gpt-5.5" };
const USAGE = { failureClass: "provider_error", code: "-32603", message: "Claude AI usage limit reached.", retryable: null, resetAt: null, retry: null };

function tempState() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-fallback-w-")));
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
  fs.mkdirSync(layout.root, { recursive: true });
  return { paths: controlPaths(layout, { home: root }), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const provider = (instanceId, driver, extra = {}) => ({ instanceId, driver, enabled: true, installed: true, status: "ready", authStatus: "authenticated", authLabel: `${driver}@example.com`, authType: "max", homePath: null, models: [], ...extra });
const PROVIDERS = [provider("claude-bots", "claudeAgent"), provider("codex-bots", "codex")];

/** A chat whose newest run failed on the owner's message `m1`. */
function failedChat({ error = USAGE, extraItems = [], user = {}, endedAt = NOW - 1_000 } = {}) {
  return {
    model: OWN,
    runs: [{ id: "r1", status: "failed", userMessageId: "m1", instanceId: OWN.instanceId, model: OWN.model, completedAt: iso(endedAt) }],
    items: [
      { kind: "user", runId: "r1", messageId: "m1", text: "Summarise my inbox", attachments: [], createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null, ...user },
      ...extraItems,
      { kind: "error", runId: "r1", ...error },
    ],
  };
}

/** A fake server session: chats by thread id, and what the worker did. */
function fakeServer(chats, providers = PROVIDERS) {
  const did = [];
  let sessions = 0;
  const session = {
    providers: async () => providers,
    threadChat: async (threadId) => chats[threadId],
    setThreadModel: async (threadId, model) => {
      did.push(["model", threadId, model]);
      chats[threadId] = { ...chats[threadId], model };
    },
    resend: async (threadId, text, ids) => did.push(["send", threadId, text, ids]),
  };
  return { did, sessions: () => sessions, connect: async (body) => ((sessions += 1), body(session)) };
}

const bots = (fallback = { kind: "list", models: [BACKUP] }) => () => [{ botId: "scout", threads: ["t1"], fallback }];

function worker(paths, server, extra = {}) {
  let clock = NOW;
  const logs = [];
  const made = createFallbackWorker({ paths, connect: server.connect, kit, now: () => clock, listBots: bots(), log: (line) => logs.push(line), ...extra });
  return { worker: made, logs, at: (ms) => (clock = ms) };
}

describe("fallback worker", () => {
  it("makes no server call while no Bot has a fallback picked", async () => {
    const { paths, cleanup } = tempState();
    try {
      const server = fakeServer({ t1: failedChat() });
      const { worker: w } = worker(paths, server, { listBots: () => [] });
      await w.tick();
      assert.equal(server.sessions(), 0);
      assert.deepEqual(server.did, []);
    } finally {
      cleanup();
    }
  });

  it("lists the Bots again when the launcher changed one, and at least once a minute, not on every look", async () => {
    const { paths, cleanup } = tempState();
    try {
      const server = fakeServer({ t1: { model: OWN, runs: [], items: [] } });
      let listed = 0;
      let changes = 0;
      const kept = [{ botId: "scout", threads: ["t1"], fallback: { kind: "list", models: [BACKUP] } }];
      const { worker: w, at } = worker(paths, server, { listBots: () => ((listed += 1), kept), changeCount: () => changes });
      // An open switch in another chat of the Bot: that look adds the chat to its own copy only.
      recordFallbackSwitch(paths, { botId: "scout", threadId: "t9", messageId: "m9", retryMessageId: "fallback:m9", retryCommandId: "fallback-command:m9", from: OWN, to: BACKUP, reason: "usage-limit", cause: "usage-limit", at: NOW - 1_000, until: null, backAt: null }, { now: NOW - 1_000 });
      await w.tick();
      await w.tick();
      await w.tick();
      assert.equal(listed, 1, "nothing changed: one listing for three looks");
      assert.deepEqual(kept[0].threads, ["t1"], "the kept listing is never changed by a look");
      assert.equal(server.sessions(), 3, "every look still asks the server");
      changes += 1;
      await w.tick();
      assert.equal(listed, 2, "a Bot the launcher changed is read at the next look");
      at(NOW + FALLBACK_RELIST_MS);
      await w.tick();
      assert.equal(listed, 3, "a state edited by hand is read within a minute");
    } finally {
      cleanup();
    }
  });

  it("sees a fallback the launcher just saved at the next look (the real listing)", async () => {
    const { paths, cleanup } = tempState();
    try {
      fs.mkdirSync(paths.botsStateDir, { recursive: true });
      const folder = path.join(paths.projectsDir, "scout");
      fs.mkdirSync(folder, { recursive: true });
      const state = { stateVersion: 1, slug: "scout", environmentId: "env-1", projectId: "project-scout", workspaceRoot: folder, homeThreadId: "t1", previousThreadIds: [], placement: { section: null, pinned: true, hidden: false, label: "scout" }, primary: false, providerInstanceId: OWN.instanceId, model: OWN.model, install: { source: { kind: "authored" }, specId: "scout", version: "1.0.0", installedAt: "2026-10-01T00:00:00.000Z", baseFiles: {} }, trust: { origin: "authored" }, routines: {}, grants: [], generated: {}, memory: { audiences: {} }, rooms: [], usage: { windowStartedAt: "2026-10-01T00:00:00.000Z", runs: 0 }, createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z" };
      Bots.putBotState(paths, "scout", state);
      const server = fakeServer({ t1: { model: OWN, runs: [], items: [] } });
      const { worker: w } = worker(paths, server, { listBots: undefined });
      await w.tick();
      assert.equal(server.sessions(), 0, "no fallback picked: no server call");
      Bots.putBotState(paths, "scout", { ...state, fallback: { kind: "list", models: [BACKUP] } }, { ifMatch: Bots.getBotState(paths, "scout").headers.etag });
      await w.tick();
      assert.equal(server.sessions(), 1, "picked a moment ago: this look reads the Bot's chats");
    } finally {
      cleanup();
    }
  });

  it("records the switch first, then moves the chat and sends the message again with fixed ids", async () => {
    const { paths, cleanup } = tempState();
    try {
      const server = fakeServer({ t1: failedChat() });
      const { worker: w } = worker(paths, server);
      await w.tick();
      assert.deepEqual(server.did, [
        ["model", "t1", BACKUP],
        ["send", "t1", "Summarise my inbox", { messageId: "fallback:m1", commandId: "fallback-command:m1" }],
      ]);
      const [record] = readFallbackLedger(paths).switches;
      assert.deepEqual({ ...record }, { botId: "scout", threadId: "t1", messageId: "m1", retryMessageId: "fallback:m1", retryCommandId: "fallback-command:m1", from: OWN, to: BACKUP, reason: "usage-limit", cause: "usage-limit", at: NOW, until: null, backAt: null });
      // The next look, before the retry shows: the same send again (the server replays it by its command id), never a second record.
      server.did.length = 0;
      await w.tick();
      assert.deepEqual(server.did, [["send", "t1", "Summarise my inbox", { messageId: "fallback:m1", commandId: "fallback-command:m1" }]]);
      assert.equal(readFallbackLedger(paths).switches.length, 1);
    } finally {
      cleanup();
    }
  });

  it("finishes a switch a restart cut between the record and the send", async () => {
    const { paths, cleanup } = tempState();
    try {
      recordFallbackSwitch(paths, { botId: "scout", threadId: "t1", messageId: "m1", retryMessageId: "fallback:m1", retryCommandId: "fallback-command:m1", from: OWN, to: BACKUP, reason: "usage-limit", cause: "usage-limit", at: NOW - 2_000, until: null, backAt: null }, { now: NOW - 2_000 });
      const server = fakeServer({ t1: failedChat() });
      const { worker: w } = worker(paths, server);
      await w.tick();
      assert.deepEqual(server.did, [
        ["model", "t1", BACKUP],
        ["send", "t1", "Summarise my inbox", { messageId: "fallback:m1", commandId: "fallback-command:m1" }],
      ]);
      assert.equal(readFallbackLedger(paths).switches.length, 1);
    } finally {
      cleanup();
    }
  });

  it("goes back to the chat's own model, with its effort, once the retry answered and the chat is idle", async () => {
    const { paths, cleanup } = tempState();
    try {
      const chats = { t1: failedChat() };
      const server = fakeServer(chats);
      const { worker: w, at } = worker(paths, server);
      await w.tick();
      // The retry is running: nothing moves.
      chats.t1 = { ...chats.t1, runs: [...chats.t1.runs, { id: "r2", status: "running", userMessageId: "fallback:m1", instanceId: BACKUP.instanceId, model: BACKUP.model }] };
      server.did.length = 0;
      await w.tick();
      assert.deepEqual(server.did, []);
      // It answered.
      chats.t1 = { ...chats.t1, runs: [chats.t1.runs[0], { ...chats.t1.runs[1], status: "completed" }] };
      at(NOW + 5_000);
      await w.tick();
      assert.deepEqual(server.did, [["model", "t1", OWN]]);
      assert.equal(readFallbackLedger(paths).switches[0].backAt, NOW + 5_000);
      // Over: nothing more.
      server.did.length = 0;
      await w.tick();
      assert.deepEqual(server.did, []);
    } finally {
      cleanup();
    }
  });

  it("stays on the fallback until a usage limit's named reset", async () => {
    const { paths, cleanup } = tempState();
    try {
      const chats = { t1: failedChat({ error: { ...USAGE, resetAt: iso(NOW + 60 * 60_000) } }) };
      const server = fakeServer(chats);
      const { worker: w, at } = worker(paths, server);
      await w.tick();
      assert.equal(readFallbackLedger(paths).switches[0].until, NOW + 60 * 60_000);
      chats.t1 = { ...chats.t1, runs: [...chats.t1.runs, { id: "r2", status: "completed", userMessageId: "fallback:m1" }] };
      server.did.length = 0;
      at(NOW + 59 * 60_000);
      await w.tick();
      assert.deepEqual(server.did, []);
      at(NOW + 60 * 60_000);
      await w.tick();
      assert.deepEqual(server.did, [["model", "t1", OWN]]);
    } finally {
      cleanup();
    }
  });

  for (const [name, chat] of [
    ["a failure nothing names", failedChat({ error: { ...USAGE, message: "Fake agent: scripted failure" } })],
    ["a refused model", failedChat({ error: { ...USAGE, message: "API Error (x): 400 The provided model identifier is invalid." } })],
    ["text before the failure", failedChat({ extraItems: [{ kind: "assistant", runId: "r1", text: "Here is half" }] })],
    ["a command before the failure", failedChat({ extraItems: [{ kind: "command", runId: "r1" }] })],
    ["a routine's message", failedChat({ user: { scheduledTaskId: "task-1" } })],
    ["a handoff's message", failedChat({ user: { creationSource: "server", senderThreadId: "other" } })],
    ["a message with an attachment", failedChat({ user: { attachments: [{ id: "a" }] } })],
    ["an old failure", failedChat({ endedAt: NOW - FRESH_FAILURE_MS - 1 })],
  ]) {
    it(`never switches for ${name}`, async () => {
      const { paths, cleanup } = tempState();
      try {
        const server = fakeServer({ t1: chat });
        const { worker: w } = worker(paths, server);
        await w.tick();
        assert.deepEqual(server.did, []);
        assert.equal(readFallbackLedger(paths).switches.length, 0);
      } finally {
        cleanup();
      }
    });
  }

  it("never switches to a provider that isn't signed in, or isn't a Bots provider", async () => {
    const { paths, cleanup } = tempState();
    try {
      const server = fakeServer({ t1: failedChat() }, [provider("claude-bots", "claudeAgent"), provider("codex-bots", "codex", { authStatus: "unauthenticated" })]);
      const { worker: w } = worker(paths, server);
      await w.tick();
      assert.deepEqual(server.did, []);
      assert.equal(providerReady(provider("codex", "codex"), false), false, "the owner's own Codex");
      assert.equal(providerReady(provider("fake", "acp"), false), false);
      assert.equal(providerReady(provider("fake", "acp"), true), true);
      assert.equal(providerReady(provider("codex-bots", "codex", { status: "error" }), false), false);
    } finally {
      cleanup();
    }
  });

  it("caps switches at three per chat per hour", async () => {
    const { paths, cleanup } = tempState();
    try {
      for (let index = 0; index < 3; index += 1) {
        recordFallbackSwitch(paths, { botId: "scout", threadId: "t1", messageId: `old${index}`, retryMessageId: `fallback:old${index}`, retryCommandId: `fallback-command:old${index}`, from: OWN, to: BACKUP, reason: "usage-limit", cause: "usage-limit", at: NOW - 30 * 60_000 + index, until: null, backAt: NOW - 20 * 60_000 }, { now: NOW });
      }
      const server = fakeServer({ t1: failedChat() });
      const { worker: w } = worker(paths, server);
      await w.tick();
      assert.deepEqual(server.did, []);
      assert.equal(readFallbackLedger(paths).switches.length, 3);
    } finally {
      cleanup();
    }
  });

  it("gives a switch up when its retry never ran, and the chat goes back", async () => {
    const { paths, cleanup } = tempState();
    try {
      const chats = { t1: failedChat() };
      const server = fakeServer(chats);
      const { worker: w, at } = worker(paths, server);
      await w.tick();
      server.did.length = 0;
      at(NOW + PENDING_GIVE_UP_MS + 1);
      await w.tick();
      assert.deepEqual(server.did, [["model", "t1", OWN]]);
      assert.equal(readFallbackLedger(paths).switches[0].backAt, NOW + PENDING_GIVE_UP_MS + 1);
    } finally {
      cleanup();
    }
  });

  it("closes a switch whose chat can no longer be read, once its give-up time is past", async () => {
    const { paths, cleanup } = tempState();
    try {
      const chats = { t1: failedChat() };
      const server = fakeServer(chats);
      const { worker: w, at } = worker(paths, server);
      await w.tick();
      delete chats.t1;
      server.did.length = 0;
      await w.tick();
      assert.equal(readFallbackLedger(paths).switches[0].backAt, null, "kept open while it may still come back");
      at(NOW + PENDING_GIVE_UP_MS + 1);
      await w.tick();
      assert.equal(readFallbackLedger(paths).switches[0].backAt, NOW + PENDING_GIVE_UP_MS + 1);
      assert.deepEqual(server.did, []);
    } finally {
      cleanup();
    }
  });

  it("stops, sending nothing, when its ledger can't be read", async () => {
    const { paths, cleanup } = tempState();
    try {
      recordFallbackSwitch(paths, { botId: "scout", threadId: "t9", messageId: "x", retryMessageId: "fallback:x", retryCommandId: "fallback-command:x", from: OWN, to: BACKUP, reason: "usage-limit", cause: "usage-limit", at: NOW, until: null, backAt: NOW }, { now: NOW });
      fs.writeFileSync(path.join(paths.controlDir, LIMITS_DIR, FALLBACK_LEDGER_FILE), "{broken");
      const server = fakeServer({ t1: failedChat() });
      const { worker: w } = worker(paths, server);
      await w.tick();
      await w.tick();
      assert.deepEqual(server.did, []);
      assert.equal(server.sessions(), 0);
      assert.match(w.status().stoppedBy, /damaged/);
    } finally {
      cleanup();
    }
  });
});
