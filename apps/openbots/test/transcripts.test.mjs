import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { botFolderSpellings, claudeProjectKey, codexRolloutCwd, planBotTranscripts, recordedCwd, removeBotTranscripts, removePlanned, storedThreadIds, t3ThreadSegment } from "../src/control/transcripts.mjs";
import { resolveLayout } from "../src/paths.mjs";

/** A fake machine: the state root under a symlinked home (like /home/u -> /local/home/u), so a Bot folder has two spellings. */
function fakeMachine({ t3Home } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-transcripts-")));
  const realHome = path.join(root, "real", "home");
  fs.mkdirSync(realHome, { recursive: true });
  const linkHome = path.join(root, "link-home");
  fs.symlinkSync(realHome, linkHome);
  const state = path.join(linkHome, "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const outside = path.join(root, "outside");
  fs.mkdirSync(outside);
  const env = { OPEN_BOTS_DEV_DIR: state, ...(t3Home ? { OPEN_BOTS_T3_HOME: t3Home(root) } : {}) };
  const layout = resolveLayout({ dev: true, env });
  const paths = controlPaths(layout, { home: linkHome });
  return { root, outside, layout, paths, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function write(file, content = "x") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

/**
 * What Claude 2.1.296 writes at the start of a session's transcript: queue entries without a
 * `cwd`, then the first user message with the folder the session runs in; then more entries.
 */
function transcript(cwd, more = 20) {
  const lines = [
    { type: "queue-operation", operation: "enqueue", content: "hello" },
    { type: "queue-operation", operation: "dequeue" },
    ...(cwd === null ? [] : [{ type: "user", cwd, sessionId: "s", message: { role: "user", content: 'a "cwd":"/elsewhere" in the text' } }]),
    ...Array.from({ length: more }, (_, index) => ({ type: "attachment", index, ...(cwd === null ? {} : { cwd }) })),
  ];
  return lines.map((line) => `${JSON.stringify(line)}\n`).join("");
}

/**
 * What Claude 2.1.296 writes to a session's transcript when T3 closes the session after the chat
 * (and its transcript) was deleted: a new file with its last prompt, a latch and its cost, and no
 * `cwd` anywhere (QA-2 B2, 753 bytes in the stub run).
 */
function closingRewrite(sessionId) {
  const lines = [
    { type: "last-prompt", lastPrompt: "hello from a side chat", leafUuid: "c8fbb951-3af3-4757-97ce-5660b5d2b118", sessionId },
    { type: "atis-latch", atis: "", sessionId },
    { type: "cost-state", sessionId, totalCostUSD: 0.000035, totalAPIDuration: 71, totalDuration: 2731, startTime: 1792183841591, modelUsage: {}, hasUnknownModelCost: false },
  ];
  return lines.map((line) => `${JSON.stringify(line)}\n`).join("");
}

/**
 * What Codex 0.162 writes to a session's rollout: session_meta (the session's `cwd`, ~20 KB of base
 * instructions), then the turns, each with a turn_context that names the `cwd` again. `cwd: null`:
 * a log that records none. `metaBytes`: pad session_meta (past the line cap, only turn_context counts).
 */
function rollout(cwd, { metaBytes = 20_000 } = {}) {
  const lines = [
    { timestamp: "2026-10-16T01:44:05Z", type: "session_meta", payload: { session_id: "01a14261", id: "01a14261", cwd, originator: "t3", base_instructions: { text: "b".repeat(metaBytes) } } },
    { type: "event_msg", payload: { type: "task_started" } },
    { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: 'a "cwd":"/elsewhere" in the text' }] } },
    { type: "turn_context", payload: { turn_id: "1", cwd } },
    { type: "response_item", payload: { type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: "cat USER.md", workdir: cwd }), call_id: "call_1" } },
  ];
  return lines.map((line) => `${JSON.stringify(line)}\n`).join("");
}

/** A rollout's path under CODEX_HOME/sessions/YYYY/MM/DD (codex-rs RolloutRecorder). */
const rolloutPath = (paths, day, id) => path.join(paths.codexBotsDir, "sessions", "2026", "10", day, `rollout-2026-10-${day}T01-44-05-${id}.jsonl`);

const S1 = "a21d3f54-e8e8-48ad-98ac-c5df993aee44";
const S2 = "b35d4c19-903c-4c90-9f60-7bfe1aa9c73a";
const OTHER = "7a59531e-8c3d-44b4-9858-f1749b1b5c99";
const HOME_THREAD = "57e43924-67b6-4dea-b8c9-10b68bd8f42f";
const OLD_THREAD = "01259c27-e762-43d5-abb1-288c1a6a94e3";
const OTHER_THREAD = "0159c79e-8375-471a-928f-b70cd03cd5df";

/**
 * A Bot `chief` that ran: S1 in the configured spelling of its folder (with a subagent), S2 in
 * the resolved one, and every per-session file Claude keeps; T3's logs of its two threads (one
 * rotated). Next to it: another Bot's session, a folder whose name only starts like it, and an
 * unrelated thread's log, all of which must stay.
 */
function seed(machine) {
  const { paths } = machine;
  const [configured, resolved] = botFolderSpellings(paths, "chief");
  const projects = path.join(paths.claudeBotsDir, "projects");
  const files = {
    s1: write(path.join(projects, claudeProjectKey(configured), `${S1}.jsonl`), transcript(configured, 50)),
    sub: write(path.join(projects, claudeProjectKey(configured), S1, "subagents", "agent-a548d3a64ef1bc08b.jsonl")),
    memory: write(path.join(projects, claudeProjectKey(configured), "memory", "MEMORY.md")),
    s2: write(path.join(projects, claudeProjectKey(resolved), `${S2}.jsonl`), transcript(resolved)),
    tasks: write(path.join(paths.claudeBotsDir, "tasks", S1, "1.json")),
    debug: write(path.join(paths.claudeBotsDir, "debug", `${S2}.txt`)),
    history: write(path.join(paths.claudeBotsDir, "file-history", S1, "abc@v1")),
    env: write(path.join(paths.claudeBotsDir, "session-env", S2, "sessionstart-hook-0.sh")),
    todo: write(path.join(paths.claudeBotsDir, "todos", `${S1}-agent-${S1}.json`), "[]"),
    todo2: write(path.join(paths.claudeBotsDir, "todos", `${S2}.json`), "[]"),
    log: write(path.join(paths.t3Home, "userdata", "logs", "provider", `events.${HOME_THREAD}.log`)),
    rotated: write(path.join(paths.t3Home, "userdata", "logs", "provider", `events.${HOME_THREAD}.log.1`)),
    oldLog: write(path.join(paths.t3Home, "userdata", "logs", "provider", `events.${OLD_THREAD}.log`)),
  };
  const keep = {
    otherBot: write(path.join(projects, claudeProjectKey(path.join(paths.projectsDir, "other")), `${OTHER}.jsonl`), transcript(path.join(paths.projectsDir, "other"))),
    prefix: write(path.join(projects, `${claudeProjectKey(configured)}-x`, `${OTHER}.jsonl`), transcript(`${configured}-x`)),
    otherTasks: write(path.join(paths.claudeBotsDir, "tasks", OTHER, "1.json")),
    otherTodo: write(path.join(paths.claudeBotsDir, "todos", `${OTHER}-agent-${OTHER}.json`)),
    otherEnv: write(path.join(paths.claudeBotsDir, "session-env", OTHER, "x.sh")),
    otherLog: write(path.join(paths.t3Home, "userdata", "logs", "provider", `events.${OTHER_THREAD}.log`)),
    globalLog: write(path.join(paths.t3Home, "userdata", "logs", "provider", "events._global.log")),
    settings: write(path.join(paths.claudeBotsDir, "settings.json"), "{}"),
    claudeJson: write(path.join(paths.claudeBotsDir, ".claude.json"), "{}"),
  };
  return { files, keep };
}

