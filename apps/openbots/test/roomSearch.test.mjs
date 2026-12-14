// The room search route on the real control server (GET /v1/search/rooms, roomsApi.mjs): the same
// bearer as every route (none or a wrong one is 401), its `read` scope in the table, and the host's
// answer passed through. Matching, snippets and bounds: rooms.test.mjs "rooms: search".
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

function request(port, url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method: "GET", path: url, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString("utf8") || "null") }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("GET /v1/search/rooms on the control server", () => {
  let root;
  let server;
  let port;
  let token;
  const asked = [];
  const roomHost = {
    bindEnsure: () => undefined,
    search: async (query, options) => {
      asked.push([query, options]);
      return { results: [{ room: "crew", roomName: "Crew", id: "rm_01JABCDEFGHJKMNPQRSTVWXYZ0", kind: "owner", author: { kind: "owner" }, at: "2026-10-18T07:30:00.000Z", snippet: "the cheapest week" }], truncated: false };
    },
  };

  before(async () => {
    root = fs.realpathSync(scratchDir("openbots-room-search-"));
    const state = path.join(root, "opne-bots-dev");
    fs.mkdirSync(state, { recursive: true });
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
    const paths = controlPaths(layout, { home: root });
    token = ensureControlToken(paths.controlDir);
    server = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, resweepMs: [], scheduleSweep: () => {}, roomHost });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  it("is a read, like the room log it searches", () => {
    assert.equal(ROUTE_SCOPES["GET /v1/search/rooms"], "read");
    assert.equal(ROUTE_SCOPES["GET /v1/search/rooms"], ROUTE_SCOPES["GET /v1/rooms/:room/log"]);
  });

  it("refuses a request with no bearer or a wrong one, and never asks the host", async () => {
    assert.equal((await request(port, "/v1/search/rooms?q=cheapest")).status, 401);
    assert.equal((await request(port, "/v1/search/rooms?q=cheapest", { authorization: "Bearer not-the-token" })).status, 401);
    assert.deepEqual(asked, []);
  });

  it("answers the computer's token with the host's hits, the query trimmed and the limit read", async () => {
    const answer = await request(port, "/v1/search/rooms?q=%20cheapest%20&limit=5", { authorization: `Bearer ${token}` });
    assert.equal(answer.status, 200, JSON.stringify(answer.json));
    assert.equal(answer.json.results[0].snippet, "the cheapest week");
    assert.deepEqual(asked.at(-1), ["cheapest", { limit: 5 }]);
    const short = await request(port, "/v1/search/rooms?q=x", { authorization: `Bearer ${token}` });
    assert.equal(short.status, 400);
  });
});
