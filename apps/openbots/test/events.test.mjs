// Event triggers (src/events/): the read allowlist in code, and the worker's look (read, filter,
// cursor, dedupe, sign, post) against a fake server, a fake Executor and a fake chat server.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { EVENT_ROUTE_SCOPES } from "../src/events/api.mjs";
import { callReadTool, TOOLS_CALL_ROUTE } from "../src/events/reads.mjs";
import { createEventsService, devEventsIntervalMs, postSigned, SIGNATURE_HEADER } from "../src/events/service.mjs";
import { readTriggers, takeEventsLock } from "../src/events/store.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const EXTERNAL = { version: 1, mode: "external", url: "http://127.0.0.1:1", keyFile: "/dev/null", dataDir: "/tmp/x" };

describe("the read allowlist, in code", () => {
  it("never sends a write tool, a mutation or a tool off the read's list", async () => {
    const sent = [];
    const request = async (...args) => {
      sent.push(args);
      return { status: "completed", value: [] };
    };
    for (const call of [
      { read: "github.issues", tool: "issues.create", kind: "query" },
      { read: "github.issues", tool: "issues.listForRepo", kind: "mutation" },
      { read: "github.issues", tool: "pulls.list", kind: "query" },
      { read: "linear.issues", tool: "save_issue", kind: "query" },
      { read: "deploy", tool: "list_issues", kind: "query" },
    ]) {
      await assert.rejects(callReadTool(EXTERNAL, { ...call, appId: "app_1", input: {} }, { request }), (error) => error.code === "read_refused", JSON.stringify(call));
    }
    assert.equal(sent.length, 0);
  });

  it("sends an allowed read as a query to the one tools route, and refuses an answer that asks for approval", async () => {
    const sent = [];
    const answer = { status: "completed", value: [{ number: 1 }] };
    const request = async (config, method, route, options) => {
      sent.push({ method, route, body: options.body });
      return answer;
    };
    assert.deepEqual(await callReadTool(EXTERNAL, { read: "github.issues", tool: "issues.listForRepo", kind: "query", appId: "app_1", input: { owner: "o", repo: "r" } }, { request }), [{ number: 1 }]);
    assert.deepEqual(sent, [{ method: "POST", route: TOOLS_CALL_ROUTE, body: { app: "app_1", tool: "issues.listForRepo", kind: "query", input: { owner: "o", repo: "r" } } }]);
    answer.status = "approval-required";
    await assert.rejects(callReadTool(EXTERNAL, { read: "github.issues", tool: "issues.listForRepo", kind: "query", appId: "app_1", input: {} }, { request }), (error) => error.code === "read_refused");
    // The fake Executor (no HTTP) can't run a read.
    await assert.rejects(callReadTool({ mode: "fake" }, { read: "github.issues", tool: "issues.listForRepo", kind: "query", appId: "app_1", input: {} }, { request }), /Apps aren't running/);
  });

  it("every route has a scope, and making one stays on the computer", () => {
    for (const [route, scope] of Object.entries(EVENT_ROUTE_SCOPES)) assert.equal(ROUTE_SCOPES[route], scope, route);
    assert.equal(ROUTE_SCOPES["PUT /v1/bots/:bot/events"], "admin");
    assert.equal(ROUTE_SCOPES["DELETE /v1/bots/:bot/events/:routine"], "admin");
  });

  it("a dev launcher's QA interval only", () => {
    assert.equal(devEventsIntervalMs({ dev: true, env: { OPEN_BOTS_DEV_EVENTS_INTERVAL_MS: "3000" } }), 3000);
    assert.equal(devEventsIntervalMs({ dev: false, env: { OPEN_BOTS_DEV_EVENTS_INTERVAL_MS: "3000" } }), null);
    assert.equal(devEventsIntervalMs({ dev: true, env: { OPEN_BOTS_DEV_EVENTS_INTERVAL_MS: "10" } }), null);
  });
});

/** T3's own check (webhookVerification.ts): HMAC-SHA256 over the raw body, hex, after the prefix. */
const verify = (secret, headers, body) => {
  const value = headers[SIGNATURE_HEADER] ?? "";
  if (!value.startsWith("sha256=")) return false;
  const expected = crypto.createHmac("sha256", secret).update(body).digest("hex");
  return crypto.timingSafeEqual(Buffer.from(value.slice(7)), Buffer.from(expected));
};

describe("the events worker", () => {
  let root;
  let paths;
  let server;
  let t3Url;
  let received;
  let hookStatus;
  before(async () => {
    server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        received.push({ path: req.url, headers: req.headers, body });
        res.writeHead(hookStatus, { "content-type": "application/json" }).end(JSON.stringify(hookStatus === 202 ? { deliveryId: `d${received.length}` } : { error: "x" }));
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t3Url = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => new Promise((resolve) => server.close(resolve)));

  let feed;
  let routines;
  let calls;
  let nowMs;
  let guardOk;
  let service;
  const BOT = { botId: "scout", projectId: "project-1", homeThreadId: "thread-home", identity: "id-1" };
  const issue = (number, extra = {}) => ({ number, title: `Issue ${number}`, html_url: `https://github.com/octo/app/issues/${number}`, repository_url: "https://api.github.com/repos/octo/app", labels: [], user: { login: "pat" }, created_at: new Date(nowMs).toISOString(), ...extra });

  beforeEach(() => {
    root = scratchDir("openbots-events-");
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
    fs.mkdirSync(layout.root, { recursive: true });
    paths = controlPaths(layout, { home: root });
    received = [];
    hookStatus = 202;
    nowMs = Date.parse("2026-10-21T09:00:00Z");
    feed = [issue(1)];
    routines = [];
    calls = [];
    guardOk = true;
    const session = {
      listRoutines: async () => routines.map((row) => ({ ...row })),
      listRoutineWebhooks: async () => routines.map((row) => ({ id: row.id, projectId: row.projectId, enabled: row.enabled, path: row.schedule.type === "webhook" ? `/api/hooks/${row.id}/tok-${row.id}` : null, hasSecret: true })),
      upsertWebhookRoutine: async (input) => {
        calls.push(["upsert", input]);
        const id = input.id ?? `scheduled-task:${routines.length + 1}`;
        const row = { id, projectId: input.projectId, enabled: input.enabled, schedule: { type: "webhook" }, title: input.title, prompt: input.prompt, threadId: input.threadId };
        routines = [...routines.filter((candidate) => candidate.id !== id), row];
        return { routine: row, webhook: { id, path: `/api/hooks/${id}/tok-${id}` } };
      },
      setEnabled: async (id, enabled) => {
        calls.push(["setEnabled", id, enabled]);
        routines.find((row) => row.id === id).enabled = enabled;
        return {};
      },
      webhookDeliveries: async (id) => [{ id: "d1", receivedAt: "2026-10-21T09:00:00Z", method: "POST", contentType: "application/json", bodyBytes: 10, outcome: "accepted", signatureVerified: true, missingFields: [], error: null, task: id }],
      webhookDelivery: async (id, deliveryId) => ({ id: deliveryId, task: id }),
      deleteRoutine: async (id) => {
        routines = routines.filter((row) => row.id !== id);
      },
    };
    const catalog = { apps: [{ id: "app_gh", slug: "github", name: "GitHub", copiedFrom: "@executor.sh/github", status: "connected", tools: [{ appTool: "issues.create", kind: "mutation" }, { appTool: "issues.listForRepo", kind: "query" }] }, { id: "app_gmail", slug: "gmail", name: "Gmail", status: "connected", tools: [] }] };
    service = createEventsService({
      paths,
      connect: (body) => body(session),
      t3Url,
      executor: {
        config: () => EXTERNAL,
        catalog: async () => catalog,
        call: (config, call) => callReadTool(config, call, { request: async () => ({ status: "completed", value: feed.map((item) => ({ ...item })) }) }),
      },
      guard: () => guardOk,
      now: () => nowMs,
      readBot: (botId) => (botId === BOT.botId ? { projectId: BOT.projectId, homeThreadId: BOT.homeThreadId, identity: { id: BOT.identity } } : null),
    });
  });

  const save = (filter = { app: "github", repo: "octo/app", kind: "issue", label: null }) =>
    service.save("scout", { title: "Triage", prompt: "Look at it.", enabled: true, model: { instanceId: "fake", model: "default", options: [{ id: "thought_level", value: "medium" }] }, appId: "app_gh", filter });

  it("lists only the connected GitHub, Linear and Sentry apps", async () => {
    assert.deepEqual(await service.sources(), { configured: true, sources: [{ app: "github", appId: "app_gh", name: "GitHub" }] });
  });

  it("saves a signed, Supervised webhook routine paused, records the cursor, then turns it on: no backfill", async () => {
    const saved = await save();
    const [kind, input] = calls[0];
    assert.equal(kind, "upsert");
    assert.equal(input.enabled, false);
    assert.equal(input.threadId, "thread-home");
    // On the Bot's model with its effort, as bot-web sent it.
    assert.deepEqual(input.model, { instanceId: "fake", model: "default", options: [{ id: "thought_level", value: "medium" }] });
    assert.equal(input.prompt, "Look at it.\n\nWhat happened:\n{{body.event}}");
    assert.equal(input.signature.header, SIGNATURE_HEADER);
    assert.match(input.signature.secret, /^[0-9a-f]{64}$/);
    assert.deepEqual(calls.at(-1), ["setEnabled", saved.routineId, true]);
    assert.equal(saved.trigger.primed, true);
    assert.equal(saved.trigger.line, "When a new issue opens in octo/app");
    assert.equal("secret" in saved.trigger, false);
    assert.equal(received.length, 0, "the issue that was there before is never run");
    // The store: 0600, under control/ (Bots are denied it), with the secret.
    const file = path.join(paths.controlDir, "events", "triggers.json");
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(readTriggers(paths).triggers[saved.routineId].secret, input.signature.secret);
  });

  it("posts a new match once, signed as T3 checks it; a non-match and a repeat never", async () => {
    const saved = await save({ app: "github", repo: "octo/app", kind: "issue", label: "bug" });
    const secret = readTriggers(paths).triggers[saved.routineId].secret;
    nowMs += 120_000;
    feed = [issue(3, { labels: [{ name: "docs" }] }), issue(2, { labels: [{ name: "bug" }] }), ...feed];
    await service.cycle();
    assert.equal(received.length, 1);
    const [post] = received;
    assert.equal(post.path, `/api/hooks/${saved.routineId}/tok-${saved.routineId}`);
    assert.ok(verify(secret, post.headers, post.body), "signature");
    assert.equal(post.headers["content-type"], "application/json");
    const body = JSON.parse(post.body);
    assert.equal(body.id, "github:issue:octo/app#2");
    assert.match(body.event, /^New issue #2 in octo\/app: Issue 2/);
    await service.cycle();
    assert.equal(received.length, 1, "dedupe by event id");
    const listed = await service.list("scout");
    assert.deepEqual(listed.triggers[0].posted.map((item) => [item.event, item.status, item.deliveryId]), [["github:issue:octo/app#2", 202, "d1"]]);
  });

  it("a paused routine runs nothing and doesn't flood when resumed; a guard that fails sends nothing and tries again", async () => {
    const saved = await save();
    routines[0].enabled = false;
    nowMs += 60_000;
    feed = [issue(5), ...feed];
    await service.cycle();
    routines[0].enabled = true;
    await service.cycle();
    assert.equal(received.length, 0);
    guardOk = false;
    feed = [issue(6), ...feed];
    await service.cycle();
    assert.equal(received.length, 0);
    assert.match((await service.list("scout")).triggers[0].lastError, /isn't this install's/);
    guardOk = true;
    await service.cycle();
    assert.deepEqual(received.map((post) => JSON.parse(post.body).id), ["github:issue:octo/app#6"]);
    assert.equal(saved.trigger.primed, true);
  });

  it("a server that didn't take it is tried again; a refusal is recorded", async () => {
    await save();
    hookStatus = 500;
    feed = [issue(7), ...feed];
    await service.cycle();
    hookStatus = 202;
    await service.cycle();
    assert.equal(received.length, 2);
    assert.equal((await service.list("scout")).triggers[0].posted.length, 1);
  });

  it("drops a trigger whose routine is gone or runs on a time now; deliveries are the Bot's own", async () => {
    const saved = await save();
    assert.equal((await service.deliveries("scout", saved.routineId)).deliveries[0].outcome, "accepted");
    await assert.rejects(service.deliveries("guest", saved.routineId), (error) => error.status === 404);
    routines[0].schedule = { type: "fixed_time" };
    await service.cycle();
    assert.deepEqual(readTriggers(paths).triggers, {});
  });

  it("refuses an app that isn't connected, a bad filter, another Bot", async () => {
    await assert.rejects(service.save("scout", { title: "T", prompt: "P", enabled: true, model: { instanceId: "fake", model: "default" }, appId: "app_gmail", filter: { app: "github", repo: "octo/app", kind: "issue" } }), (error) => error.code === "not_connected");
    await assert.rejects(save({ app: "github", repo: "nope", kind: "issue" }), (error) => error.code === "bad_filter");
    await assert.rejects(service.save("ghost", {}), (error) => error.status === 404);
  });

  it("one worker per state", () => {
    const release = takeEventsLock(paths);
    try {
      // The same process takes it over (its own lock); another live pid would be refused.
      fs.writeFileSync(path.join(paths.controlDir, "events", "worker.lock"), JSON.stringify({ pid: process.ppid }));
      assert.throws(() => takeEventsLock(paths), /another events worker/);
    } finally {
      fs.rmSync(path.join(paths.controlDir, "events", "worker.lock"), { force: true });
      release();
    }
  });
});

describe("postSigned", () => {
  it("posts only to the webhook route on loopback", async () => {
    await assert.rejects(postSigned("http://example.com/api/hooks/a/b", "{}", "s"), /loopback/);
    await assert.rejects(postSigned("http://127.0.0.1:1/v1/other", "{}", "s"), /loopback/);
    assert.deepEqual(await postSigned("http://127.0.0.1:1/api/hooks/a/b", "{}", "s"), { status: 0, deliveryId: null });
  });
});