describe("claudeProjectKey", () => {
  it("names a project dir as Claude Code 2.1.296 does", () => {
    assert.equal(claudeProjectKey("/local/home/sam/opne-bots-dev/projects/rc-main"), "-local-home-sam-opne-bots-dev-projects-rc-main");
    assert.equal(claudeProjectKey("/home/u/My Bots/ça.va"), "-home-u-My-Bots--a-va");
    // Past 200 characters: cut, plus "-" and the base-36 hash of the whole path. Checked against
    // `claude purge --dry-run` of the native 2.1.296 binary (it lists the dir by this exact name).
    const long = `/tmp/rcl-purge/proj/${"a-very-long-folder-name-".repeat(9)}bot-x`;
    const key = claudeProjectKey(long);
    assert.equal(key.length, 207);
    assert.equal(key.slice(-7), "-3xqawc");
    assert.equal(key.slice(0, 200), long.replace(/[^a-zA-Z0-9]/g, "-").slice(0, 200));
  });

  it("files a thread's T3 log under its id, and refuses ids T3 would spell differently", () => {
    assert.equal(t3ThreadSegment(HOME_THREAD), HOME_THREAD);
    assert.equal(t3ThreadSegment("Thread One"), "thread-one");
    assert.equal(t3ThreadSegment("pending"), "_pending");
    assert.equal(t3ThreadSegment("--"), null);
    assert.deepEqual(storedThreadIds({ homeThreadId: "a", previousThreadIds: ["b", "a"] }), ["a", "b"]);
    assert.deepEqual(storedThreadIds({ homeThreadId: null }), []);
    assert.deepEqual(storedThreadIds(null), []);
  });
});

