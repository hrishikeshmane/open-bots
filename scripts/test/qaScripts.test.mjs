// What the by-hand QA scripts refuse before they start anything (scripts/qa/worst-case-e2e.ts,
// scripts/qa/package-e2e.mjs). Every listener here is on 127.0.0.1 and stands in for a stack; no
// browser, no server, no crontab.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const script = (name) => path.join(repo, "scripts/qa", name);

/** Runs a script to its end without blocking this process (its stand-in servers must answer). */
const run = (file, args, env = {}) =>
  new Promise((resolve) => {
    const childEnv = { ...process.env, ...env };
    for (const key of ["OPEN_BOTS_SERVER_PORT", "OPEN_BOTS_CONTROL_PORT", "OPEN_BOTS_WEB_PORT", "OPEN_BOTS_T3_PORT"]) if (!(key in env)) delete childEnv[key];
    execFile(process.execPath, [file, ...args], { cwd: repo, env: childEnv, timeout: 60_000 }, (error, stdout, stderr) => resolve({ code: error ? (error.code ?? 1) : 0, stdout, stderr }));
  });

const freePort = () =>
  new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/** A loopback server answering each path in `routes` with its JSON. */
const serveJson = (routes) =>
  new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      const body = routes[request.url?.split("?")[0] ?? ""];
      response.writeHead(body === undefined ? 404 : 200, { "content-type": "application/json" });
      response.end(body === undefined ? "{}" : JSON.stringify(body));
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });

describe("package-e2e's stages", () => {
  it("leave out cron unless it is named: it writes the real crontab", async () => {
    const plain = await run(script("package-e2e.mjs"), ["--print-stages"]);
    assert.equal(plain.code, 0, plain.stderr);
    assert.equal(plain.stdout.trim(), "sums,suite,server,lifecycle,setup,run,update,uninstall,installer");
    const named = await run(script("package-e2e.mjs"), ["--print-stages", "--only", "sums,cron"]);
    assert.equal(named.stdout.trim(), "sums,server,cron");
  });
});

describe("worst-case-e2e before it starts", () => {
  let scratch;
  const servers = [];
  before(() => {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), "qa-scripts-test-"));
    fs.mkdirSync(path.join(scratch, "control"), { recursive: true });
    fs.writeFileSync(path.join(scratch, "control", "token"), "test-token\n", { mode: 0o600 });
  });
  after(() => {
    for (const server of servers) server.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  });
  const worstCase = async (port, webPort) => run(script("worst-case-e2e.ts"), ["--port", String(port), "--control-port", String(await freePort()), "--web-port", String(webPort), "--out", path.join(scratch, "out")], { OPEN_BOTS_DEV_DIR: scratch });

  it("with no server on its port, exits 2 and names the command that starts one", async () => {
    const port = await freePort();
    const result = await worstCase(port, await freePort());
    assert.equal(result.code, 2, result.stderr);
    assert.match(result.stderr, new RegExp(`no OpenBots server answers on http://127\\.0\\.0\\.1:${port}`));
    assert.match(result.stderr, new RegExp(`OPEN_BOTS_SERVER_PORT=${port} OPEN_BOTS_CONTROL_PORT=\\d+ npm run openbots -- start`));
  });

  it("refuses a web app that names another server, with the dev:web command that fixes it", async () => {
    const stack = await serveJson({ "/.well-known/t3/environment": { environmentId: "env-test" } });
    const web = await serveJson({ "/openbots.json": { defaultServerUrl: "http://127.0.0.1:4773" } });
    servers.push(stack.server, web.server);
    const result = await worstCase(stack.port, web.port);
    assert.equal(result.code, 2, result.stderr);
    assert.match(result.stderr, /names http:\/\/127\.0\.0\.1:4773, not/);
    assert.match(result.stderr, /NOT_THIS_INSTALL/);
    assert.match(result.stderr, new RegExp(`OPEN_BOTS_WEB_PORT=${web.port} OPEN_BOTS_DEFAULT_SERVER_URL=http://127\\.0\\.0\\.1:${stack.port} OPEN_BOTS_VITE_WATCH=0 npm run dev:web`));
  });

  it("refuses a production preview for the dev gallery", async () => {
    const stack = await serveJson({ "/.well-known/t3/environment": { environmentId: "env-test" } });
    // `vp preview` answers with its build's service worker setting; this one names the right server.
    const web = await serveJson({ "/openbots.json": { defaultServerUrl: `http://127.0.0.1:${stack.port}`, serviceWorker: false } });
    servers.push(stack.server, web.server);
    const result = await worstCase(stack.port, web.port);
    assert.equal(result.code, 2, result.stderr);
    assert.match(result.stderr, /is a production build \(`preview`\), which has no \/dev\/worst-case/);
  });
});

describe("bots-settings-bytes", () => {
  it("--help says how to run it and exits 0, before it makes anything", async () => {
    const help = await run(script("bots-settings-bytes.mjs"), ["--help"]);
    assert.equal(help.code, 0, help.stderr);
    assert.match(help.stdout, /^Usage: node scripts\/qa\/bots-settings-bytes\.mjs <checkout> <bots>/m);
    assert.match(help.stdout, /--keep DIR/);
  });

  it("--keep leaves a state whose home link resolves inside the kept copy", async () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "qa-bsb-keep-"));
    after(() => fs.rmSync(scratch, { recursive: true, force: true }));
    const keep = path.join(scratch, "kept");
    const result = await run(script("bots-settings-bytes.mjs"), [repo, "7", "--keep", keep]);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(fs.realpathSync(path.join(keep, "link-home")), path.join(fs.realpathSync(keep), "real", "home"));
    assert.ok(fs.existsSync(path.join(keep, "link-home", "dev", "control", "bots-settings.state.json")));
  });
});
