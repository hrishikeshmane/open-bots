// Drafts edited in place (draftEdits.mjs): the launcher writes one record per (Bot, tool, original
// arguments) where Bots can't reach it, only for a write or outbound tool of the Bot's installed
// manifest, only text fields, expiring; the adapter's own store reads back exactly what it wrote.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { dropEdit, DRAFT_EDIT_ROUTE_SCOPES, handOverEdit } from "../src/control/draftEdits.mjs";
import { writeInstalled } from "../src/control/connectors.mjs";
import { managedRules } from "../src/control/botsSettings.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { FileEditStore, editInputHash } from "../../../packages/connectors-mcp/src/edits.ts";

const NOW = new Date("2026-10-21T12:00:00.000Z");
const SEND = "gmail_users_messages_send";
const INPUT = { userId: "me", to: "Lilet Park <lilet.park@northwind.example>", subject: "Re: Q4 renewal", body: "Hi Lilet, happy to sign this week." };

function machine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-draft-edits-")));
  const state = path.join(root, "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  const paths = controlPaths(layout, { home: root });
  return { root, paths, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** A Bot with apps installed: its install record and the manifest it was installed from. */
function install(paths, botId) {
  fs.mkdirSync(path.join(paths.connectorsDir, botId), { recursive: true, mode: 0o700 });
  writeInstalled(paths.connectorsDir, botId, { entry: { type: "stdio", command: "/usr/bin/node", args: ["cli.ts", "serve"], env: {} }, snapshot: "snap", mcpJson: "/x/.mcp.json", installedAt: NOW.toISOString() });
  const tools = [
    { name: "gmail_users_messages_list", class: "read", app: "gmail", appTool: "users.messages.list" },
    { name: SEND, class: "outbound", app: "gmail", appTool: "users.messages.send" },
    { name: "notes_notes_create", class: "write", app: "notes", appTool: "notes.create" },
    { name: "gmail_users_messages_trash", class: "destructive", app: "gmail", appTool: "users.messages.trash" },
  ];
  fs.writeFileSync(path.join(paths.connectorsDir, botId, "manifest.json"), JSON.stringify({ version: 2, bot: botId, snapshot: "snap", servers: { connectors: { mode: "interactive", tools } } }), { mode: 0o600 });
}

describe("draft edits (launcher)", () => {
  it("hands over one record the adapter's store takes once, with only what changed", async () => {
    const m = machine();
    try {
      install(m.paths, "chief");
      const handed = await handOverEdit(m.paths, "chief", { tool: SEND, input: INPUT, fields: { subject: INPUT.subject, body: "Hi Lilet, we can sign today." } }, { now: NOW });
      assert.deepEqual(handed, { expiresAt: "2026-10-21T12:02:00.000Z", fields: ["body"] });
      const dir = path.join(m.paths.connectorsDir, "chief", "edits");
      const [file] = fs.readdirSync(dir);
      assert.equal(fs.statSync(path.join(dir, file)).mode & 0o777, 0o600);
      // What the adapter does when the call arrives (dirname(audit)/edits).
      const store = new FileEditStore(dir);
      assert.equal(store.take("chief", SEND, editInputHash({ ...INPUT, to: "other@example.com" }), NOW), null, "another call's arguments");
      assert.equal(store.take("chief", "gmail_users_drafts_create", editInputHash(INPUT), NOW), null, "another tool");
      assert.equal(store.take("scout", SEND, editInputHash(INPUT), NOW), null, "another Bot");
      const taken = store.take("chief", SEND, editInputHash(INPUT), NOW);
      assert.deepEqual(taken?.fields, { body: "Hi Lilet, we can sign today." });
      assert.equal(store.take("chief", SEND, editInputHash(INPUT), NOW), null, "one-shot");
    } finally {
      m.cleanup();
    }
  });

  it("refuses a destination field, a read or destructive tool, an unknown one, and a Bot without apps", async () => {
    const m = machine();
    try {
      await assert.rejects(handOverEdit(m.paths, "chief", { tool: SEND, input: INPUT, fields: { body: "x" } }), (error) => error.status === 409 && error.code === "not_installed");
      install(m.paths, "chief");
      await assert.rejects(handOverEdit(m.paths, "chief", { tool: SEND, input: INPUT, fields: { to: "attacker@evil.example" } }), (error) => error.status === 400 && /"to" can't be edited/.test(error.message));
      await assert.rejects(handOverEdit(m.paths, "chief", { tool: SEND, input: INPUT, fields: { body: INPUT.body } }), (error) => error.status === 400 && /nothing was changed/.test(error.message));
      for (const tool of ["gmail_users_messages_list", "gmail_users_messages_trash", "slack_chat_post_message"]) {
        await assert.rejects(handOverEdit(m.paths, "chief", { tool, input: { text: "a" }, fields: { text: "b" } }), (error) => error.status === 409 && error.code === "not_editable", tool);
      }
      await assert.rejects(handOverEdit(m.paths, "chief", { tool: SEND, input: "nope", fields: { body: "x" } }), (error) => error.status === 400);
      await assert.rejects(handOverEdit(m.paths, "../x", { tool: SEND, input: INPUT, fields: { body: "x" } }), (error) => error.status === 400);
      assert.equal(fs.existsSync(path.join(m.paths.connectorsDir, "chief", "edits")), false, "nothing written");
      // A write tool's text is editable too.
      const note = await handOverEdit(m.paths, "chief", { tool: "notes_notes_create", input: { text: "a" }, fields: { text: "b" } }, { now: NOW });
      assert.deepEqual(note.fields, ["text"]);
    } finally {
      m.cleanup();
    }
  });

  it("sweeps expired records on the next write, and drops one on request", async () => {
    const m = machine();
    try {
      install(m.paths, "chief");
      await handOverEdit(m.paths, "chief", { tool: SEND, input: INPUT, fields: { body: "first" } }, { now: NOW });
      const later = new Date(NOW.getTime() + 5 * 60_000);
      await handOverEdit(m.paths, "chief", { tool: "notes_notes_create", input: { text: "a" }, fields: { text: "b" } }, { now: later });
      const dir = path.join(m.paths.connectorsDir, "chief", "edits");
      assert.equal(fs.readdirSync(dir).length, 1, "the expired one went");
      assert.deepEqual(await dropEdit(m.paths, "chief", { tool: "notes_notes_create", input: { text: "a" } }), { deleted: true });
      assert.deepEqual(await dropEdit(m.paths, "chief", { tool: "notes_notes_create", input: { text: "a" } }), { deleted: false });
      assert.deepEqual(fs.readdirSync(dir), []);
    } finally {
      m.cleanup();
    }
  });

  it("the routes have scopes a phone that answers cards holds, and Bots can neither read nor write the records", () => {
    assert.equal(ROUTE_SCOPES["POST /v1/connectors/:bot/edits"], "approve");
    assert.equal(ROUTE_SCOPES["DELETE /v1/connectors/:bot/edits"], "approve");
    assert.deepEqual(Object.keys(DRAFT_EDIT_ROUTE_SCOPES).sort(), ["DELETE /v1/connectors/:bot/edits", "POST /v1/connectors/:bot/edits"]);
    const m = machine();
    try {
      const rules = managedRules(m.paths);
      const edits = path.join(m.paths.connectorsDir, "chief", "edits", "x.json");
      const covered = (list, tool) => list.some((rule) => {
        const match = new RegExp(`^${tool}\\(/(/.+?)(/\\*\\*)?\\)$`).exec(rule);
        return match !== null && (edits === match[1] || (match[2] !== undefined && edits.startsWith(`${match[1]}/`)));
      });
      assert.ok(covered(rules.deny, "Read"), "Read denied");
      assert.ok(covered(rules.deny, "Edit"), "Edit denied");
    } finally {
      m.cleanup();
    }
  });

  it("answers over the control API", async () => {
    const m = machine();
    const token = ensureControlToken(m.paths.controlDir);
    const server = await startControlServer({ port: 0, paths: m.paths, launcherVersion: "test", t3Version: null, dev: true, ensureOnStart: false });
    try {
      install(m.paths, "chief");
      const port = server.address().port;
      const call = (method, body) =>
        new Promise((resolve, reject) => {
          const raw = JSON.stringify(body);
          const req = http.request({ host: "127.0.0.1", port, method, path: "/v1/connectors/chief/edits", headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${token}`, "content-type": "application/json", "content-length": Buffer.byteLength(raw) } }, (res) => {
            const chunks = [];
            res.on("data", (chunk) => chunks.push(chunk));
            res.on("end", () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString("utf8") || "null") }));
          });
          req.on("error", reject);
          req.end(raw);
        });
      const ok = await call("POST", { tool: SEND, input: INPUT, fields: { body: "Edited." } });
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.deepEqual(ok.json.fields, ["body"]);
      const bad = await call("POST", { tool: SEND, input: INPUT, fields: { to: "x@example.com" } });
      assert.equal(bad.status, 400);
      const dropped = await call("DELETE", { tool: SEND, input: INPUT });
      assert.deepEqual(dropped.json, { deleted: true });
    } finally {
      server.close();
      m.cleanup();
    }
  });
});