describe("planBotTranscripts / removeBotTranscripts", () => {
  it("removes exactly the Bot's sessions in both spellings of its folder, and its threads' T3 logs", () => {
    const machine = fakeMachine();
    try {
      const { files, keep } = seed(machine);
      const options = { threadIds: [HOME_THREAD, OLD_THREAD] };
      const plan = planBotTranscripts(machine.paths, "chief", options);
      assert.equal(plan.sessions, 2);
      assert.deepEqual(plan.kept, []);
      const result = removeBotTranscripts(machine.paths, "chief", options);
      assert.equal(result.sessions, 2);
      // 2 project dirs, tasks/S1, debug/S2, file-history/S1, session-env/S2, 2 todos.
      assert.equal(result.removed, 8);
      assert.equal(result.providerLogs, 3);
      assert.ok(result.bytes > 0);
      assert.deepEqual(result.kept, []);
      for (const [name, file] of Object.entries(files)) assert.equal(fs.existsSync(file), false, name);
      for (const [name, file] of Object.entries(keep)) assert.equal(fs.existsSync(file), true, name);
      // Again: nothing left to do.
      assert.deepEqual(removeBotTranscripts(machine.paths, "chief", options), { sessions: 0, removed: 0, providerLogs: 0, codexSessions: 0, bytes: 0, kept: [] });
    } finally {
      machine.cleanup();
    }
  });

  it("removes no T3 log without a thread id from the Bot's state", () => {
    const machine = fakeMachine();
    try {
      const { files } = seed(machine);
      const result = removeBotTranscripts(machine.paths, "chief");
      assert.equal(result.providerLogs, 0);
      assert.ok(fs.existsSync(files.log));
      assert.equal(fs.existsSync(files.s1), false);
    } finally {
      machine.cleanup();
    }
  });

  it("refuses symlinks: a linked project dir, a linked session entry, a linked logs dir (reported, never followed)", () => {
    const machine = fakeMachine();
    try {
      const { paths, outside } = machine;
      const [configured, resolved] = botFolderSpellings(paths, "chief");
      const victim = write(path.join(outside, "victim", `${S1}.jsonl`));
      const projects = path.join(paths.claudeBotsDir, "projects");
      fs.mkdirSync(projects, { recursive: true });
      fs.symlinkSync(path.dirname(victim), path.join(projects, claudeProjectKey(configured)));
      write(path.join(projects, claudeProjectKey(resolved), `${S1}.jsonl`), transcript(resolved));
      const elsewhere = write(path.join(outside, "history", "keep"));
      fs.mkdirSync(path.join(paths.claudeBotsDir, "file-history"), { recursive: true });
      fs.symlinkSync(path.dirname(elsewhere), path.join(paths.claudeBotsDir, "file-history", S1));
      const logs = path.join(outside, "logs");
      write(path.join(logs, `events.${HOME_THREAD}.log`));
      fs.mkdirSync(path.join(paths.t3Home, "userdata", "logs"), { recursive: true });
      fs.symlinkSync(logs, path.join(paths.t3Home, "userdata", "logs", "provider"));
      const result = removeBotTranscripts(paths, "chief", { threadIds: [HOME_THREAD] });
      assert.equal(result.removed, 1, JSON.stringify(result));
      assert.equal(result.kept.length, 3, JSON.stringify(result.kept));
      assert.ok(result.kept.some((line) => /projects\/.*chief is a symlink/.test(line)));
      assert.ok(result.kept.some((line) => /file-history\/.* is a symlink/.test(line)));
      assert.ok(result.kept.some((line) => /The server's logs of its chats: .*provider is a symlink/.test(line)));
      assert.ok(fs.existsSync(victim));
      assert.ok(fs.existsSync(elsewhere));
      assert.ok(fs.existsSync(path.join(logs, `events.${HOME_THREAD}.log`)));
      assert.ok(fs.lstatSync(path.join(projects, claudeProjectKey(configured))).isSymbolicLink());
    } finally {
      machine.cleanup();
    }
  });

  it("refuses a symlinked claude-bots/projects or todos dir", () => {
    const machine = fakeMachine();
    try {
      const { paths, outside } = machine;
      fs.mkdirSync(paths.claudeBotsDir, { recursive: true });
      const [configured] = botFolderSpellings(paths, "chief");
      write(path.join(outside, "projects", claudeProjectKey(configured), `${S1}.jsonl`));
      fs.symlinkSync(path.join(outside, "projects"), path.join(paths.claudeBotsDir, "projects"));
      const result = removeBotTranscripts(paths, "chief");
      assert.deepEqual([result.removed, result.sessions], [0, 0]);
      assert.match(result.kept[0], /Claude's transcripts: .*projects is a symlink/);
      assert.ok(fs.existsSync(path.join(outside, "projects", claudeProjectKey(configured), `${S1}.jsonl`)));
    } finally {
      machine.cleanup();
    }
  });

  it("leaves T3's logs alone when T3's home is outside the launcher's state root", () => {
    const machine = fakeMachine({ t3Home: (root) => path.join(root, "outside", "t3home") });
    try {
      const log = write(path.join(machine.paths.t3Home, "userdata", "logs", "provider", `events.${HOME_THREAD}.log`));
      const result = removeBotTranscripts(machine.paths, "chief", { threadIds: [HOME_THREAD] });
      assert.equal(result.providerLogs, 0);
      assert.match(result.kept.join("\n"), /the server's home .* is outside the launcher's state root/);
      assert.ok(fs.existsSync(log));
    } finally {
      machine.cleanup();
    }
  });

  it("keeps a thread's log when T3 would file it under a name another id shares", () => {
    const machine = fakeMachine();
    try {
      const log = write(path.join(machine.paths.t3Home, "userdata", "logs", "provider", "events.thread-one.log"));
      const result = removeBotTranscripts(machine.paths, "chief", { threadIds: ["Thread One"] });
      assert.equal(result.providerLogs, 0);
      assert.match(result.kept[0], /not that chat's alone/);
      assert.ok(fs.existsSync(log));
    } finally {
      machine.cleanup();
    }
  });
});

describe("Codex Bots' session logs (FI-05)", () => {
  it("removes exactly the rollouts whose session ran in the Bot folder (both spellings, archived too), never another Bot's", () => {
    const machine = fakeMachine();
    try {
      const { paths } = machine;
      const [configured, resolved] = botFolderSpellings(paths, "chief");
      const ours = {
        configured: write(rolloutPath(paths, "16", "01a14261-0001"), rollout(configured)),
        resolved: write(rolloutPath(paths, "15", "01a14261-0002"), rollout(resolved)),
        archived: write(path.join(paths.codexBotsDir, "archived_sessions", "rollout-2026-10-14T09-00-00-01a14261-0003.jsonl"), rollout(configured)),
        // session_meta past the 1 MiB line cap: the turn_context's cwd counts.
        overlong: write(rolloutPath(paths, "16", "01a14261-0004"), rollout(configured, { metaBytes: 1_200_000 })),
      };
      const keep = {
        otherBot: write(rolloutPath(paths, "16", "01a14261-0005"), rollout(path.join(paths.projectsDir, "other"))),
        prefix: write(rolloutPath(paths, "16", "01a14261-0006"), rollout(`${configured}-x`)),
        below: write(rolloutPath(paths, "16", "01a14261-0007"), rollout(path.join(configured, "notes"))),
        noCwd: write(rolloutPath(paths, "16", "01a14261-0008"), rollout(null)),
        notRollout: write(path.join(paths.codexBotsDir, "sessions", "2026", "10", "16", "notes.jsonl"), rollout(configured)),
        database: write(path.join(paths.codexBotsDir, "state_5.sqlite"), "db"),
        config: write(path.join(paths.codexBotsDir, "config.toml"), "x = 1\n"),
      };
      const plan = planBotTranscripts(paths, "chief");
      assert.deepEqual(plan.items.map((item) => item.kind), ["codex-rollout", "codex-rollout", "codex-rollout", "codex-rollout"]);
      assert.deepEqual(planBotTranscripts(paths, "chief", { codex: false }).items, []);
      const result = removeBotTranscripts(paths, "chief");
      assert.deepEqual({ ...result, bytes: undefined }, { sessions: 0, removed: 0, providerLogs: 0, codexSessions: 4, bytes: undefined, kept: [] });
      assert.ok(result.bytes > 1_200_000);
      for (const [name, file] of Object.entries(ours)) assert.equal(fs.existsSync(file), false, name);
      for (const [name, file] of Object.entries(keep)) assert.ok(fs.existsSync(file), name);
      assert.equal(removeBotTranscripts(paths, "chief").codexSessions, 0);
    } finally {
      machine.cleanup();
    }
  });

  it("refuses symlinks under Codex's session dirs: reported, never followed or unlinked", () => {
    const machine = fakeMachine();
    try {
      const { paths, outside } = machine;
      const [configured] = botFolderSpellings(paths, "chief");
      const victimDir = path.join(outside, "day");
      const victim = write(path.join(victimDir, "rollout-2026-10-17T01-00-00-01a1.jsonl"), rollout(configured));
      fs.mkdirSync(path.join(paths.codexBotsDir, "sessions", "2026", "10"), { recursive: true });
      fs.symlinkSync(victimDir, path.join(paths.codexBotsDir, "sessions", "2026", "10", "17"));
      fs.mkdirSync(path.dirname(rolloutPath(paths, "16", "x")), { recursive: true });
      fs.symlinkSync(victim, rolloutPath(paths, "16", "01a1-link"));
      const real = write(rolloutPath(paths, "16", "01a1-real"), rollout(configured));
      const result = removeBotTranscripts(paths, "chief");
      assert.equal(result.codexSessions, 1, JSON.stringify(result));
      assert.equal(fs.existsSync(real), false);
      assert.equal(result.kept.length, 2, JSON.stringify(result.kept));
      assert.ok(result.kept.every((line) => /^Codex's session logs: .* is a symlink$/.test(line)));
      assert.ok(fs.existsSync(victim));
      assert.ok(fs.lstatSync(rolloutPath(paths, "16", "01a1-link")).isSymbolicLink());

      // A linked sessions/ itself: nothing under it is read.
      fs.rmSync(path.join(paths.codexBotsDir, "sessions"), { recursive: true });
      fs.symlinkSync(victimDir, path.join(paths.codexBotsDir, "sessions"));
      const linked = removeBotTranscripts(paths, "chief");
      assert.equal(linked.codexSessions, 0);
      assert.match(linked.kept.join("\n"), /Codex's session logs: .*sessions is a symlink/);
      assert.ok(fs.existsSync(victim));
    } finally {
      machine.cleanup();
    }
  });

  it("reads a rollout's cwd from session_meta, then turn_context, never from a message's text", () => {
    const machine = fakeMachine();
    try {
      const file = write(path.join(machine.outside, "r.jsonl"), rollout("/s/projects/chief"));
      assert.equal(recordedCwd(file, { cwdOf: codexRolloutCwd }), "/s/projects/chief");
      const late = write(path.join(machine.outside, "late.jsonl"), [{ type: "response_item", payload: { type: "message", cwd: "/x" } }, { type: "turn_context", payload: { cwd: "/s/projects/b" } }].map((line) => `${JSON.stringify(line)}\n`).join(""));
      assert.equal(recordedCwd(late, { cwdOf: codexRolloutCwd }), "/s/projects/b");
      // Claude's reader takes a top-level cwd only: a rollout records none there.
      assert.equal(recordedCwd(file), null);
    } finally {
      machine.cleanup();
    }
  });
});

describe("a Claude project dir another folder shares (review follow-up 1)", () => {
  const F = "e5e1699a-93cc-4462-b018-96e07952a715";

  it("reads the working folder Claude recorded at a session's start", () => {
    const machine = fakeMachine();
    try {
      const file = write(path.join(machine.root, "t.jsonl"), transcript("/srv/projects/foo-notes"));
      assert.equal(recordedCwd(file), "/srv/projects/foo-notes");
      assert.equal(recordedCwd(write(path.join(machine.root, "none.jsonl"), transcript(null))), null);
      assert.equal(recordedCwd(write(path.join(machine.root, "junk.jsonl"), 'not json\n{"cwd":5}\n[{"cwd":"/x"}]\n')), null);
      // A last line without a newline still counts.
      assert.equal(recordedCwd(write(path.join(machine.root, "tail.jsonl"), `{"type":"queue-operation"}\n${JSON.stringify({ cwd: "/srv/tail" })}`)), "/srv/tail");
      fs.symlinkSync(file, path.join(machine.root, "link.jsonl"));
      assert.throws(() => recordedCwd(path.join(machine.root, "link.jsonl")), /symlink/);
    } finally {
      machine.cleanup();
    }
  });

  it("finds it past a first message with a screenshot inline (re-review: a 1.4 MB first line)", () => {
    const machine = fakeMachine();
    try {
      // T3 sends images inline as base64, and Claude writes `message` before `cwd`: the first user
      // entry is 1.4 MB, its cwd at the end; the attachments after it record the same folder.
      const cwd = "/srv/projects/screenshot-bot";
      const image = { type: "image", source: { type: "base64", media_type: "image/png", data: "A".repeat(1_400_000) } };
      const first = JSON.stringify({ type: "user", message: { role: "user", content: [image, { type: "text", text: "What's on my screen?" }] }, cwd, sessionId: S1 });
      assert.ok(first.length > 1_400_000);
      const lines = [{ type: "queue-operation", operation: "enqueue" }, { type: "queue-operation", operation: "dequeue" }].map((line) => JSON.stringify(line));
      const file = write(path.join(machine.root, "image.jsonl"), [...lines, first, JSON.stringify({ type: "attachment", cwd }), ""].join("\n"));
      assert.equal(recordedCwd(file), cwd);
      // Through the plan too: the session is the Bot's, so its dir goes whole.
      const { paths } = machine;
      const [configured] = botFolderSpellings(paths, "shot");
      const dir = path.join(paths.claudeBotsDir, "projects", claudeProjectKey(configured));
      write(path.join(dir, `${S1}.jsonl`), [...lines, first.replace(cwd, configured), JSON.stringify({ type: "attachment", cwd: configured }), ""].join("\n"));
      const result = removeBotTranscripts(paths, "shot");
      assert.deepEqual([result.sessions, result.removed, result.kept], [1, 1, []]);
      assert.equal(fs.existsSync(dir), false);

      // The caps, small: a line past the line cap is skipped unparsed even when it has the only
      // cwd, and nothing past the scan cap counts (the line it stops in may be cut).
      const small = { lineBytes: 64, chunkBytes: 16, scanBytes: 4096 };
      const longOnly = write(path.join(machine.root, "long-only.jsonl"), `${JSON.stringify({ message: "x".repeat(100), cwd: "/srv/a" })}\n`);
      assert.equal(recordedCwd(longOnly, small), null);
      const longThenShort = write(path.join(machine.root, "long-short.jsonl"), `${JSON.stringify({ message: "x".repeat(100), cwd: "/srv/a" })}\n${JSON.stringify({ cwd: "/srv/a" })}\n`);
      assert.equal(recordedCwd(longThenShort, small), "/srv/a");
      const late = write(path.join(machine.root, "late.jsonl"), `${"{}\n".repeat(2000)}${JSON.stringify({ cwd: "/srv/late" })}\n`);
      assert.equal(recordedCwd(late, small), null);
      assert.equal(recordedCwd(late), "/srv/late");
    } finally {
      machine.cleanup();
    }
  });

  it("removes only the Bot's own sessions from it; another folder's, and the shared memory/, stay (the reviewer's repro)", () => {
    const machine = fakeMachine();
    try {
      const { paths } = machine;
      const [configured, resolved] = botFolderSpellings(paths, "foo-notes");
      // <projects>/foo/notes and <projects>/foo-notes: Claude names both …-projects-foo-notes.
      const foreignCwd = path.join(path.dirname(resolved), "foo", "notes");
      assert.equal(claudeProjectKey(foreignCwd), claudeProjectKey(resolved));
      const dir = path.join(paths.claudeBotsDir, "projects", claudeProjectKey(resolved));
      const own = {
        transcript: write(path.join(dir, `${S1}.jsonl`), transcript(resolved)),
        sub: write(path.join(dir, S1, "subagents", "agent-a1.jsonl")),
        history: write(path.join(paths.claudeBotsDir, "file-history", S1, "abc@v1")),
      };
      const theirs = {
        transcript: write(path.join(dir, `${F}.jsonl`), transcript(foreignCwd)),
        sub: write(path.join(dir, F, "tool-results", "r1.txt")),
        history: write(path.join(paths.claudeBotsDir, "file-history", F, "notes.md@v1")),
        memory: write(path.join(dir, "memory", "MEMORY.md"), "notes about foo/notes\n"),
      };
      assert.notEqual(configured, foreignCwd);
      const result = removeBotTranscripts(paths, "foo-notes");
      assert.equal(result.sessions, 1);
      assert.equal(result.removed, 3, JSON.stringify(result));
      for (const [name, file] of Object.entries(own)) assert.equal(fs.existsSync(file), false, name);
      for (const [name, file] of Object.entries(theirs)) assert.ok(fs.existsSync(file), name);
      assert.equal(result.kept.length, 1);
      assert.match(result.kept[0], /is shared with another folder .*: a session there is not this Bot's \(e5e1699a-[^:]+: it ran in .*\/foo\/notes\), so it stays, and so does its memory\//);
      // The other folder's Bot (if it were one) is a different key: nothing of it is planned.
      assert.deepEqual(planBotTranscripts(paths, "foo").items, []);
    } finally {
      machine.cleanup();
    }
  });

  it("keeps a session that records no working folder, and a dir no session vouches for", () => {
    const machine = fakeMachine();
    try {
      const { paths } = machine;
      const [configured] = botFolderSpellings(paths, "chief");
      const dir = path.join(paths.claudeBotsDir, "projects", claudeProjectKey(configured));
      const blank = write(path.join(dir, `${S1}.jsonl`), transcript(null));
      const history = write(path.join(paths.claudeBotsDir, "file-history", S1, "abc@v1"));
      const result = removeBotTranscripts(paths, "chief");
      assert.deepEqual([result.sessions, result.removed], [0, 0]);
      assert.match(result.kept[0], /it records no working folder/);
      assert.ok(fs.existsSync(blank) && fs.existsSync(history));

      // No session at all: an empty memory/ goes (nothing is lost), a written one stays.
      fs.rmSync(dir, { recursive: true });
      fs.mkdirSync(path.join(dir, "memory"), { recursive: true });
      assert.equal(removeBotTranscripts(paths, "chief").removed, 1);
      assert.equal(fs.existsSync(dir), false);
      const memory = write(path.join(dir, "memory", "MEMORY.md"), "whose?\n");
      const again = removeBotTranscripts(paths, "chief");
      assert.equal(again.removed, 0);
      assert.match(again.kept[0], /holds no session that shows whose it is/);
      assert.ok(fs.existsSync(memory));
    } finally {
      machine.cleanup();
    }
  });

  it("a session known to be the Bot's goes when its file records no folder (a closing session's rewrite, QA-2 B2); another folder's, a link and a FIFO stay", () => {
    const machine = fakeMachine();
    try {
      const { paths } = machine;
      const [configured] = botFolderSpellings(paths, "chief");
      const dir = path.join(paths.claudeBotsDir, "projects", claudeProjectKey(configured));
      // A first sweep proves S1 by its folder, and the Set learns it.
      write(path.join(dir, `${S1}.jsonl`), transcript(configured));
      write(path.join(dir, "memory", "MEMORY.md"), "shared?\n");
      write(path.join(dir, `${OTHER}.jsonl`), transcript("/elsewhere/notes"));
      const known = new Set();
      const first = removeBotTranscripts(paths, "chief", { knownSessions: known });
      assert.deepEqual([first.sessions, first.removed], [1, 1]);
      assert.deepEqual([...known], [S1]);
      // What Claude 2.1.296 writes when the session closes after that: no cwd anywhere.
      const rewrite = write(path.join(dir, `${S1}.jsonl`), closingRewrite(S1));
      // Without the Set (any other sweep) it stays, as before.
      removeBotTranscripts(paths, "chief");
      assert.ok(fs.existsSync(rewrite));
      const later = removeBotTranscripts(paths, "chief", { knownSessions: known });
      assert.equal(fs.existsSync(rewrite), false, "the known session's rewrite goes");
      assert.equal(later.sessions, 1);
      assert.ok(fs.existsSync(path.join(dir, `${OTHER}.jsonl`)) && fs.existsSync(path.join(dir, "memory", "MEMORY.md")), "another folder's session and the shared memory/ stay");
      fs.rmSync(path.join(dir, `${OTHER}.jsonl`));

      // Named by a known id but recording another folder: not the Bot's, it stays.
      const foreign = write(path.join(dir, `${S1}.jsonl`), transcript("/elsewhere/notes"));
      assert.match(removeBotTranscripts(paths, "chief", { knownSessions: known }).kept.join("\n"), new RegExp(`${S1}: it ran in /elsewhere/notes`));
      assert.ok(fs.existsSync(foreign));
      fs.rmSync(foreign);
      // A link or a FIFO at a known id's name: refused, never followed or read.
      const target = write(path.join(machine.outside, "target.jsonl"), closingRewrite(S1));
      fs.symlinkSync(target, path.join(dir, `${S1}.jsonl`));
      assert.match(removeBotTranscripts(paths, "chief", { knownSessions: known }).kept.join("\n"), /is a symlink/);
      assert.ok(fs.lstatSync(path.join(dir, `${S1}.jsonl`)).isSymbolicLink() && fs.existsSync(target));
      fs.rmSync(path.join(dir, `${S1}.jsonl`));
      execFileSync("mkfifo", [path.join(dir, `${S1}.jsonl`)]);
      assert.match(removeBotTranscripts(paths, "chief", { knownSessions: known }).kept.join("\n"), /is not a file/);
      assert.ok(fs.lstatSync(path.join(dir, `${S1}.jsonl`)).isFIFO());
      fs.rmSync(path.join(dir, `${S1}.jsonl`));
      // An id nothing knows, with no folder recorded: stays.
      const unknown = write(path.join(dir, `${S2}.jsonl`), closingRewrite(S2));
      removeBotTranscripts(paths, "chief", { knownSessions: known });
      assert.ok(fs.existsSync(unknown));
    } finally {
      machine.cleanup();
    }
  });
});

describe("the check right before removal (review follow-up 2)", () => {
  it("leaves an item whose directory on the way became a link since it was planned (files and dirs)", () => {
    const machine = fakeMachine();
    try {
      const { paths, outside } = machine;
      seed(machine);
      const plan = planBotTranscripts(paths, "chief", { threadIds: [HOME_THREAD] });
      assert.deepEqual(plan.kept, []);
      // After planning: file-history/ (a directory item's parent) and todos/ (a file item's) swapped
      // for links to look-alikes outside, with the same names inside.
      for (const top of ["file-history", "todos"]) {
        const real = path.join(paths.claudeBotsDir, top);
        const twin = path.join(outside, top);
        fs.cpSync(real, twin, { recursive: true });
        fs.rmSync(real, { recursive: true });
        fs.symlinkSync(twin, real);
      }
      const result = removePlanned(plan);
      const refused = result.kept.filter((line) => line.endsWith("it resolves elsewhere now"));
      assert.equal(refused.length, 3, JSON.stringify(result.kept));
      assert.ok(fs.existsSync(path.join(outside, "file-history", S1, "abc@v1")));
      assert.ok(fs.existsSync(path.join(outside, "todos", `${S1}-agent-${S1}.json`)));
      assert.ok(fs.existsSync(path.join(outside, "todos", `${S2}.json`)));
      // Everything else in the plan went.
      assert.equal(fs.existsSync(path.join(paths.claudeBotsDir, "tasks", S1)), false);
      assert.equal(fs.existsSync(path.join(paths.t3Home, "userdata", "logs", "provider", `events.${HOME_THREAD}.log`)), false);
    } finally {
      machine.cleanup();
    }
  });
});

function request(port, { method = "GET", url, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        resolve({ status: res.statusCode, json: raw.length ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

describe("the Bot folder routes", () => {
  let machine;
  let server;
  let port;
  let token;
  const auth = () => ({ authorization: `Bearer ${token}` });
  const call = (method, url, value) =>
    request(port, { method, url, headers: { ...auth(), ...(value === undefined ? {} : { "content-type": "application/json" }) }, ...(value === undefined ? {} : { body: JSON.stringify(value) }) });

  before(async () => {
    machine = fakeMachine();
    token = ensureControlToken(machine.paths.controlDir);
    fs.mkdirSync(machine.paths.claudeBotsDir, { mode: 0o700 });
    server = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, resweepMs: [] });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    machine?.cleanup();
  });

  it("lists, then deletes with the folder, its transcripts and its stored threads' T3 logs", async () => {
    const { files, keep } = seed(machine);
    const folder = path.join(machine.paths.projectsDir, "chief");
    write(path.join(folder, "bot.json"), "{}");
    // The stored state names the threads (written directly: its shape is checked elsewhere).
    write(path.join(machine.paths.botsStateDir, "chief", "state.json"), `${JSON.stringify({ slug: "chief", homeThreadId: HOME_THREAD, previousThreadIds: [OLD_THREAD] })}\n`);
    const info = await call("GET", "/v1/bots/chief/folder");
    assert.equal(info.status, 200);
    // An invalid stored state names no threads: the sessions still list, no T3 log does.
    assert.deepEqual({ ...info.json.transcripts, bytes: undefined }, { sessions: 2, files: 8, providerLogs: 0, codexSessions: 0, bytes: undefined, kept: [] });
    fs.rmSync(path.join(machine.paths.botsStateDir, "chief"), { recursive: true });
    const deleted = await call("DELETE", "/v1/bots/chief/folder");
    assert.equal(deleted.status, 200);
    assert.equal(deleted.json.deleted, true);
    assert.equal(deleted.json.transcripts.sessions, 2);
    assert.equal(deleted.json.transcripts.removed, 8);
    // Without a stored state there is no thread id to go by: T3's logs stay.
    assert.equal(deleted.json.transcripts.providerLogs, 0);
    for (const name of ["s1", "sub", "memory", "s2", "tasks", "debug", "history", "env", "todo", "todo2"]) assert.equal(fs.existsSync(files[name]), false, name);
    for (const name of ["log", "rotated", "oldLog"]) assert.ok(fs.existsSync(files[name]), name);
    for (const [name, file] of Object.entries(keep)) assert.ok(fs.existsSync(file), name);
  });

  it("uses the threads of a valid stored state, and sweeps again when the folder is already gone", async () => {
    const { files } = seed(machine);
    const state = await call("GET", "/v1/bots");
    assert.equal(state.status, 200);
    const stored = {
      stateVersion: 1,
      slug: "chief",
      environmentId: "env-1",
      projectId: "project-1",
      workspaceRoot: path.join(machine.paths.projectsDir, "chief"),
      homeThreadId: HOME_THREAD,
      previousThreadIds: [OLD_THREAD],
      placement: { section: null, pinned: false, hidden: false, label: null },
      primary: false,
      providerInstanceId: "claude-bots",
      model: null,
      install: { source: { kind: "authored" }, specId: "chief", version: "1.0.0", installedAt: "2026-10-14T07:30:00Z", baseFiles: {} },
      trust: { origin: "authored" },
      routines: {},
      grants: [],
      generated: {},
      memory: { audiences: {} },
      rooms: [],
      createdAt: "2026-10-14T07:30:00Z",
      updatedAt: "2026-10-14T07:30:00Z",
    };
    assert.equal((await call("PUT", "/v1/bots/chief/state", stored)).status, 200);
    const info = await call("GET", "/v1/bots/chief/folder");
    assert.equal(info.json.exists, false);
    assert.deepEqual({ ...info.json.transcripts, bytes: undefined }, { sessions: 2, files: 8, providerLogs: 3, codexSessions: 0, bytes: undefined, kept: [] });
    assert.ok(info.json.transcripts.bytes >= 600);
    // The folder went on an earlier try: the delete still clears what it left.
    const deleted = await call("DELETE", "/v1/bots/chief/folder");
    assert.deepEqual({ ...deleted.json, transcripts: { ...deleted.json.transcripts, bytes: undefined } }, { deleted: false, transcripts: { sessions: 2, removed: 8, providerLogs: 3, codexSessions: 0, bytes: undefined, kept: [] } });
    for (const [name, file] of Object.entries(files)) assert.equal(fs.existsSync(file), false, name);
    // Its Slack chat's binding and the owner's words in it go with the Bot (QA P3-4); another Bot's stay.
    const channels = machine.paths.channelsDir;
    write(path.join(channels, "chats.json"), JSON.stringify({ slack: { botId: "chief", identity: "x", threadId: "slack-chief" } }));
    write(path.join(channels, "words.json"), JSON.stringify({ version: 1, chats: { "slack-chief": { botId: "chief", surface: "slack" }, "slack-ana": { botId: "ana", surface: "slack" } }, messages: { m1: { threadId: "slack-chief", text: "my secret plan", at: "x" }, m2: { threadId: "slack-ana", text: "ana's", at: "x" } } }));
    assert.equal((await call("DELETE", "/v1/bots/chief/state")).status, 200);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(channels, "chats.json"), "utf8")), {});
    const words = JSON.parse(fs.readFileSync(path.join(channels, "words.json"), "utf8"));
    assert.deepEqual(Object.keys(words.messages), ["m2"]);
    assert.deepEqual(Object.keys(words.chats), ["slack-ana"]);
  });

  it("deletes the Bot's own temp dir and its shell's env file with the folder (RC2-06); a link planted at the name goes, never followed", async () => {
    const folder = path.join(machine.paths.projectsDir, "temp-bot");
    write(path.join(folder, "bot.json"), "{}");
    const temp = path.join(machine.paths.botTmpDir, `claude-${process.getuid()}`);
    const [typed, resolved] = botFolderSpellings(machine.paths, "temp-bot");
    const own = path.join(temp, claudeProjectKey(resolved));
    const output = write(path.join(own, S1, "tasks", "b1.output"), "the Bot's task output\n");
    const gitconfig = write(path.join(own, "home", ".gitconfig"), "[user]\n\tname = temp-bot\n");
    const decoy = write(path.join(machine.outside, "decoy", "keep.txt"), "not the Bot's\n");
    fs.symlinkSync(path.dirname(decoy), path.join(temp, claudeProjectKey(typed)));
    const other = write(path.join(temp, claudeProjectKey(resolved.replace(/temp-bot$/, "other-bot")), "home", ".gitconfig"), "other\n");
    const envFile = write(path.join(machine.paths.controlDir, "bot-shell", "temp-bot.env"), "export HOME=/x\n");
    const deleted = await call("DELETE", "/v1/bots/temp-bot/folder");
    assert.equal(deleted.status, 200, JSON.stringify(deleted.json));
    assert.equal(deleted.json.transcripts.removed, 2, "the key dir and the planted link");
    assert.deepEqual(deleted.json.transcripts.kept, []);
    for (const file of [output, gitconfig, own, path.join(temp, claudeProjectKey(typed)), envFile]) assert.equal(fs.existsSync(file) || fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined, false, file);
    assert.ok(fs.existsSync(decoy), "what the link pointed at stays");
    assert.ok(fs.existsSync(other), "another Bot's temp dir stays");
  });

  it("never touches transcripts when it refuses the folder", async () => {
    const { files } = seed(machine);
    const folder = path.join(machine.paths.projectsDir, "chief");
    write(path.join(folder, ".git", "HEAD"), "ref\n");
    write(path.join(folder, "bot.json"), "{}");
    assert.equal((await call("DELETE", "/v1/bots/chief/folder")).status, 409);
    for (const [name, file] of Object.entries(files)) assert.ok(fs.existsSync(file), name);
    fs.rmSync(folder, { recursive: true });
    removeBotTranscripts(machine.paths, "chief", { threadIds: [HOME_THREAD, OLD_THREAD] });
  });

  it("clears an earlier Bot's leftovers when a new folder is made on its name", async () => {
    const { files } = seed(machine);
    const made = await call("POST", "/v1/bots/chief/folder", {});
    assert.equal(made.status, 200, JSON.stringify(made.json));
    assert.equal(made.json.leftovers.removed, 8);
    // Its threads' logs belong to threads the new Bot never had: no stored state names them, so they stay.
    assert.equal(made.json.leftovers.providerLogs, 0);
    assert.equal(fs.existsSync(files.s1), false);
    assert.equal(fs.existsSync(files.s2), false);
    assert.ok(fs.existsSync(files.log));
    // A clean name has nothing to report.
    const clean = await call("POST", "/v1/bots/fresh/folder", {});
    assert.deepEqual(Object.keys(clean.json).sort(), ["created", "path"]);
  });

  it("refuses (409 transcripts_kept, nothing made) a name whose leftovers can't all go: the new Bot would see them (review follow-up 3)", async () => {
    const resolved = botFolderSpellings(machine.paths, "foo-notes")[1];
    const dir = path.join(machine.paths.claudeBotsDir, "projects", claudeProjectKey(resolved));
    const theirs = write(path.join(dir, `${S2}.jsonl`), transcript(path.join(path.dirname(resolved), "foo", "notes")));
    const memory = write(path.join(dir, "memory", "MEMORY.md"), "foo/notes\n");
    const refused = await call("POST", "/v1/bots/foo-notes/folder", {});
    assert.equal(refused.status, 409);
    assert.equal(refused.json.code, "transcripts_kept");
    assert.match(refused.json.error, /^Claude keeps transcripts under the name “foo-notes” that the launcher can't remove, and a new Bot there would see them: .*is shared with another folder.*Pick another name, or remove them by hand\.$/);
    // Nothing made, nothing taken: no folder, no creation record, the name free once they go.
    assert.equal(fs.existsSync(path.join(machine.paths.projectsDir, "foo-notes")), false);
    assert.equal(fs.existsSync(path.join(machine.paths.botsStateDir, "foo-notes")), false);
    assert.ok(fs.existsSync(theirs) && fs.existsSync(memory));
    assert.ok(!(await call("GET", "/v1/bots")).json.taken.includes("foo-notes"));
    fs.rmSync(dir, { recursive: true });
    assert.equal((await call("POST", "/v1/bots/foo-notes/folder", {})).status, 200);
  });

  it("lists and deletes a Codex Bot's session logs; a new folder on the name clears an earlier one's, and what of them stays never refuses it (FI-05)", async () => {
    const { paths } = machine;
    const [configured] = botFolderSpellings(paths, "codex-one");
    const mine = write(rolloutPath(paths, "16", "01a1-c1"), rollout(configured));
    const theirs = write(rolloutPath(paths, "16", "01a1-c2"), rollout(path.join(paths.projectsDir, "other")));
    try {
      write(path.join(paths.projectsDir, "codex-one", "bot.json"), "{}");
      const info = await call("GET", "/v1/bots/codex-one/folder");
      assert.equal(info.json.transcripts.codexSessions, 1);
      assert.ok(info.json.transcripts.bytes >= fs.statSync(mine).size);
      const deleted = await call("DELETE", "/v1/bots/codex-one/folder");
      assert.equal(deleted.status, 200);
      assert.equal(deleted.json.transcripts.codexSessions, 1);
      assert.equal(fs.existsSync(mine), false);
      assert.ok(fs.existsSync(theirs));

      // An earlier Bot's log on the name (its delete never ran) goes when a new folder is made there.
      const earlier = write(rolloutPath(paths, "15", "01a1-c3"), rollout(configured));
      // A link under sessions/ is reported for every Bot; for a Codex log it doesn't stop the create.
      fs.symlinkSync(machine.outside, path.join(paths.codexBotsDir, "sessions", "2026", "10", "14"));
      const made = await call("POST", "/v1/bots/codex-one/folder", {});
      assert.equal(made.status, 200, JSON.stringify(made.json));
      assert.equal(made.json.leftovers.codexSessions, 1);
      assert.equal(fs.existsSync(earlier), false);
      assert.ok(fs.existsSync(theirs));
    } finally {
      fs.rmSync(paths.codexBotsDir, { recursive: true, force: true });
      fs.rmSync(path.join(paths.projectsDir, "codex-one"), { recursive: true, force: true });
      fs.rmSync(path.join(paths.botsStateDir, "codex-one"), { recursive: true, force: true });
    }
  });
});

describe("a deleted Bot's conversation, swept again a little later", () => {
  const validState = (paths) => ({
    stateVersion: 1,
    slug: "chief",
    environmentId: "env-1",
    projectId: "project-1",
    workspaceRoot: path.join(paths.projectsDir, "chief"),
    homeThreadId: HOME_THREAD,
    previousThreadIds: [],
    placement: { section: null, pinned: false, hidden: false, label: null },
    primary: false,
    providerInstanceId: "claude-bots",
    model: null,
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

  it("removes what T3 and Claude write after the delete, and leaves a new Bot's transcripts on the name alone", async () => {
    const machine = fakeMachine();
    const token = ensureControlToken(machine.paths.controlDir);
    fs.mkdirSync(machine.paths.claudeBotsDir, { mode: 0o700 });
    // The later sweeps run when this test says, not on a timer: no sleep, nothing that load can reorder.
    const scheduled = [];
    const server = await startControlServer({
      port: 0,
      paths: machine.paths,
      launcherVersion: "0.0.1",
      t3Version: "test",
      dev: true,
      ensureOnStart: false,
      scheduleSweep: (run, ms) => scheduled.push({ run, ms }),
    });
    const runScheduled = () => {
      const due = scheduled.splice(0);
      for (const { run } of due) run();
      return due.map(({ ms }) => ms);
    };
    const port = server.address().port;
    const call = (method, url, value) =>
      request(port, { method, url, headers: { authorization: `Bearer ${token}`, ...(value === undefined ? {} : { "content-type": "application/json" }) }, ...(value === undefined ? {} : { body: JSON.stringify(value) }) });
    const [configured] = botFolderSpellings(machine.paths, "chief");
    const transcriptFile = () => path.join(machine.paths.claudeBotsDir, "projects", claudeProjectKey(configured), `${S1}.jsonl`);
    const log = path.join(machine.paths.t3Home, "userdata", "logs", "provider", `events.${HOME_THREAD}.log`);
    const codexLog = () => rolloutPath(machine.paths, "16", "01a1-late");
    try {
      // 1. Deleted; then T3 logs the session closing, and Claude and Codex append to their logs.
      write(path.join(machine.paths.projectsDir, "chief", "bot.json"), "{}");
      assert.equal((await call("PUT", "/v1/bots/chief/state", validState(machine.paths))).status, 200);
      write(log);
      write(transcriptFile(), transcript(configured));
      const first = await call("DELETE", "/v1/bots/chief/folder");
      assert.deepEqual([first.json.transcripts.providerLogs, first.json.transcripts.sessions], [1, 1]);
      assert.equal(fs.existsSync(transcriptFile()), false);
      assert.equal((await call("DELETE", "/v1/bots/chief/state")).status, 200);
      write(log, "[t] NTIVE: session/close\n");
      // The session's close writes its deleted transcript back with no folder in it (QA-2 B2);
      // another session appends where it ran; a third, which no sweep found the Bot's, records none.
      write(transcriptFile(), closingRewrite(S1));
      const project = path.dirname(transcriptFile());
      const appended = write(path.join(project, `${S2}.jsonl`), `${JSON.stringify({ type: "assistant", cwd: configured })}\n`);
      const unknown = write(path.join(project, `${OTHER}.jsonl`), closingRewrite(OTHER));
      write(codexLog(), rollout(configured));
      // The delete asked for its later sweeps (3 s for a closing session's rewrite, 10 s, 60 s, then
      // 3 and 10 minutes: T3 logs a closing Codex thread just after the minute, RC3-05); they run now.
      assert.deepEqual(runScheduled(), [3_000, 10_000, 60_000, 180_000, 600_000]);
      assert.equal(fs.existsSync(log), false, "T3's late lines go too (the threads were captured at the delete)");
      assert.equal(fs.existsSync(transcriptFile()), false, "and the transcript the closing session wrote back (the first sweep found it the Bot's)");
      assert.equal(fs.existsSync(appended), false, "and a late append that records the folder");
      assert.ok(fs.existsSync(unknown), "a session no sweep found the Bot's, recording no folder, stays");
      fs.rmSync(unknown);
      assert.equal(fs.existsSync(codexLog()), false, "and Codex's session log");

      // 2. Deleted, and a new Bot made on the name before the later sweeps: its transcripts stay.
      write(path.join(machine.paths.projectsDir, "chief", "bot.json"), "{}");
      assert.equal((await call("PUT", "/v1/bots/chief/state", validState(machine.paths))).status, 200);
      assert.equal((await call("DELETE", "/v1/bots/chief/folder")).status, 200);
      assert.equal((await call("DELETE", "/v1/bots/chief/state")).status, 200);
      assert.equal((await call("POST", "/v1/bots/chief/folder", {})).status, 200);
      write(transcriptFile(), transcript(configured));
      write(codexLog(), rollout(configured));
      write(log, "[t] NTIVE: session/close\n");
      assert.deepEqual(runScheduled(), [3_000, 10_000, 60_000, 180_000, 600_000]);
      assert.ok(fs.existsSync(transcriptFile()), "the new Bot's own session is never touched");
      assert.ok(fs.existsSync(codexLog()), "nor its Codex session log");
      assert.equal(fs.existsSync(log), false, "the old thread's log still goes");

      // 3. A sweep due after the server closed does nothing.
      write(path.join(machine.paths.projectsDir, "chief", "bot.json"), "{}");
      assert.equal((await call("PUT", "/v1/bots/chief/state", validState(machine.paths))).status, 200);
      assert.equal((await call("DELETE", "/v1/bots/chief/folder")).status, 200);
      write(log, "[t] NTIVE: session/close\n");
      await new Promise((resolve) => server.close(resolve));
      assert.deepEqual(runScheduled(), [3_000, 10_000, 60_000, 180_000, 600_000]);
      assert.ok(fs.existsSync(log), "nothing runs once the server is closed");
    } finally {
      if (server.listening) server.close();
      machine.cleanup();
    }
  });
});
