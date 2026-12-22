// Per-Bot permission levels (permissions.mjs, rulesLevel.mjs, the answerer's level path): the
// stored default and each Bot's own level, what a card is about, and which cards the launcher
// answers Allow once by itself at each level.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import * as Bots from "../src/control/bots.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { botLevel, levelUses, readPermissions, updatePermissions } from "../src/control/permissions.mjs";
import { createClaims } from "../src/control/ruleClaims.mjs";
import { createRulesAnswerer } from "../src/control/rulesAnswerer.mjs";
import { commandAction, editAction } from "../src/control/rulesLevel.mjs";
import { claudeProjectKey } from "../src/control/transcripts.mjs";
import { canonicalPath, resolveLayout } from "../src/paths.mjs";

const roots = [];
after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function machine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-levels-")));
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
  return { root, paths, folder: canonicalPath(folder) };
}

/** Claude's own record of the card's call (the raw input the answerer checks). */
function recordCall(paths, folder, toolUseId, name, input) {
  const dir = path.join(paths.claudeBotsDir, "projects", claudeProjectKey(folder));
  fs.mkdirSync(dir, { recursive: true });
  const line = JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: toolUseId, name, input }] } });
  fs.appendFileSync(path.join(dir, "11111111-1111-4111-8111-111111111111.jsonl"), `${line}\n`);
}

const RUN = { id: "run-1", ordinal: 1, status: "running", userMessageId: "m1", requestedAt: "2026-10-16T12:00:00Z", startedAt: "2026-10-16T12:00:00Z", completedAt: null, workStartedAt: null, queueHeld: false, scheduledTaskId: null };
const USER = { kind: "user", id: "u-1", messageId: "m1", runId: "run-1", text: "hi", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null };
const approvalOf = (requestKind) => ({ requestId: "req-1", requestKind, live: true, providerSessionId: "session-1", nativeId: "call-req-1", runId: "run-1", createdAt: "2026-10-16T12:00:00Z", prompt: null, appName: null, options: null, providerTurnId: null });

/** A Claude Bot's file-change card for `file`. */
const editChat = (file) => ({
  model: { instanceId: "claude-bots", model: "claude-haiku-4-5" },
  providerSession: { id: "session-1", instanceId: "claude-bots", status: "running" },
  pending: { approvals: [approvalOf("file-change")], questions: [] },
  runs: [RUN],
  items: [
    { kind: "file_change", id: "fc-1", nativeId: "call-req-1", runId: "run-1", status: "pending", fileName: file, paths: [file], additions: null, deletions: null },
    { kind: "approval", id: "ap-1", requestId: "req-1", nativeId: "call-req-1", runId: "run-1", status: "pending", requestKind: "file-change" },
    USER,
  ],
});

/** The fake agent's "/approve <text>" card (T3 keeps only "Ran command" of the call). */
const fakeChat = (text) => ({
  model: { instanceId: "fake", model: "default" },
  providerSession: { id: "session-1", instanceId: "fake", status: "running" },
  pending: { approvals: [approvalOf("command")], questions: [] },
  runs: [RUN],
  items: [
    { ...USER, text: `/approve ${text}` },
    { kind: "command", id: "c-1", nativeId: "call-req-1", runId: "run-1", status: "pending", title: "Ran command", command: "Ran command" },
    { kind: "approval", id: "ap-1", requestId: "req-1", nativeId: "call-req-1", runId: "run-1", status: "pending", requestKind: "command" },
  ],
});

/** Runs the answerer on one card and returns what it answered. */
async function answersFor(m, chat, { wait = 400 } = {}) {
  const answers = [];
  const watch = async (_options, { signal, onOpen, onItem }) => {
    onOpen({ threadChat: async () => chat, respond: async (...args) => answers.push(args), pendingPreview: async () => null, runRoutineId: async () => null, routines: async () => [] });
    onItem({ kind: "snapshot", projects: [{ id: "project-1", title: "Scout", workspaceRoot: m.folder }], threads: [{ id: "thread-1", projectId: "project-1", pendingRuntimeRequest: { id: "req-1", kind: "approval" } }] });
    await new Promise((resolve) => signal.addEventListener("abort", resolve));
  };
  const answerer = createRulesAnswerer({ paths: m.paths, t3Url: "http://127.0.0.1:4773", session: { token: () => "t" }, claims: createClaims(), watch, env: { PATH: "/usr/bin:/bin" } });
  answerer.start();
  await new Promise((resolve) => setTimeout(resolve, wait));
  answerer.stop();
  return answers;
}

