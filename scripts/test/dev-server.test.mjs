// A dev script's first question: does this checkout's dev server answer (scripts/lib/devServer.mjs),
// and what `npm run smoke:fake` says when it does not.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { devServerAnswers, ENVIRONMENT_PATH } from "../lib/devServer.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** A port nothing listens on: bound, read and closed. */
const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer().once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/** A loopback server answering every request with `status` and `body`. */
const answering = (status, body) =>
  new Promise((resolve) => {
    const seen = [];
    const server = http.createServer((request, response) => {
      seen.push(request.url);
      response.writeHead(status, { "content-type": "application/json" });
      response.end(body);
    });
    server.listen(0, "127.0.0.1", () => resolve({ port: server.address().port, seen, close: () => new Promise((done) => server.close(done)) }));
  });

describe("devServerAnswers", () => {
  it("is false when nothing listens", async () => {
    assert.equal(await devServerAnswers({ port: await freePort() }), false);
  });
  it("is true for a server that names its environment, asked on its environment path", async () => {
    const server = await answering(200, JSON.stringify({ environmentId: "env-1", serverVersion: "x" }));
    try {
      assert.equal(await devServerAnswers({ port: server.port }), true);
      assert.deepEqual(server.seen, [ENVIRONMENT_PATH]);
    } finally {
      await server.close();
    }
  });
  it("is false for another program on the port (no environment id, an error status, not JSON)", async () => {
    for (const [status, body] of [[200, "{}"], [404, JSON.stringify({ environmentId: "env-1" })], [200, "<html>"]]) {
      const server = await answering(status, body);
      try {
        assert.equal(await devServerAnswers({ port: server.port }), false, `${status} ${body}`);
      } finally {
        await server.close();
      }
    }
  });
});

describe("npm run smoke:fake with no dev server", () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-smoke-words-"));
  after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  it("says what it talks to and what to run, in plain words", async () => {
    const port = await freePort();
    const env = { ...process.env, OPEN_BOTS_DEV_DIR: path.join(scratch, "dev"), OPEN_BOTS_SERVER_PORT: String(port) };
    delete env.OPEN_BOTS_T3_PORT;
    const result = spawnSync(process.execPath, [path.join(repoRoot, "scripts", "smoke-fake.mjs"), "--port", String(port)], { cwd: repoRoot, env, encoding: "utf8", timeout: 60_000 });
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stderr, `[openbots] error: no dev server answers on 127.0.0.1:${port}. \`npm run smoke:fake\` runs against this checkout's dev server, not an install made with \`openbots setup\`: start it with \`npm run openbots -- start\` (or pass --port <its port>), then run this again\n`);
    assert.doesNotMatch(result.stderr, /T3|t3/);
  });
});
