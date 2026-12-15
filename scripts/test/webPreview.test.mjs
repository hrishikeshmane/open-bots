// A browser script's bot-web on its --web-port (scripts/lib/webPreview.mjs): kept when this
// checkout's build already answers there, started when nothing does, refused when something else does.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { builtWebId, ensureWebPreview, previewEnv, webOnPort } from "../lib/webPreview.mjs";

const roots = [];
const servers = [];
after(() => {
  for (const server of servers) server.close();
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});
function checkout(buildId) {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-web-preview-")));
  roots.push(repo);
  if (buildId !== null) {
    fs.mkdirSync(path.join(repo, "apps/bot-web/dist"), { recursive: true });
    fs.writeFileSync(path.join(repo, "apps/bot-web/dist/openbots-build.json"), JSON.stringify({ buildId, precache: 1, version: "0.0.0" }));
  }
  return repo;
}
/** A loopback listener answering /openbots.json with `body` (or a 404 page). */
async function listener(status, body) {
  const server = http.createServer((_request, response) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(body);
  });
  servers.push(server);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server.address().port;
}
/** A loopback port nothing listens on. */
async function freePort() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

describe("webPreview", () => {
  it("reads this checkout's build id, or null when bot-web isn't built", () => {
    assert.equal(builtWebId(checkout("abc123")), "abc123");
    assert.equal(builtWebId(checkout(null)), null);
  });
  it("tells this checkout's build from another server and from nothing", async () => {
    const ours = await listener(200, JSON.stringify({ buildId: "abc123" }));
    const stale = await listener(200, JSON.stringify({ buildId: "old" }));
    const page = await listener(404, "<html>not found</html>");
    const failing = await listener(500, JSON.stringify({ buildId: "abc123" }));
    const none = await freePort();
    assert.deepEqual(await webOnPort(`http://127.0.0.1:${ours}`, "abc123"), { kind: "ours" });
    assert.equal((await webOnPort(`http://127.0.0.1:${stale}`, "abc123")).kind, "other");
    assert.equal((await webOnPort(`http://127.0.0.1:${page}`, "abc123")).kind, "other");
    assert.equal((await webOnPort(`http://127.0.0.1:${failing}`, "abc123")).kind, "other");
    assert.deepEqual(await webOnPort(`http://127.0.0.1:${none}`, "abc123"), { kind: "none" });
  });
  it("keeps a server that already serves this build, and never stops it", async () => {
    const port = await listener(200, JSON.stringify({ buildId: "abc123" }));
    const result = await ensureWebPreview({ repo: checkout("abc123"), webPort: port, t3Url: "http://127.0.0.1:1", controlPort: 2, logFile: path.join(os.tmpdir(), "unused.log") });
    assert.equal(result.ok, true);
    assert.equal(result.started, false);
  });
  it("refuses, with the reason, a port held by something else or a checkout with no build", async () => {
    const port = await listener(200, JSON.stringify({ buildId: "old" }));
    const held = await ensureWebPreview({ repo: checkout("abc123"), webPort: port, t3Url: "http://127.0.0.1:1", controlPort: 2, logFile: path.join(os.tmpdir(), "unused.log") });
    assert.equal(held.ok, false);
    assert.match(held.reason, /not with this checkout's bot-web build abc123 \(HTTP 200, build old\)/);
    const unbuilt = await ensureWebPreview({ repo: checkout(null), webPort: port, t3Url: "http://127.0.0.1:1", controlPort: 2, logFile: path.join(os.tmpdir(), "unused.log") });
    assert.equal(unbuilt.ok, false);
    assert.match(unbuilt.reason, /isn't built/);
  });
  it("starts the preview without the caller's OPEN_BOTS_* or proxy settings, on this run's ports", () => {
    const caller = { PATH: "/usr/bin", HOME: "/h", OPEN_BOTS_WEB_PORT: "9", OPEN_BOTS_CONTROL_PORT: "8", OPEN_BOTS_DEFAULT_SERVER_URL: "http://127.0.0.1:4773", OPEN_BOTS_EXPECTED_T3_VERSION: "0.0.1", HTTPS_PROXY: "http://127.0.0.1:1", NODE_USE_ENV_PROXY: "1" };
    const env = previewEnv(caller, { webPort: 7034, t3Url: "http://127.0.0.1:7023", controlPort: 7029 });
    assert.deepEqual(env, { PATH: "/usr/bin", HOME: "/h", OPEN_BOTS_WEB_PORT: "7034", OPEN_BOTS_DEFAULT_SERVER_URL: "http://127.0.0.1:7023", OPEN_BOTS_CONTROL_PORT: "7029" });
  });
});