describe("the permissions store", () => {
  it("defaults to Ask for important things, keeps a Bot's own level, and puts it back on the default", async () => {
    const m = machine();
    assert.deepEqual(await readPermissions(m.paths), { defaultLevel: "important", bots: {} });
    await updatePermissions(m.paths, { defaultLevel: "ask" });
    await updatePermissions(m.paths, { bot: "scout", level: "everything" });
    assert.equal(await botLevel(m.paths, "scout"), "everything");
    assert.equal(await botLevel(m.paths, "other"), "ask");
    assert.equal((fs.statSync(path.join(m.paths.controlDir, "permissions.json")).mode & 0o777).toString(8), "600");
    await updatePermissions(m.paths, { bot: "scout", level: null });
    assert.equal(await botLevel(m.paths, "scout"), "ask");
  });

  it("refuses an unknown level or Bot id", async () => {
    const m = machine();
    await assert.rejects(updatePermissions(m.paths, { defaultLevel: "full-access" }), /defaultLevel/);
    await assert.rejects(updatePermissions(m.paths, { bot: "scout", level: "always" }), /level/);
    await assert.rejects(updatePermissions(m.paths, { bot: "../x", level: "ask" }), /bot id/);
    await assert.rejects(updatePermissions(m.paths, {}), /a change/);
  });

  it("reads a damaged file as the default", async () => {
    const m = machine();
    fs.mkdirSync(m.paths.controlDir, { recursive: true });
    fs.writeFileSync(path.join(m.paths.controlDir, "permissions.json"), "{ not json");
    assert.equal(await botLevel(m.paths, "scout"), "important");
  });
});

describe("what a card is about", () => {
  const posture = { sandboxed: true, cwdPinned: true, shellPinned: true };

  it("names a shell command by where it runs and what it reaches", () => {
    const m = machine();
    const ctx = { ...posture, folder: m.folder, botFolders: [m.folder] };
    assert.equal(commandAction("ls notes && wc -l notes/*.md", ctx), "shell");
    assert.equal(commandAction("echo hi > /dev/null", ctx), "shell");
    assert.equal(commandAction(`cat ${m.folder}/notes/a.md`, ctx), "shell");
    assert.equal(commandAction("cat ~/.ssh/id_rsa", ctx), "shell-outside");
    assert.equal(commandAction("cp notes/a.md /tmp/x", ctx), "shell-outside");
    assert.equal(commandAction("cat ../other/notes.md", ctx), "shell-outside");
    assert.equal(commandAction("ls", { ...ctx, cwdPinned: false }), "shell-outside");
    assert.equal(commandAction("ls", { ...ctx, sandboxed: false }), "shell-unsandboxed");
  });

  it("reads a command as the shell will: how a delete or a place outside is written changes nothing", () => {
    const m = machine();
    const ctx = { ...posture, folder: m.folder, botFolders: [m.folder] };
    fs.symlinkSync(m.root, path.join(m.folder, "out"));
    for (const command of ["echo a\nrm x", "{ rm x; }", "if true; then rm x; fi", "A=1 rm x", "env rm x", "timeout 5 rm x", "\\rm x", "'rm' x", "bash -c 'rm x'", "eval 'rm x'", "find . -name x -exec rm {} +", "R=rm; $R x", "! rm x", "nohup rm x", "sh <<E\nrm x\nE", "python3 -c 'import os; os.remove(\"x\")'"]) assert.notEqual(commandAction(command, ctx), "shell", command);
    for (const command of ["cat a/../../x", "cat ./../x", "cat \\/etc/x", "cat {/etc/x,}", "cat $'\\x2fetc/x'", "cat ${X:-/etc/x}", "cat out/x", "cp out/x y", "tar -cf t.tar -C/etc .", "cd out && cat x", "cat $OLDPWD/x", "xargs cat < list"]) assert.equal(commandAction(command, ctx), "shell-outside", command);
    // What can't be read is the person's: a quote never closed, a script longer than the reader takes.
    for (const command of ["echo 'never closed", "echo $(ls", `echo ${"x ".repeat(40_000)}`, "ls | xargs head", "cd out && ls"]) assert.equal(commandAction(command, ctx), "shell-outside", command.slice(0, 40));
    for (const command of ["ls notes | sort -u > notes/list.txt", "git commit -m 'rm the old notes'", "for f in notes/*.md; do wc -l \"$f\"; done", "grep -rn 'rm -rf' notes", "cd notes && ls", "python3 notes/run.py --out notes/x"]) assert.equal(commandAction(command, ctx), "shell", command);
  });

  it("names an edit by the file it writes", () => {
    const m = machine();
    const ctx = { folder: m.folder, botFolders: [m.folder] };
    assert.equal(editAction(path.join(m.folder, "notes", "a.md"), ctx), "edit");
    assert.equal(editAction(path.join(m.folder, "AGENTS.md"), ctx), "edit-protected");
    assert.equal(editAction(path.join(m.root, "home", ".ssh", "authorized_keys"), ctx), "edit-outside");
    fs.symlinkSync(path.join(m.root, "home"), path.join(m.folder, "notes", "out"));
    assert.equal(editAction(path.join(m.folder, "notes", "out", ".zshrc"), ctx), "edit-outside", "a link out of the folder");
  });
});

