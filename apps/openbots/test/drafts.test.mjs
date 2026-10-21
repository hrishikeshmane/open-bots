// "Describe a Bot" (control/draftsApi.mjs): POST /v1/drafts runs one turn through the launcher's
// server session in a fresh folder of its own, and removes the folder and the turn's transcripts
// after a reply and after a failure; it validates the text, runs one draft at a time and needs the
// server's text generation on an OpenBots instance.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { DRAFT_RESWEEP_MS, DRAFT_ROUTE_SCOPES, draftModel } from "../src/control/draftsApi.mjs";
import { ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { claudeProjectKey } from "../src/control/transcripts.mjs";
import { resolveLayout } from "../src/paths.mjs";

const SESSION = "c4a1f2e3-5b6d-4e7f-8a9b-0c1d2e3f4a5b";
const THREAD = "0d9e8f7a-6b5c-4d3e-9f2a-1b0c9d8e7f6a";
const PROJECT = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const REPLY = '{"name":"Garden Helper"}';
const TEXT = "A Bot that helps me plan the garden on weekends.";
const FAKE_SETTINGS = { textGenerationModelSelection: { instanceId: "fake", model: "default" }, providerInstances: { fake: { driver: "acpRegistry", enabled: true } } };

function request(port, { method = "POST", url = "/v1/drafts", headers = {}, body } = {}) {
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

function write(file, content = "x") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

const transcript = (cwd) => `${JSON.stringify({ type: "user", cwd, sessionId: SESSION, message: { role: "user", content: "hi" } })}\n`;

describe("POST /v1/drafts", () => {
  let root;
  let paths;
  let server;
  let port;
  let token;
  let connected = true;
  /** What the stand-in turn does: `(input) => result` (may throw); every input is recorded. */
  let turn = async () => ({ reply: REPLY, projectId: PROJECT, threadId: THREAD, nativeIds: [SESSION] });
  const inputs = [];
  const swept = [];
  const lines = [];
  /** The files the turn left outside its folder (written by the stand-in, like Claude would). */
  let left = [];
  const connect = async (run) => {
    if (!connected) throw new Error("T3 isn't up");
    return run({
      draftTurn: async (input) => {
        inputs.push({ ...input, mode: fs.statSync(input.workspaceRoot).mode & 0o777, entries: fs.readdirSync(input.workspaceRoot) });
        const real = fs.realpathSync(input.workspaceRoot);
        const project = path.join(paths.claudeBotsDir, "projects", claudeProjectKey(real));
        left = [write(path.join(project, `${SESSION}.jsonl`), transcript(real)), write(path.join(paths.claudeBotsDir, "tasks", SESSION, "1.json")), write(path.join(paths.t3Home, "userdata", "logs", "provider", `events.${THREAD}.log`))];
        return turn(input);
      },
    });
  };
  const post = (body, raw = false) => request(port, { headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: raw ? body : JSON.stringify(body) });

  before(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-drafts-")));
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
    paths = controlPaths(layout, { home: root });
    token = ensureControlToken(paths.controlDir);
    fs.mkdirSync(paths.claudeBotsDir, { recursive: true, mode: 0o700 });
    server = await startControlServer({
      port: 0,
      paths,
      launcherVersion: "0.0.1",
      t3Version: "test",
      dev: true,
      ensureOnStart: false,
      resweepMs: [],
      scheduleSweep: (run, ms) => swept.push({ run, ms }),
      t3Connect: connect,
      log: (line) => lines.push(line),
    });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });
  beforeEach(() => {
    connected = true;
    turn = async () => ({ reply: REPLY, projectId: PROJECT, threadId: THREAD, nativeIds: [SESSION] });
    write(paths.t3SettingsFile, JSON.stringify(FAKE_SETTINGS));
    inputs.length = 0;
    swept.length = 0;
    lines.length = 0;
    left = [];
  });

  const drafts = () => (fs.existsSync(paths.draftsDir) ? fs.readdirSync(paths.draftsDir) : []);

  it("runs one turn on the server's text generation in a fresh 0700 folder, then removes the folder and the turn's transcripts", async () => {
    const result = await post({ text: TEXT });
    assert.equal(result.status, 200, JSON.stringify(result.json));
    assert.deepEqual(result.json, { reply: REPLY, model: { instanceId: "fake", model: "default" } });
    assert.equal(inputs.length, 1);
    const [input] = inputs;
    assert.equal(path.dirname(input.workspaceRoot), paths.draftsDir);
    assert.equal(input.mode, 0o700);
    assert.deepEqual(input.entries, []);
    assert.deepEqual(input.model, { instanceId: "fake", model: "default" });
    assert.equal(input.timeoutMs, 150_000);
    assert.match(input.prompt, /^\[open-bots describe\]\n/);
    assert.ok(input.prompt.includes(`<description>\n${TEXT}\n</description>`));
    assert.deepEqual(drafts(), [], "the folder is gone");
    for (const file of left) assert.equal(fs.existsSync(file), false, file);
    // A session the chat delete closes writes its transcript back: the same sweep runs again later.
    assert.deepEqual(swept.map((entry) => entry.ms), [...DRAFT_RESWEEP_MS]);
    const project = path.dirname(left[0]);
    const late = write(path.join(project, `${SESSION}.jsonl`), `${JSON.stringify({ type: "last-prompt", sessionId: SESSION })}\n`);
    swept[0].run();
    assert.equal(fs.existsSync(late), false, "named by the turn's own session, with no folder in it: it goes too");
    // One line, never the text.
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^draft: fake\/default, \d+ ms, a reply of 24 characters$/);
    assert.ok(!lines.join("\n").includes("garden"));
  });

  it("a failed turn is a 502 with a short plain message, and its folder and transcripts go all the same", async () => {
    // As the adapter's session rejects: its own error, the turn's DraftTurnError (with the ids) as the cause.
    turn = async () => {
      const draft = Object.assign(new Error("it took longer than 150 s"), { draft: { projectId: PROJECT, threadId: THREAD, nativeIds: [SESSION] } });
      throw Object.assign(new Error("it took longer than 150 s", { cause: draft }), { stack: "Error: at secret.ts:1" });
    };
    const result = await post({ text: TEXT });
    assert.equal(result.status, 502);
    assert.equal(result.json.error, "The model didn't answer: it took longer than 150 s.");
    assert.ok(!JSON.stringify(result.json).includes("secret.ts"));
    assert.deepEqual(drafts(), []);
    for (const file of left) assert.equal(fs.existsSync(file), false, file);
    assert.equal(swept.length, DRAFT_RESWEEP_MS.length);
    assert.match(lines[0], /^draft: failed on fake\/default after \d+ ms: it took longer than 150 s$/);
  });

  it("refuses text that is missing, too short or too long before anything runs", async () => {
    for (const [body, status, words] of [
      [{}, 400, "Describe the Bot you want first."],
      [{ text: 42 }, 400, "Describe the Bot you want first."],
      [{ text: "a garden" }, 400, "Say a little more about the Bot you want."],
      [{ text: TEXT, extra: true }, 400, "unknown field extra"],
      [{ text: "x".repeat(20_001) }, 413, "That's more than 20,000 characters; shorten it."],
    ]) {
      const result = await post(body);
      assert.equal(result.status, status, JSON.stringify(body).slice(0, 60));
      assert.equal(result.json.error, words);
    }
    assert.equal((await post("[1]", true)).status, 400);
    assert.equal((await post("{", true)).status, 400);
    assert.equal((await post({ text: "x".repeat(20_000) })).status, 200, "20,000 characters is still fine");
    assert.equal(inputs.length, 1);
  });

  it("one draft at a time: a second one while the first runs is a 409, and the next one after it runs", async () => {
    let release;
    turn = () => new Promise((resolve) => (release = () => resolve({ reply: REPLY, projectId: PROJECT, threadId: THREAD, nativeIds: [] })));
    const first = post({ text: TEXT });
    while (inputs.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await post({ text: TEXT });
    assert.equal(second.status, 409);
    assert.equal(second.json.error, "A draft is already being written.");
    release();
    assert.equal((await first).status, 200);
    turn = async () => ({ reply: REPLY, projectId: PROJECT, threadId: THREAD, nativeIds: [] });
    assert.equal((await post({ text: TEXT })).status, 200);
    assert.equal(inputs.length, 2);
    assert.deepEqual(drafts(), []);
  });

  it("503 without the server's text generation on an OpenBots instance, or without the server", async () => {
    write(paths.t3SettingsFile, JSON.stringify({}));
    let result = await post({ text: TEXT });
    assert.equal(result.status, 503);
    assert.match(result.json.error, /text generation isn't set yet/);
    write(paths.t3SettingsFile, JSON.stringify({ textGenerationModelSelection: { instanceId: "codex", model: "gpt-5" } }));
    result = await post({ text: TEXT });
    assert.equal(result.status, 503);
    assert.match(result.json.error, /runs on "codex", which OpenBots doesn't set up/);
    connected = false;
    write(paths.t3SettingsFile, JSON.stringify(FAKE_SETTINGS));
    result = await post({ text: TEXT });
    assert.equal(result.status, 503, "a session that didn't open is the server not answering");
    assert.equal(result.json.error, "the launcher couldn't reach the server: T3 isn't up");
    assert.equal(inputs.length, 0);
    assert.deepEqual(drafts(), []);
  });

  it("is the computer's alone (admin), and listed in the route scopes", () => {
    assert.deepEqual(DRAFT_ROUTE_SCOPES, { "POST /v1/drafts": "admin" });
    assert.equal(ROUTE_SCOPES["POST /v1/drafts"], "admin");
  });
});

describe("draftModel", () => {
  it("takes the server's text generation on claude-bots, codex-bots or the dev fake agent only", () => {
    assert.deepEqual(draftModel({ textGenerationModelSelection: { instanceId: "claude-bots", model: "claude-haiku-5-5" } }), { instanceId: "claude-bots", model: "claude-haiku-5-5" });
    assert.deepEqual(draftModel({ textGenerationModelSelection: { instanceId: "codex-bots", model: "gpt-5.4-mini" } }), { instanceId: "codex-bots", model: "gpt-5.4-mini" });
    assert.deepEqual(draftModel(FAKE_SETTINGS), { instanceId: "fake", model: "default" });
    for (const settings of [null, {}, { textGenerationModelSelection: { instanceId: "claude-bots" } }, { textGenerationModelSelection: { instanceId: "fake", model: "default" } }, { textGenerationModelSelection: { instanceId: "claudeAgent", model: "x" } }]) {
      assert.throws(() => draftModel(settings), (error) => error.status === 503, JSON.stringify(settings));
    }
  });
});