describe("the answerer at each level", () => {
  it("an edit waits while another chat of the Bot runs a command, is checked again, and then answered", async () => {
    const m = machine();
    const file = path.join(m.folder, "notes", "a.md");
    recordCall(m.paths, m.folder, "call-req-1", "Write", { file_path: file, content: "x" });
    const beside = (status) => ({ ...editChat(file), pending: { approvals: [], questions: [] }, items: [{ kind: "command", id: "c-9", nativeId: "call-9", runId: "run-9", status, title: "Bash", command: "sleep 9" }] });
    for (const swapped of [false, true]) {
      let other = beside("running");
      const answers = [];
      const watch = async (_options, { signal, onOpen, onItem }) => {
        onOpen({ threadChat: async (id) => (id === "thread-2" ? other : editChat(file)), respond: async (...args) => answers.push(args), pendingPreview: async () => null, runRoutineId: async () => null, routines: async () => [] });
        onItem({ kind: "snapshot", projects: [{ id: "project-1", title: "Scout", workspaceRoot: m.folder }], threads: [{ id: "thread-1", projectId: "project-1", activeRunId: "run-1", pendingRuntimeRequest: { id: "req-1", kind: "file-change" } }, { id: "thread-2", projectId: "project-1", activeRunId: "run-9", pendingRuntimeRequest: null }] });
        await new Promise((resolve) => signal.addEventListener("abort", resolve));
      };
      const answerer = createRulesAnswerer({ paths: m.paths, t3Url: "http://127.0.0.1:4773", session: { token: () => "t" }, claims: createClaims(), watch, env: { PATH: "/usr/bin:/bin" } });
      answerer.start();
      await new Promise((resolve) => setTimeout(resolve, 700));
      assert.deepEqual(answers, [], "a command runs");
      if (swapped) {
        // What the command did: the folder is a link out of the Bot's folder now.
        fs.renameSync(path.join(m.folder, "notes"), path.join(m.folder, "kept"));
        fs.symlinkSync(m.root, path.join(m.folder, "notes"));
      }
      other = beside("completed");
      await new Promise((resolve) => setTimeout(resolve, 900));
      answerer.stop();
      assert.deepEqual(answers, swapped ? [] : [["thread-1", "req-1", "accept"]], swapped ? "its file moved: the person's" : "the command is over");
    }
  });

  it("Ask for important things answers an edit in the Bot folder; Ask every time leaves it", async () => {
    const m = machine();
    const file = path.join(m.folder, "notes", "a.md");
    recordCall(m.paths, m.folder, "call-req-1", "Write", { file_path: file, content: "x" });
    assert.deepEqual(await answersFor(m, editChat(file)), [["thread-1", "req-1", "accept"]]);
    assert.deepEqual(levelUses(m.paths, "scout").map((use) => [use.ruleId, use.requestId, use.summary]), [["level:important", "req-1", "Edit notes/a.md"]]);
    await updatePermissions(m.paths, { bot: "scout", level: "ask" });
    assert.deepEqual(await answersFor(m, editChat(file)), []);
  });

  it("asks for the persona under Ask for important things and allows it under Allow everything; an edit outside the folder always asks", async () => {
    const m = machine();
    const persona = path.join(m.folder, "AGENTS.md");
    recordCall(m.paths, m.folder, "call-req-1", "Write", { file_path: persona, content: "x" });
    assert.deepEqual(await answersFor(m, editChat(persona)), []);
    await updatePermissions(m.paths, { bot: "scout", level: "everything" });
    assert.deepEqual(await answersFor(m, editChat(persona)), [["thread-1", "req-1", "accept"]]);
    const outside = path.join(m.root, "home", ".zshrc");
    recordCall(m.paths, m.folder, "call-req-1", "Write", { file_path: outside, content: "x" });
    assert.deepEqual(await answersFor(m, editChat(outside)), []);
  });

  it("never answers an edit whose call Claude recorded differently", async () => {
    const m = machine();
    const file = path.join(m.folder, "notes", "a.md");
    recordCall(m.paths, m.folder, "call-req-1", "Write", { file_path: `${file} `, content: "x" });
    assert.deepEqual(await answersFor(m, editChat(file), { wait: 1800 }), []);
  });

  it("reads the fake agent's words on a dev launcher: a send asks until Allow everything, a payment always asks", async () => {
    const m = machine();
    assert.equal(m.paths.dev, true);
    assert.deepEqual(await answersFor(m, fakeChat("send it")), [], "important: a send asks");
    assert.deepEqual(await answersFor(m, fakeChat("save the notes")), [["thread-1", "req-1", "accept"]], "important: an app change runs");
    await updatePermissions(m.paths, { bot: "scout", level: "everything" });
    assert.deepEqual(await answersFor(m, fakeChat("send it")), [["thread-1", "req-1", "accept"]], "everything: a send runs");
    assert.deepEqual(await answersFor(m, fakeChat("pay the invoice")), [], "everything: a payment asks");
    await updatePermissions(m.paths, { bot: "scout", level: "ask" });
    assert.deepEqual(await answersFor(m, fakeChat("save the notes")), [], "ask: nothing runs");
  });

  it("reads a fake agent's file change by its file, like a Claude Bot's edit", async () => {
    const m = machine();
    const fakeEdit = (file) => ({ ...editChat(file), model: { instanceId: "fake", model: "default" }, providerSession: { id: "session-1", instanceId: "fake", status: "running" } });
    assert.deepEqual(await answersFor(m, fakeEdit(path.join(m.folder, "notes", "a.md"))), [["thread-1", "req-1", "accept"]]);
    assert.deepEqual(await answersFor(m, fakeEdit(path.join(m.folder, "AGENTS.md"))), []);
  });
});

describe("a shell command that deletes is a delete, whatever the sandbox allows", async () => {
  const { commandAction, commandDeletes } = await import("../src/control/rulesLevel.mjs");
  const ctx = { sandboxed: true, cwdPinned: true, shellPinned: true, folder: os.tmpdir() };

  it("names deleting commands anywhere in a list or pipeline", () => {
    for (const command of ["rm -rf build", "ls && rm notes.md", "find . -name '*.log' -delete", "git clean -fdx", "git reset --hard HEAD~1", "echo x | xargs rm", "sudo rm a", "truncate -s 0 log.txt", "git push origin main --force"]) {
      assert.equal(commandDeletes(command), true, command);
      assert.equal(commandAction(command, ctx), "delete", command);
    }
    // Reading a device outside the folder makes it a command outside the folder, which asks too.
    assert.equal(commandDeletes("dd if=/dev/zero of=disk.img"), true);
    assert.equal(commandAction("dd if=/dev/zero of=disk.img", ctx), "shell-outside");
  });

  it("leaves ordinary commands alone, words that only contain rm too", () => {
    for (const command of ["ls -la", "npm run format", "git status", "cat rmdir-notes.txt", "echo 'confirm'", "mkdir out && cp a.md out/"]) {
      assert.equal(commandDeletes(command), false, command);
      assert.equal(commandAction(command, ctx), "shell", command);
    }
  });
});
