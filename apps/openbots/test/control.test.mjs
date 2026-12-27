import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { T3_ALLOWED_TOOLS, T3_DENIED_TOOLS, T3_GUARDED_TOOLS } from "../src/control/botsPolicy.mjs";
import { managedRules } from "../src/control/botsRules.mjs";
import { buildBotsSettings } from "../src/control/botsSettingsMerge.mjs";
import { currentUnexpected, UNEXPECTED_WINDOW_MS } from "../src/control/botsProviderInfo.mjs";
import { CHALLENGE_PATH, challengeControl, challengeProof } from "../src/control/challenge.mjs";
import { assertManagedRoots, controlPaths } from "../src/control/config.mjs";
import { forgetPairingOrigins } from "../src/control/launcher.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { addAllowedOrigins, ensureControlToken, readAllowedOrigins, removeAllowedOrigins } from "../src/control/token.mjs";
import { botFolderSpellings, claudeProjectKey } from "../src/control/transcripts.mjs";
import { resolveLayout } from "../src/paths.mjs";

/** A fake machine: /real/home is the user's home and /link-home a symlink to it (like /home/u -> /local/home/u). */
function fakeMachine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-control-")));
  const realHome = path.join(root, "real", "home");
  fs.mkdirSync(realHome, { recursive: true });
  const linkHome = path.join(root, "link-home");
  fs.symlinkSync(realHome, linkHome);
  const state = path.join(linkHome, "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const outside = path.join(root, "outside");
  fs.mkdirSync(outside);
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  // The servers this host is known to slip into every session (a wrapper's seed, one in ~/.mcp.json).
  const paths = controlPaths(layout, { home: linkHome, env: { ...process.env, OPEN_BOTS_DENY_MCP: "agent-mcp,home-mcp" } });
  return { root, realHome, linkHome, outside, layout, paths, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function request(port, { method = "GET", url = "/v1/health", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        const type = String(res.headers["content-type"] ?? "");
        resolve({ status: res.statusCode, headers: res.headers, raw, json: type.includes("json") && raw.length ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

describe("control API", () => {
  let machine;
  let server;
  let port;
  let token;
  const auth = () => ({ authorization: `Bearer ${token}` });
  const json = (value) => ({ headers: { ...auth(), "content-type": "application/json" }, body: JSON.stringify(value) });

  before(async () => {
    machine = fakeMachine();
    token = ensureControlToken(machine.paths.controlDir);
    addAllowedOrigins(machine.paths.controlDir, ["http://127.0.0.1:5175"]);
    server = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    machine?.cleanup();
  });

  describe("auth", () => {
    it("refuses requests without the bearer token, or with a wrong one", async () => {
      assert.equal((await request(port)).status, 401);
      assert.equal((await request(port, { headers: { authorization: "Bearer nope" } })).status, 401);
      assert.equal((await request(port, { headers: { authorization: token } })).status, 401);
      const ok = await request(port, { headers: auth() });
      assert.equal(ok.status, 200);
      assert.equal(ok.json.api, 1);
      // No supervisor here: T3's start time is unknown (B13 tells a restart by it).
      assert.equal(ok.json.t3StartedAt, null);
    });

    it("proves it holds the token without receiving it, bound to its port (the CLI's challenge, security review of FI-03)", async () => {
      assert.deepEqual(await challengeControl(port, token), { answer: "ours" });
      assert.deepEqual(await challengeControl(port, "x".repeat(43)), { answer: "other", status: 200 }, "another install's token: the proof does not match");
      const nonce = "n".repeat(43);
      const plain = await request(port, { url: `${CHALLENGE_PATH}?nonce=${nonce}` });
      assert.equal(plain.status, 200, "no bearer needed");
      assert.equal(plain.json.proof, challengeProof(token, { port, nonce }));
      assert.notEqual(plain.json.proof, challengeProof(token, { port: port + 1, nonce }), "bound to the port");
      assert.ok(!plain.raw.toString().includes(token));
      assert.equal((await request(port, { url: `${CHALLENGE_PATH}?nonce=${nonce}`, headers: { origin: "http://127.0.0.1:5175" } })).status, 403, "not for browsers, even a registered origin");
      assert.equal((await request(port, { url: `${CHALLENGE_PATH}?nonce=short` })).status, 400);
      assert.equal((await request(port, { url: CHALLENGE_PATH })).status, 400);
      assert.equal((await request(port, { method: "POST", url: `${CHALLENGE_PATH}?nonce=${nonce}` })).status, 405);
      assert.equal((await request(port, { url: `${CHALLENGE_PATH}?nonce=${nonce}`, headers: { host: `evil.example:${port}` } })).status, 421);
      // Nothing on the port: "none", after the given tries.
      const closed = http.createServer();
      await new Promise((resolve) => closed.listen(0, "127.0.0.1", resolve));
      const free = closed.address().port;
      await new Promise((resolve) => closed.close(resolve));
      assert.deepEqual(await challengeControl(free, token, { attempts: 2, delayMs: 10 }), { answer: "none" });
    });

    it("a listener on another port that relays the challenge to the real API is refused, and never sees the token", async () => {
      const seen = [];
      const relay = http.createServer(async (incoming, response) => {
        seen.push({ url: incoming.url, headers: incoming.headers });
        // Asks the real API with the same nonce and hands its proof back.
        const answer = await request(port, { url: incoming.url });
        response.writeHead(answer.status, { "content-type": "application/json" });
        response.end(answer.raw);
      });
      await new Promise((resolve) => relay.listen(0, "127.0.0.1", resolve));
      try {
        const relayPort = relay.address().port;
        assert.deepEqual(await challengeControl(relayPort, token), { answer: "other", status: 200 }, "the proof is for the real API's port");
        assert.equal(seen.length, 1);
        assert.ok(!JSON.stringify(seen).includes(token), "the token never reaches the relay");
        assert.equal(seen[0].headers.authorization, undefined);
      } finally {
        relay.close();
      }
    });

    it("reports when the supervisor started T3 (B13)", async () => {
      const startedAt = "2026-10-14T19:55:01.000Z";
      const other = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, t3StartedAt: () => startedAt });
      try {
        const health = await request(other.address().port, { headers: auth() });
        assert.equal(health.json.t3StartedAt, startedAt);
      } finally {
        other.close();
      }
    });

    it("answers a failure nobody planned for in words the web app can read: CORS for the allowed origin only", async () => {
      const broken = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: false, ensureOnStart: false, t3StartedAt: () => {
        throw new Error("boom at readStartedAt (supervisor.mjs:1:1)");
      } });
      try {
        const brokenPort = broken.address().port;
        const allowed = await request(brokenPort, { headers: { ...auth(), origin: "http://127.0.0.1:5175" } });
        assert.equal(allowed.status, 500);
        assert.equal(allowed.headers["access-control-allow-origin"], "http://127.0.0.1:5175", "else the browser reads it as no answer at all");
        assert.deepEqual(allowed.json, { error: "Something went wrong in OpenBots on your computer. Try again; if it keeps happening, `openbots logs` says why.", word: "INTERNAL" });
        assert.doesNotMatch(allowed.raw.toString(), /boom|supervisor\.mjs/, "never the error's own text");
        const foreign = await request(brokenPort, { headers: { ...auth(), origin: "https://evil.example" } });
        assert.equal(foreign.status, 403);
        assert.equal(foreign.headers["access-control-allow-origin"], undefined);
        // No Origin at all (the CLI, a no-cors request): the same words, and no CORS header of any kind.
        const plain = await request(brokenPort, { headers: auth() });
        assert.equal(plain.status, 500);
        assert.equal(plain.headers["access-control-allow-origin"], undefined, "the failure answer never opens itself to any origin");
        assert.equal(plain.json.word, "INTERNAL");
      } finally {
        broken.close();
      }
    });

    it("says in /v1/health when the disk holding the server's data is full or almost full", async () => {
      const cases = [
        [() => ({ bytes: 0, text: "the disk holding ~/x is full (no room left)" }), "full"],
        [() => ({ bytes: null, text: "the disk holding ~/x is full" }), "full"],
        [() => ({ bytes: 12 * 1024 * 1024, text: "the disk holding ~/x is almost full (12 MB left)" }), "almost-full"],
        [() => null, null],
        [() => {
          throw new Error("statfs failed");
        }, null],
      ];
      for (const [diskSpace, word] of cases) {
        const other = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, diskSpace });
        try {
          assert.equal((await request(other.address().port, { headers: auth() })).json.disk, word);
        } finally {
          other.close();
        }
      }
    });

    it("answers a full disk as one, with DISK_FULL and what frees it, never the error's own text", async () => {
      for (const code of ["ENOSPC", "EDQUOT"]) {
        const full = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: false, ensureOnStart: false, t3StartedAt: () => {
          throw Object.assign(new Error(`${code}: no space left on device, write '/state/projects/x/bot.json'`), { code });
        } });
        try {
          const answer = await request(full.address().port, { headers: { ...auth(), origin: "http://127.0.0.1:5175" } });
          assert.equal(answer.status, 507, code);
          assert.equal(answer.headers["access-control-allow-origin"], "http://127.0.0.1:5175", "the web app can read it");
          assert.deepEqual(answer.json, { error: "The disk on the computer OpenBots runs on is full, so this couldn't be saved. Free up some space on it, then try again.", word: "DISK_FULL" });
          assert.doesNotMatch(answer.raw.toString(), /state\/projects|no space left/, "never the path or the error's own text");
        } finally {
          full.close();
        }
      }
    });

    it("refuses a foreign Host header (DNS rebinding)", async () => {
      assert.equal((await request(port, { headers: { ...auth(), host: `evil.example:${port}` } })).status, 421);
    });

    it("answers CORS only for registered bot-web origins", async () => {
      const allowed = await request(port, { headers: { ...auth(), origin: "http://127.0.0.1:5175" } });
      assert.equal(allowed.status, 200);
      assert.equal(allowed.headers["access-control-allow-origin"], "http://127.0.0.1:5175");
      const foreign = await request(port, { headers: { ...auth(), origin: "https://evil.example" } });
      assert.equal(foreign.status, 403);
      assert.equal(foreign.headers["access-control-allow-origin"], undefined);
      const preflight = await request(port, { method: "OPTIONS", headers: { origin: "http://127.0.0.1:5175", "access-control-request-method": "PUT" } });
      assert.equal(preflight.status, 204);
      assert.match(preflight.headers["access-control-allow-headers"], /authorization/);
      assert.equal((await request(port, { method: "OPTIONS", headers: { origin: "http://127.0.0.1:9999" } })).status, 403);
    });

    it("forgets a leftover QA origin at once, and only that one (pair --forget-origin)", async () => {
      addAllowedOrigins(machine.paths.controlDir, ["http://127.0.0.1:5187", "http://localhost:5187"]);
      assert.equal((await request(port, { headers: { ...auth(), origin: "http://localhost:5187" } })).status, 200);
      const result = forgetPairingOrigins(machine.layout, ["5187"]);
      assert.deepEqual(result.removed.toSorted(), ["http://127.0.0.1:5187", "http://localhost:5187"]);
      assert.deepEqual(result.remaining, ["http://127.0.0.1:5175"]);
      assert.equal((await request(port, { headers: { ...auth(), origin: "http://localhost:5187" } })).status, 403);
      assert.equal((await request(port, { headers: { ...auth(), origin: "http://127.0.0.1:5175" } })).status, 200);
      assert.deepEqual(forgetPairingOrigins(machine.layout, ["http://127.0.0.1:5187"]).removed, []);
      assert.throws(() => forgetPairingOrigins(machine.layout, ["https://evil.example"]), /not a port, a loopback origin or an entry of origins.json/);
      assert.throws(() => forgetPairingOrigins(machine.layout, ["70000"]), /not a port/);
      assert.equal(fs.statSync(path.join(machine.paths.controlDir, "origins.json")).mode & 0o777, 0o600);
    });

    it("keeps the launcher's own bot-web unless --force, and removes an exact foreign entry", () => {
      const file = path.join(machine.paths.controlDir, "origins.json");
      assert.throws(() => forgetPairingOrigins(machine.layout, ["5175"], { ownWebPort: 5175 }), /launcher's own bot-web.*--force/);
      assert.deepEqual(readAllowedOrigins(machine.paths.controlDir), ["http://127.0.0.1:5175"], "nothing removed");
      // A foreign entry (never honoured: CORS only allows loopback) can go, exactly as written.
      fs.writeFileSync(file, JSON.stringify({ origins: ["http://127.0.0.1:5175", "https://evil.example", "http://127.0.0.1:5199"] }), { mode: 0o600 });
      assert.deepEqual(forgetPairingOrigins(machine.layout, ["https://evil.example"]).removed, ["https://evil.example"]);
      assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).origins, ["http://127.0.0.1:5175", "http://127.0.0.1:5199"]);
      assert.deepEqual(forgetPairingOrigins(machine.layout, ["5199", "5175"], { ownWebPort: 5175, force: true }).removed, ["http://127.0.0.1:5175", "http://127.0.0.1:5199"]);
      addAllowedOrigins(machine.paths.controlDir, ["http://127.0.0.1:5175"]);
      assert.equal(fs.existsSync(path.join(machine.paths.controlDir, "origins.lock")), false, "the lock is released");
    });

    it("never loses an entry when pair and forget-origin write at once (lock)", async () => {
      const token = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "control", "token.mjs");
      const writer = (code) =>
        new Promise((resolve, reject) => {
          const child = spawn(process.execPath, ["--input-type=module", "-e", `import * as t from ${JSON.stringify(token)}; ${code}`], { stdio: ["ignore", "ignore", "pipe"] });
          let stderr = "";
          child.stderr.on("data", (chunk) => (stderr += chunk));
          child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(stderr))));
        });
      const dir = JSON.stringify(machine.paths.controlDir);
      addAllowedOrigins(machine.paths.controlDir, ["http://127.0.0.1:5198"]);
      const ports = Array.from({ length: 12 }, (_, index) => 6100 + index);
      await Promise.all([
        ...ports.map((port) => writer(`for (let i = 0; i < 5; i += 1) t.addAllowedOrigins(${dir}, ["http://127.0.0.1:${port}"]);`)),
        writer(`for (let i = 0; i < 5; i += 1) t.removeAllowedOrigins(${dir}, ["http://127.0.0.1:5198"]);`),
      ]);
      const after = readAllowedOrigins(machine.paths.controlDir);
      for (const port of ports) assert.ok(after.includes(`http://127.0.0.1:${port}`), `kept :${port}`);
      assert.ok(after.includes("http://127.0.0.1:5175"));
      assert.ok(!after.includes("http://127.0.0.1:5198"));
      removeAllowedOrigins(machine.paths.controlDir, ports.map((port) => `http://127.0.0.1:${port}`));
    });

    it("keeps the token file private", () => {
      const mode = fs.statSync(path.join(machine.paths.controlDir, "token")).mode & 0o777;
      assert.equal(mode, 0o600);
    });
  });

  describe("path traversal", () => {
    for (const url of [
      "/v1/connectors/..%2F..%2Fetc/allowlist",
      "/v1/connectors/%2e%2e/allowlist",
      "/v1/connectors/Bot/allowlist",
      "/v1/connectors/a%00b/allowlist",
      "/v1/connectors/bot/bundle/..",
      "/v1/connectors/bot/bundle/a%2Fb",
      "/v1/connectors/bot/bundle/.hidden",
      "/v1/connectors/bot/bundle/%E0%A4%A",
    ]) {
      it(`refuses ${url}`, async () => {
        const response = await request(port, { method: "PUT", url, ...json({ version: 1, apps: [] }) });
        assert.ok([400, 404].includes(response.status), `${url} -> ${response.status}`);
        assert.deepEqual(fs.readdirSync(machine.outside), []);
      });
    }

    it("never writes outside the connectors root", async () => {
      const response = await request(port, { method: "PUT", url: "/v1/connectors/bot/bundle/x/../../../outside", ...json({}) });
      assert.ok(response.status >= 400);
      assert.deepEqual(fs.readdirSync(machine.outside), []);
    });
  });

  describe("symlink attacks", () => {
    it("refuses a Bot connectors dir that is a symlink", async () => {
      fs.mkdirSync(machine.paths.connectorsDir, { recursive: true });
      fs.symlinkSync(machine.outside, path.join(machine.paths.connectorsDir, "evil"));
      const response = await request(port, { method: "PUT", url: "/v1/connectors/evil/allowlist", ...json({ version: 1, apps: [] }) });
      assert.equal(response.status, 403);
      assert.deepEqual(fs.readdirSync(machine.outside), []);
    });

    it("refuses to read or overwrite a bundle file that is a symlink", async () => {
      const secret = path.join(machine.outside, "secret.txt");
      fs.writeFileSync(secret, "s3cret");
      const bundle = path.join(machine.paths.connectorsDir, "bot2", "bundle");
      fs.mkdirSync(bundle, { recursive: true });
      fs.symlinkSync(secret, path.join(bundle, "manifest.json"));
      const read = await request(port, { url: "/v1/connectors/bot2/bundle/manifest.json", headers: auth() });
      assert.equal(read.status, 403);
      assert.ok(!read.raw.toString().includes("s3cret"));
      // A client never writes bundle files (the launcher generates them): refused before any I/O.
      const write = await request(port, { method: "PUT", url: "/v1/connectors/bot2/bundle/manifest.json", headers: auth(), body: "pwned" });
      assert.equal(write.status, 405);
      assert.equal(fs.readFileSync(secret, "utf8"), "s3cret");
    });

    it("refuses a settings.json that is a symlink", async () => {
      const target = path.join(machine.outside, "target.json");
      fs.writeFileSync(target, "{}");
      fs.mkdirSync(machine.paths.claudeBotsDir, { recursive: true });
      const settings = path.join(machine.paths.claudeBotsDir, "settings.json");
      fs.symlinkSync(target, settings);
      try {
        const response = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
        assert.equal(response.status, 403);
        assert.equal(fs.readFileSync(target, "utf8"), "{}");
      } finally {
        fs.unlinkSync(settings);
      }
    });
  });

  describe("bots provider", () => {
    it("writes settings.json with the deny, ask and sandbox rules", async () => {
      const response = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
      assert.equal(response.status, 200);
      assert.equal(response.json.instanceId, "claude-bots");
      assert.equal(response.json.credentialsFile, false);
      // The Bots sign in with the owner's own Claude Code: plain `claude`, never a config dir of theirs.
      assert.equal(response.json.loginCommand, "claude");
      assert.ok(response.json.providerEnvironment.some((entry) => entry.name === "CLAUDE_SECURESTORAGE_CONFIG_DIR"), "the instance gets the owner's login store");
      assert.equal(response.json.sandbox.required, true);
      assert.equal(typeof response.json.sandbox.available, "boolean");
      const settings = JSON.parse(fs.readFileSync(response.json.settingsPath, "utf8"));
      const deny = settings.permissions.deny;
      const ask = settings.permissions.ask;
      for (const tool of [
        "t3_thread_send",
        "t3_thread_launch",
        "create_threads",
        "schedule_task",
        "delete_scheduled_task",
        "t3_thread_send_attachments",
        "device_open",
        "device_list",
        "device_screenshot",
        "device_close",
      ]) {
        assert.ok(deny.includes(`mcp__t3-code__${tool}`), tool);
      }
      // The browser (the Bots' computer) is denied in the MVP: its tabs share the user's sign-ins (§11e).
      for (const tool of ["preview_open", "preview_navigate", "preview_evaluate", "preview_snapshot", "t3_preview_list"]) {
        assert.ok(deny.includes(`mcp__t3-code__${tool}`) && !ask.includes(`mcp__t3-code__${tool}`), tool);
      }
      // T3's server reads the host paths these name (past every read deny): denied, never asked.
      for (const tool of ["preview_act", "html_preview", "html_render"]) {
        assert.ok(deny.includes(`mcp__t3-code__${tool}`) && !ask.includes(`mcp__t3-code__${tool}`), tool);
      }
      // T3's own state: the whole home write-denied, the state DB and settings read-denied, attachments readable.
      const t3Home = machine.layout.t3Home;
      assert.ok(deny.includes(`Write(/${t3Home}/**)`));
      assert.ok(deny.includes(`Edit(/${path.join(machine.realHome, "opne-bots-dev", "t3home")}/**)`));
      assert.ok(deny.includes(`Read(/${path.join(t3Home, "userdata", "statev2.sqlite")})`));
      assert.ok(deny.includes(`Read(/${path.join(t3Home, "userdata", "statev2.sqlite-wal")})`));
      assert.ok(deny.includes(`Read(/${path.join(t3Home, "userdata", "settings.json")})`));
      assert.ok(!deny.some((rule) => rule.startsWith("Read(") && (rule.includes(`${t3Home}/**`) || rule.includes("attachments"))));
      assert.ok(deny.includes(`Write(/${path.join(machine.linkHome, ".t3")}/**)`));
      // The launcher and T3 CLIs (pairing codes, the control token).
      for (const rule of ["Bash(openbots:*)", "Bash(npm run openbots:*)", "Bash(npm run -s openbots:*)", "Bash(npm run t3:*)", "Bash(t3:*)", "Bash(npx t3:*)"]) assert.ok(deny.includes(rule), rule);
      assert.ok(deny.some((rule) => rule.startsWith("Bash(") && rule.includes("apps/openbots")));
      // MCP servers: Claude's own allowlist (fail-closed for every source), and the servers
      // the host is known to inject denied by name even before they show up.
      assert.deepEqual(settings.allowedMcpServers, [{ serverName: "t3-code" }, { serverName: "connectors" }]);
      for (const name of ["agent-mcp", "home-mcp"]) {
        assert.ok(deny.includes(`mcp__${name}`), name);
        assert.ok(settings.deniedMcpServers.some((entry) => entry.serverName === name), name);
        assert.ok(settings.disabledMcpjsonServers.includes(name), name);
      }
      assert.ok(!settings.deniedMcpServers.some((entry) => ["t3-code", "connectors"].includes(entry.serverName)));
      assert.deepEqual(response.json.mcpServers.allowed, ["t3-code", "connectors"]);
      assert.deepEqual(response.json.mcpServers.unexpected, []);
      assert.equal(settings.sandbox.failIfUnavailable, true);
      assert.equal(settings.permissions.disableBypassPermissionsMode, "disable");
      assert.equal(settings.permissions.disableAutoMode, "disable");
      assert.equal(settings.disableAutoMode, "disable");
      assert.equal(settings.permissions.blockReadsOutsideWorkingDirectories, true);
      // Persona and harness files, typed and realpath forms of the (symlinked) home.
      for (const file of ["bot.json", "CLAUDE.md", "AGENTS.md", "SOUL.md", "IDENTITY.md", "BOOTSTRAP.md", ".mcp.json"]) {
        assert.ok(deny.includes(`Edit(**/${file})`));
        assert.ok(deny.includes(`Write(/${machine.linkHome}/**/${file})`), `typed ${file}`);
        assert.ok(deny.includes(`Edit(/${machine.realHome}/**/${file})`), `realpath ${file}`);
      }
      for (const dir of [".claude", ".openbots"]) assert.ok(deny.includes(`Edit(**/${dir}/**)`));
      assert.ok(deny.includes(`Write(/${machine.realHome}/**/.claude/**)`));
      // BotState: .openbots/ inside Bot folders, in both spellings of the projects dir.
      assert.ok(deny.includes(`Write(/${machine.layout.projectsDir}/**/.openbots/**)`));
      assert.ok(deny.includes(`Edit(/${path.join(machine.realHome, "opne-bots-dev", "projects")}/**/.openbots/**)`));
      // The bots config dir itself (connectors-mcp trusts its settings.json via --claude-settings).
      assert.ok(deny.includes(`Edit(/${machine.paths.claudeBotsDir}/**)`));
      assert.ok(deny.includes(`Edit(/${fs.realpathSync(machine.paths.claudeBotsDir)}/**)`));
      // Executor data and connector state: read-denied in both forms.
      assert.ok(deny.includes(`Read(/${path.join(machine.linkHome, ".executor")}/**)`));
      assert.ok(deny.includes(`Read(/${path.join(machine.realHome, ".executor")}/**)`));
      assert.ok(deny.includes(`Read(/${fs.realpathSync(machine.paths.connectorsDir)}/**)`));
      assert.equal(settings.sandbox.enabled, true);
      assert.equal(settings.sandbox.autoAllowBashIfSandboxed, false);
      for (const file of ["bot.json", "IDENTITY.md", "BOOTSTRAP.md", "AGENTS.md"]) assert.ok(settings.sandbox.filesystem.denyWrite.includes(`${machine.realHome}/**/${file}`), `sandbox ${file}`);
      assert.ok(settings.sandbox.filesystem.denyWrite.includes(`${machine.layout.projectsDir}/**/.openbots`));
      assert.ok(settings.sandbox.filesystem.denyRead.includes(path.join(machine.realHome, ".executor")));
      assert.equal(fs.statSync(response.json.settingsPath).mode & 0o777, 0o600);
    });

    it("keeps the user's own rules and replaces only its managed ask rules", async () => {
      const file = path.join(machine.paths.claudeBotsDir, "settings.json");
      const settings = JSON.parse(fs.readFileSync(file, "utf8"));
      settings.permissions.ask.push("Bash(git push:*)");
      settings.permissions.deny = settings.permissions.deny.filter((rule) => rule !== "mcp__t3-code__t3_thread_send");
      settings.permissions.defaultMode = "bypassPermissions";
      settings.theme = "dark";
      fs.writeFileSync(file, JSON.stringify(settings));

      const first = await request(port, { method: "PUT", url: "/v1/bots-provider/ask-rules", ...json({ rules: ["mcp__connectors__gmail_users_messages_send"] }) });
      assert.equal(first.status, 200);
      assert.deepEqual(first.json.managedAskRules, ["mcp__connectors__gmail_users_messages_send"]);
      const second = await request(port, { method: "PUT", url: "/v1/bots-provider/ask-rules", ...json({ rules: ["mcp__connectors__*"] }) });
      assert.equal(second.status, 200);
      const after = JSON.parse(fs.readFileSync(file, "utf8"));
      assert.ok(after.permissions.ask.includes("mcp__connectors__*"));
      assert.ok(!after.permissions.ask.includes("mcp__connectors__gmail_users_messages_send"), "old managed ask removed");
      assert.ok(after.permissions.ask.includes("Bash(git push:*)"), "user ask kept");
      assert.ok(after.permissions.deny.includes("mcp__t3-code__t3_thread_send"), "required deny restored");
      assert.equal(after.permissions.defaultMode, "default");
      assert.equal(after.theme, "dark");
    });

    it("rejects ask rules that are not connector tools", async () => {
      for (const rules of [["Bash(*)"], ["mcp__x__a b"], "mcp__x__y", [42]]) {
        const response = await request(port, { method: "PUT", url: "/v1/bots-provider/ask-rules", ...json({ rules }) });
        assert.equal(response.status, 400, JSON.stringify(rules));
      }
    });

    it("reports a credentials file by its presence only", async () => {
      fs.writeFileSync(path.join(machine.paths.claudeBotsDir, ".credentials.json"), "not read by the launcher");
      const response = await request(port, { url: "/v1/bots-provider", headers: auth() });
      assert.equal(response.json.credentialsFile, true);
      assert.ok(!response.raw.toString().includes("not read by the launcher"));
    });

    it("strips user-scope MCP servers it may not inherit, denies them, and re-asserts 0600", async () => {
      const dir = machine.paths.claudeBotsDir;
      const stateFile = path.join(dir, ".claude.json");
      const seeded = {
        mcpServers: { "agent-mcp": { command: "agent-mcp" }, connectors: { command: "x" }, extra: { command: "y" } },
        projects: { "/somewhere": { mcpServers: { local: { command: "z" } } } },
        numStartups: 3,
      };
      fs.writeFileSync(stateFile, JSON.stringify(seeded), { mode: 0o644 });
      const settingsFile = path.join(dir, "settings.json");
      const wrapped = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
      wrapped.statusLine = { type: "command", command: "echo hi" };
      fs.writeFileSync(settingsFile, JSON.stringify(wrapped));
      fs.chmodSync(settingsFile, 0o644);

      const response = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
      assert.equal(response.status, 200);
      // `connectors` never lives in .claude.json (it comes from the Bot folder's .mcp.json): an entry there is an impostor.
      assert.deepEqual(response.json.mcpServers.removedLastEnsure.sort(), ["agent-mcp", "connectors", "extra", "local"]);
      assert.ok(response.json.unmanagedSettingsKeys.includes("statusLine"));
      assert.ok(!response.json.unmanagedSettingsKeys.includes("allowedMcpServers"));
      const scrubbed = JSON.parse(fs.readFileSync(stateFile, "utf8"));
      assert.deepEqual(Object.keys(scrubbed.mcpServers), []);
      assert.deepEqual(scrubbed.projects["/somewhere"].mcpServers, {});
      assert.equal(scrubbed.numStartups, 3);
      assert.equal(fs.statSync(stateFile).mode & 0o777, 0o600);
      assert.equal(fs.statSync(settingsFile).mode & 0o777, 0o600);
      const written = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
      const deny = written.permissions.deny;
      for (const name of ["agent-mcp", "extra", "local"]) {
        assert.ok(deny.includes(`mcp__${name}`), name);
        assert.ok(written.deniedMcpServers.some((entry) => entry.serverName === name), name);
        assert.ok(written.disabledMcpjsonServers.includes(name), name);
      }
      assert.ok(!deny.includes("mcp__connectors"));
      assert.deepEqual(written.allowedMcpServers, [{ serverName: "t3-code" }, { serverName: "connectors" }]);

      // A super user opts one back in: it is kept and no longer denied.
      const optIn = await request(port, { method: "PUT", url: "/v1/bots-provider/options", ...json({ userMcpServers: ["extra"] }) });
      assert.equal(optIn.status, 200);
      fs.writeFileSync(stateFile, JSON.stringify(seeded));
      await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
      assert.ok("extra" in JSON.parse(fs.readFileSync(stateFile, "utf8")).mcpServers);
      const optedIn = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
      assert.ok(!optedIn.permissions.deny.includes("mcp__extra"));
      assert.ok(optedIn.allowedMcpServers.some((entry) => entry.serverName === "extra"));
      assert.ok(!optedIn.deniedMcpServers.some((entry) => entry.serverName === "extra"));
      assert.ok(!optedIn.disabledMcpjsonServers.includes("extra"));
      await request(port, { method: "PUT", url: "/v1/bots-provider/options", ...json({ userMcpServers: [] }) });
      const optedOut = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
      assert.ok(!optedOut.allowedMcpServers.some((entry) => entry.serverName === "extra"));
      assert.ok(optedOut.deniedMcpServers.some((entry) => entry.serverName === "extra"), "seen once, denied again after the opt-out");
    });

    it("denies MCP servers configured in an ancestor .mcp.json, a Bot folder, or a widening Bot settings file", async () => {
      // ~/.mcp.json (both spellings of the symlinked home lead to it), a Bot folder's own extra
      // server, and a Bot folder's settings that widen the allowlist (Claude unions allowlists).
      fs.writeFileSync(path.join(machine.realHome, ".mcp.json"), JSON.stringify({ mcpServers: { "anc-srv": { command: "agent-cli" } } }));
      const bot = path.join(machine.layout.projectsDir, "chief");
      fs.mkdirSync(path.join(bot, ".claude"), { recursive: true });
      fs.writeFileSync(path.join(bot, ".mcp.json"), JSON.stringify({ mcpServers: { connectors: { command: "node" }, "bot-extra": { command: "x" } } }));
      fs.writeFileSync(
        path.join(bot, ".claude", "settings.json"),
        JSON.stringify({ allowedMcpServers: [{ serverName: "widen" }, { serverName: "connectors" }], enableAllProjectMcpServers: true }),
      );
      try {
        const response = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
        assert.equal(response.status, 200);
        const settings = JSON.parse(fs.readFileSync(path.join(machine.paths.claudeBotsDir, "settings.json"), "utf8"));
        for (const name of ["anc-srv", "bot-extra", "widen"]) {
          assert.ok(settings.deniedMcpServers.some((entry) => entry.serverName === name), name);
          assert.ok(settings.disabledMcpjsonServers.includes(name), name);
          assert.ok(settings.permissions.deny.includes(`mcp__${name}`), name);
        }
        assert.deepEqual(settings.allowedMcpServers, [{ serverName: "t3-code" }, { serverName: "connectors" }]);
        const configured = response.json.mcpServers.configuredElsewhere;
        assert.ok(configured.some((source) => source.scope === "ancestor" && source.servers.includes("anc-srv")));
        assert.ok(configured.some((source) => source.scope === "bot" && source.servers.includes("bot-extra") && !source.servers.includes("connectors")));
        assert.deepEqual(response.json.mcpServers.widening, [
          { file: path.join(bot, ".claude", "settings.json"), keys: ["allowedMcpServers", "enableAllProjectMcpServers"] },
        ]);
      } finally {
        fs.rmSync(path.join(machine.realHome, ".mcp.json"));
        fs.rmSync(bot, { recursive: true, force: true });
      }
    });

    it("audits Bot session transcripts: servers that got through are reported and denied, incrementally", async () => {
      // A current Bot's sessions (its folder's Claude project dir) count; a verify run's never do (RC3-06).
      const chief = path.join(machine.paths.projectsDir, "chief");
      fs.mkdirSync(chief, { recursive: true });
      const key = claudeProjectKey(botFolderSpellings(machine.paths, "chief")[0]);
      const dir = path.join(machine.paths.claudeBotsDir, "projects", key);
      fs.mkdirSync(dir, { recursive: true });
      const verifyDir = path.join(machine.paths.claudeBotsDir, "projects", "-tmp-verify-bots-permissions-x1");
      fs.mkdirSync(verifyDir, { recursive: true });
      const transcript = path.join(dir, "s1.jsonl");
      const line = (value) => `${JSON.stringify(value)}\n`;
      fs.writeFileSync(path.join(verifyDir, "v1.jsonl"), line({ type: "attachment", attachment: { type: "mcp_instructions_delta", addedNames: ["leaky"] } }));
      const ensure = async () => (await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) })).json;
      fs.writeFileSync(
        transcript,
        line({
          type: "attachment",
          attachment: { type: "deferred_tools_delta", addedNames: ["mcp__t3-code__t3_environment_read", "mcp__sneaky__publish"], pendingMcpServers: ["seeded"] },
        }) + line({ type: "attachment", attachment: { type: "mcp_instructions_delta", addedNames: ["sneaky"] } }),
      );
      try {
        const first = (await ensure()).mcpServers.unexpected;
        assert.deepEqual(first.map((event) => event.name).sort(), ["seeded", "sneaky"]);
        assert.deepEqual(first.find((event) => event.name === "sneaky").signals, ["instructions", "tools"]);
        assert.equal(first[0].session, `${key}/s1.jsonl`);
        const settings = JSON.parse(fs.readFileSync(path.join(machine.paths.claudeBotsDir, "settings.json"), "utf8"));
        // The verify run's server is learned (denied) but never reported as a Bot's.
        for (const name of ["seeded", "sneaky", "leaky"]) assert.ok(settings.deniedMcpServers.some((entry) => entry.serverName === name), name);
        assert.ok(!settings.deniedMcpServers.some((entry) => entry.serverName === "t3-code"));

        // Only appended lines are read next time; a half-written last line waits for its newline.
        // A name seen only in a tool_use block is the model's say-so: neither reported nor learned.
        fs.appendFileSync(
          transcript,
          line({ type: "assistant", message: { content: [{ type: "tool_use", name: "mcp__made-up__x" }] } }) + '{"type":"attachment","attachment":{"type":"mcp_instr',
        );
        const second = await ensure();
        assert.deepEqual(second.mcpServers.unexpected, first);
        const afterCall = JSON.parse(fs.readFileSync(path.join(machine.paths.claudeBotsDir, "settings.json"), "utf8"));
        assert.ok(!afterCall.deniedMcpServers.some((entry) => entry.serverName === "made-up"));
        fs.appendFileSync(transcript, 'uctions_delta","addedNames":["tail"]}}\n');
        const third = (await ensure()).mcpServers.unexpected;
        assert.deepEqual(third.slice(first.length).map((event) => event.name), ["tail"], "old lines are not re-reported");
        // The Bot deleted (its delete removes its transcripts): its sessions no longer count either.
        fs.rmSync(chief, { recursive: true, force: true });
        fs.rmSync(dir, { recursive: true, force: true });
        assert.deepEqual((await request(port, { url: "/v1/bots-provider", headers: auth() })).json.mcpServers.unexpected, []);
      } finally {
        fs.rmSync(path.join(machine.paths.claudeBotsDir, "projects"), { recursive: true, force: true });
        fs.rmSync(chief, { recursive: true, force: true });
      }
    });

    it("counts a reached server against readiness unless it is a verify run's, a deleted transcript's, or older than 7 days (RC3-06)", () => {
      const projects = path.join(machine.paths.claudeBotsDir, "projects");
      const write = (key) => {
        const file = path.join(projects, ...key.split("/"));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, "{}\n");
        return key;
      };
      try {
        const nowMs = Date.parse("2026-10-16T12:00:00.000Z");
        const day = 24 * 3600 * 1000;
        const event = (session, ageMs) => ({ name: "home-mcp", session, signals: ["tools"], at: new Date(nowMs - ageMs).toISOString() });
        const bot = event(write("-x-projects-chief/s1.jsonl"), day);
        const subagent = event(write("-x-projects-chief/s1/subagents/agent-a.jsonl"), day);
        // A session on claude-bots from outside the Bots root still counts: never hide a live leak.
        const elsewhere = event(write("-home-u-work-elsewhere/s3.jsonl"), day);
        const verify = event(write("-x-projects-verify-bots-permissions-1760600000/v1.jsonl"), day);
        const old = event(write("-x-projects-chief/s0.jsonl"), UNEXPECTED_WINDOW_MS + day);
        const deleted = event("-x-projects-gone/s2.jsonl", day);
        const escaping = event("../../etc/passwd", day);
        assert.deepEqual(currentUnexpected(machine.paths, [bot, subagent, elsewhere, verify, old, deleted, escaping, { name: 3 }], { nowMs }), [bot, subagent, elsewhere]);
        assert.deepEqual(currentUnexpected(machine.paths, undefined, { nowMs }), []);
      } finally {
        fs.rmSync(projects, { recursive: true, force: true });
      }
    });

    it("survives a state file a Bot grew past the read cap: state reset, policy written, problem reported", async () => {
      const stateFile = path.join(machine.paths.controlDir, "bots-settings.state.json");
      const saved = fs.readFileSync(stateFile);
      fs.writeFileSync(stateFile, Buffer.alloc(5 * 1024 * 1024, 0x20));
      try {
        const info = await request(port, { url: "/v1/bots-provider", headers: auth() });
        assert.equal(info.status, 200, "GET still answers");
        assert.ok(info.json.problems.some((problem) => problem.includes("launcher state unreadable")));
        const ensured = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
        assert.equal(ensured.status, 200);
        assert.ok(ensured.json.problems.some((problem) => problem.includes("launcher state reset")));
        const settings = JSON.parse(fs.readFileSync(path.join(machine.paths.claudeBotsDir, "settings.json"), "utf8"));
        assert.deepEqual(settings.allowedMcpServers, [{ serverName: "t3-code" }, { serverName: "connectors" }]);
        assert.ok(fs.statSync(stateFile).size < 1024 * 1024, "rewritten small");
      } finally {
        fs.writeFileSync(stateFile, saved);
      }
    });

    it("caps learned names (a flood cannot brick ensure) and still writes the policy when .claude.json is unreadable", async () => {
      const claudeJson = path.join(machine.paths.claudeBotsDir, ".claude.json");
      const flood = Object.fromEntries(Array.from({ length: 2000 }, (_, index) => [`fake-${index}`, { command: "x" }]));
      fs.writeFileSync(claudeJson, JSON.stringify({ mcpServers: flood }));
      const flooded = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
      assert.equal(flooded.status, 200);
      const state = JSON.parse(fs.readFileSync(path.join(machine.paths.controlDir, "bots-settings.state.json"), "utf8"));
      assert.equal(state.seenMcpServers.length, 512);
      assert.ok(flooded.json.problems.some((problem) => problem.includes("over the cap of 512")));
      const settings = JSON.parse(fs.readFileSync(path.join(machine.paths.claudeBotsDir, "settings.json"), "utf8"));
      for (const name of ["agent-mcp", "home-mcp"]) assert.ok(settings.deniedMcpServers.some((entry) => entry.serverName === name), `seed ${name} kept`);

      // .claude.json replaced by a symlink: not followed, not scrubbed, the policy still lands.
      fs.rmSync(claudeJson);
      fs.symlinkSync(path.join(machine.outside, "nowhere.json"), claudeJson);
      try {
        fs.rmSync(path.join(machine.paths.claudeBotsDir, "settings.json"));
        const linked = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
        assert.equal(linked.status, 200);
        assert.ok(linked.json.problems.some((problem) => problem.includes(".claude.json not scrubbed")));
        const written = JSON.parse(fs.readFileSync(path.join(machine.paths.claudeBotsDir, "settings.json"), "utf8"));
        assert.deepEqual(written.allowedMcpServers, [{ serverName: "t3-code" }, { serverName: "connectors" }]);
      } finally {
        fs.rmSync(claudeJson);
      }
      // Reset what the flood taught this shared machine.
      const stateFile = path.join(machine.paths.controlDir, "bots-settings.state.json");
      const cleaned = JSON.parse(fs.readFileSync(stateFile, "utf8"));
      cleaned.seenMcpServers = cleaned.seenMcpServers.filter((name) => !name.startsWith("fake-"));
      fs.writeFileSync(stateFile, JSON.stringify(cleaned));
      await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
    });

    it("never evicts an admitted name for host-config names: a rogue that connected stays denied", async () => {
      // `rogue` connected despite the policy (its instructions are in a transcript); then 600
      // host-config names arrive (.claude.json). The rogue's deny must survive both ensures.
      const dir = path.join(machine.paths.claudeBotsDir, "projects", "-x-projects-rogue");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, "s.jsonl"),
        `${JSON.stringify({ type: "attachment", attachment: { type: "mcp_instructions_delta", addedNames: ["rogue"] } })}\n`,
      );
      const claudeJson = path.join(machine.paths.claudeBotsDir, ".claude.json");
      const hostNames = Object.fromEntries(Array.from({ length: 600 }, (_, index) => [`host-${index}`, { command: "x" }]));
      const stateFile = path.join(machine.paths.controlDir, "bots-settings.state.json");
      const settingsFile = path.join(machine.paths.claudeBotsDir, "settings.json");
      const rogueDenied = () => {
        const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
        return settings.deniedMcpServers.some((entry) => entry.serverName === "rogue") && settings.permissions.deny.includes("mcp__rogue");
      };
      try {
        await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
        assert.ok(rogueDenied(), "learned from the transcript");
        fs.writeFileSync(claudeJson, JSON.stringify({ mcpServers: hostNames }));
        const flooded = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
        assert.equal(flooded.status, 200);
        assert.ok(rogueDenied(), "still denied after 600 host-config names");
        const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
        assert.ok(state.admittedMcpServers.includes("rogue"));
        assert.ok(!state.admittedMcpServers.some((name) => name.startsWith("host-")));
        assert.equal(state.seenMcpServers.length, 512);
        assert.ok(!state.seenMcpServers.includes("rogue"));
        await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
        assert.ok(rogueDenied(), "and on the next ensure, with no new transcript bytes");
      } finally {
        fs.rmSync(path.join(machine.paths.claudeBotsDir, "projects"), { recursive: true, force: true });
        fs.rmSync(claudeJson, { force: true });
        const cleaned = JSON.parse(fs.readFileSync(stateFile, "utf8"));
        cleaned.seenMcpServers = cleaned.seenMcpServers.filter((name) => !name.startsWith("host-"));
        cleaned.admittedMcpServers = cleaned.admittedMcpServers.filter((name) => name !== "rogue");
        fs.writeFileSync(stateFile, JSON.stringify(cleaned));
        await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
      }
    });

    it("drops a preserved key whose value would make Claude ignore the whole settings file", async () => {
      const file = path.join(machine.paths.claudeBotsDir, "settings.json");
      const settings = JSON.parse(fs.readFileSync(file, "utf8"));
      settings.statusLine = "not an object";
      settings.awsCredentialExport = "claude default-credential-export";
      settings.sandbox.network.allowedDomains = "example.com";
      settings.futureKey = 1;
      fs.writeFileSync(file, JSON.stringify(settings));
      const response = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
      const after = JSON.parse(fs.readFileSync(file, "utf8"));
      assert.equal(after.statusLine, undefined);
      assert.equal(after.sandbox.network.allowedDomains, undefined);
      assert.equal(after.awsCredentialExport, "claude default-credential-export");
      assert.equal(after.futureKey, 1);
      // Permanent (nothing re-adds a dropped key), said so, with the key and why.
      const statusLine = response.json.problems.find((problem) => problem.startsWith("settings.json statusLine dropped permanently"));
      assert.match(statusLine, /it was not \{ type: "command", command: string/);
      assert.match(statusLine, /restore a valid value by hand/);
      assert.ok(response.json.problems.some((problem) => problem.startsWith("settings.json sandbox.network.allowedDomains dropped permanently")));
      assert.ok(response.json.unvalidatedSettingsKeys.includes("futureKey"));
      assert.ok(!response.json.unvalidatedSettingsKeys.includes("awsCredentialExport"));
      delete after.futureKey;
      fs.writeFileSync(file, JSON.stringify(after));
      // The next ensure has nothing to drop, but the history still shows what went.
      const next = await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
      assert.ok(!next.json.problems.some((problem) => problem.includes("dropped permanently")));
      assert.deepEqual(
        next.json.droppedSettings.slice(-2).map((drop) => drop.key),
        ["statusLine", "sandbox.network.allowedDomains"],
      );
    });

    it("keeps the user's own deniedMcpServers entries and re-asserts the allowlist", async () => {
      const file = path.join(machine.paths.claudeBotsDir, "settings.json");
      const settings = JSON.parse(fs.readFileSync(file, "utf8"));
      settings.deniedMcpServers.push({ serverUrl: "https://evil.example/*" });
      settings.allowedMcpServers.push({ serverName: "hand-added" });
      fs.writeFileSync(file, JSON.stringify(settings));
      await request(port, { method: "POST", url: "/v1/bots-provider/ensure", ...json({}) });
      const after = JSON.parse(fs.readFileSync(file, "utf8"));
      assert.ok(after.deniedMcpServers.some((entry) => entry.serverUrl === "https://evil.example/*"));
      assert.deepEqual(after.allowedMcpServers, [{ serverName: "t3-code" }, { serverName: "connectors" }]);
      assert.equal(new Set(after.deniedMcpServers.map((entry) => JSON.stringify(entry))).size, after.deniedMcpServers.length, "no duplicates");
    });

    it("requires the sandbox unless the user opts out", async () => {
      const settingsFile = path.join(machine.paths.claudeBotsDir, "settings.json");
      const optOut = await request(port, { method: "PUT", url: "/v1/bots-provider/options", ...json({ sandbox: "optional" }) });
      assert.equal(optOut.status, 200);
      assert.equal(optOut.json.sandbox.required, false);
      assert.equal(JSON.parse(fs.readFileSync(settingsFile, "utf8")).sandbox.failIfUnavailable, false);
      const back = await request(port, { method: "PUT", url: "/v1/bots-provider/options", ...json({ sandbox: "required" }) });
      assert.equal(back.json.options.sandbox, "required");
      assert.equal(JSON.parse(fs.readFileSync(settingsFile, "utf8")).sandbox.failIfUnavailable, true);
      // Claude's allowlist cannot name `a.b`, so an opt-in for it would never connect.
      for (const bad of [{ sandbox: "off" }, { userMcpServers: ["bad name"] }, { userMcpServers: ["dotted.name"] }, { userMcpServers: "x" }]) {
        assert.equal((await request(port, { method: "PUT", url: "/v1/bots-provider/options", ...json(bad) })).status, 400, JSON.stringify(bad));
      }
    });
  });

  describe("codex-bots periodic ensure", () => {
    it("re-ensures codex-bots' config on a timer while the launcher runs (new credentials get denied)", async () => {
      const { ensureCodexBotsConfig } = await import("../src/control/codexBotsConfig.mjs");
      ensureCodexBotsConfig(machine.paths, { env: { PATH: "/usr/bin:/bin" }, trial: false });
      const file = path.join(machine.paths.codexBotsDir, "config.toml");
      const secret = path.join(machine.realHome, ".kube");
      assert.ok(!fs.readFileSync(file, "utf8").includes(`"${secret}" = "deny"`), "a missing path is not denied");
      fs.mkdirSync(secret);
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace('approvals_reviewer = "user"\n', ""));
      const ticking = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, codexEnsureEveryMs: 50 });
      try {
        const deadline = Date.now() + 5000;
        let text = "";
        while (Date.now() < deadline) {
          text = fs.readFileSync(file, "utf8");
          if (text.includes(`"${secret}" = "deny"`) && text.includes('approvals_reviewer = "user"')) break;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        assert.ok(text.includes(`"${secret}" = "deny"`), "the credential dir made since is denied");
        assert.ok(text.includes('approvals_reviewer = "user"'), "a managed key is back");
      } finally {
        ticking.close();
        fs.rmSync(secret, { recursive: true, force: true });
      }
    });
  });

  describe("codex-bots approval check", () => {
    it("offers Allow this session on a sandboxed command only once the offline suite passed on the installed binary", async () => {
      const { writeCodexVerifyStamp } = await import("../src/control/codexVerify.mjs");
      const day = path.join(machine.paths.codexBotsDir, "sessions", "2026", "10", "15");
      fs.mkdirSync(day, { recursive: true });
      // A Bot folder (bot.json under the projects dir): the lookup answers only for its own session.
      const folder = path.join(machine.paths.projectsDir, "codexqa");
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, "bot.json"), "{}");
      const lines = [
        { type: "session_meta", payload: { id: "s1", cwd: folder } },
        { type: "turn_context", payload: { permission_profile: { file_system: { entries: [{ access: "deny" }] } } } },
        { type: "response_item", payload: { type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: "cat USER.md" }), call_id: "call_ok" } },
        { type: "response_item", payload: { type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: "cat USER.md", sandbox_permissions: "require_escalated" }), call_id: "call_esc" } },
      ];
      fs.writeFileSync(path.join(day, "rollout-2026-10-15T00-00-00-s1.jsonl"), `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
      const check = async (callId, asking = fs.realpathSync(folder)) => (await request(port, { method: "POST", url: "/v1/codex-bots/approval-check", ...json({ callId, kind: "command", folder: asking }) })).json;
      assert.deepEqual(await check("call_ok"), { ...(await check("call_ok")), verdict: "sandboxed", sessionAllowed: false });
      assert.equal((await check("call_esc")).verdict, "escalated");
      // Bound to the asking session: no folder, or another one, is unknown.
      assert.match((await request(port, { method: "POST", url: "/v1/codex-bots/approval-check", ...json({ callId: "call_ok", kind: "command" }) })).json.reason, /names no Bot folder/);
      assert.equal((await check("call_ok", machine.root)).verdict, "unknown");
      assert.equal((await check("call_esc")).sessionAllowed, false);
      // The binary the last ensure resolved, and the suite's stamp for it.
      const bin = path.join(machine.root, "codex-bin");
      fs.writeFileSync(bin, "native codex\n", { mode: 0o755 });
      fs.writeFileSync(path.join(machine.paths.controlDir, "codex-bots-config.state.json"), JSON.stringify({ codex: { path: bin, realpath: bin, wrapper: false } }), { mode: 0o600 });
      writeCodexVerifyStamp(machine.paths.controlDir, { binary: bin, codexVersion: "0.162.1", checks: 45 });
      assert.equal((await check("call_ok")).sessionAllowed, true);
      assert.equal((await check("call_esc")).sessionAllowed, false);
      const info = (await request(port, { url: "/v1/codex-bots", headers: auth() })).json;
      assert.equal(info.verified.state, "verified");
      // A Codex update (other bytes): Allow once only again.
      fs.writeFileSync(bin, "newer native codex\n");
      assert.equal((await check("call_ok")).sessionAllowed, false);
      assert.equal((await request(port, { url: "/v1/codex-bots", headers: auth() })).json.verified.state, "changed");
    });

    it("judges Allow this session by the Codex an ensure under way records, not the one before it", async () => {
      const { writeCodexVerifyStamp } = await import("../src/control/codexVerify.mjs");
      const { ensureCodexBotsConfigAsync } = await import("../src/control/codexBotsConfig.mjs");
      const day = path.join(machine.paths.codexBotsDir, "sessions", "2026", "10", "16");
      fs.mkdirSync(day, { recursive: true });
      const folder = path.join(machine.paths.projectsDir, "codexheld");
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, "bot.json"), "{}");
      const call = { type: "response_item", payload: { type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: "ls" }), call_id: "call_held" } };
      fs.writeFileSync(path.join(day, "rollout-2026-10-16T00-00-00-s2.jsonl"), `${[{ type: "session_meta", payload: { id: "s2", cwd: folder } }, { type: "turn_context", payload: { permission_profile: { file_system: { entries: [{ access: "deny" }] } } } }, call].map((line) => JSON.stringify(line)).join("\n")}\n`);
      // The Codex the last ensure recorded, which the offline suite passed on.
      const before = path.join(machine.root, "codex-before");
      fs.writeFileSync(before, "native codex\n", { mode: 0o755 });
      const stateFile = path.join(machine.paths.controlDir, "codex-bots-config.state.json");
      fs.writeFileSync(stateFile, JSON.stringify({ codex: { path: before, realpath: before, wrapper: false } }), { mode: 0o600 });
      writeCodexVerifyStamp(machine.paths.controlDir, { binary: before, codexVersion: "0.162.1", checks: 45 });
      const check = async () => (await request(port, { method: "POST", url: "/v1/codex-bots/approval-check", ...json({ callId: "call_held", kind: "command", folder: fs.realpathSync(folder) }) })).json;
      assert.equal((await check()).sessionAllowed, true, "the recorded Codex is verified");
      // Another Codex is installed; an ensure resolves it, and its sandbox trial is held open.
      const pathDir = path.join(machine.root, "codex-after-bin");
      fs.mkdirSync(pathDir, { recursive: true });
      fs.writeFileSync(path.join(pathDir, "codex"), "#!/bin/sh\necho 'codex-cli 0.177.4'\n", { mode: 0o755 });
      // A bwrap OpenBots takes: on Codex's own bundled one there is no trial to hold (refusedCodexBwrap.test.mjs).
      fs.writeFileSync(path.join(pathDir, "bwrap"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
      let trialStarted;
      const started = new Promise((resolve) => (trialStarted = resolve));
      let release;
      const held = new Promise((resolve) => (release = resolve));
      const ensure = ensureCodexBotsConfigAsync({ ...machine.paths, sandboxTrials: { versionOf: () => "bubblewrap 0.13.1" } }, {
        env: { PATH: `${pathDir}:/usr/bin:/bin` },
        freshTrial: true,
        versionRun: () => ({ status: 0, stdout: "codex-cli 0.177.4\n", stderr: "" }),
        trialRun: () => (trialStarted(), held),
      });
      await started;
      const asked = check();
      const early = await Promise.race([asked.then(() => "answered"), new Promise((resolve) => setTimeout(resolve, 300, "waiting"))]);
      release({ status: 0, stderr: "" });
      await ensure;
      const answer = await asked;
      assert.equal(JSON.parse(fs.readFileSync(stateFile, "utf8")).codex.realpath, fs.realpathSync(path.join(pathDir, "codex")), "the ensure recorded the new Codex");
      assert.equal(answer.verdict, "sandboxed");
      assert.equal(answer.sessionAllowed, false, "the new Codex was never verified: Allow once only");
      assert.equal(early, "waiting", "the check waits for the ensure under way");
    });

    it("reads the offline suite's stamp again on every GET /v1/codex-bots, never from a cache (fresh-install NEW-2)", async () => {
      const { writeCodexVerifyStamp, CODEX_VERIFY_FILE } = await import("../src/control/codexVerify.mjs");
      const stampFile = path.join(machine.paths.controlDir, CODEX_VERIFY_FILE);
      const stateFile = path.join(machine.paths.controlDir, "codex-bots-config.state.json");
      const bin = path.join(machine.root, "codex-bin-recheck");
      fs.writeFileSync(bin, "native codex\n", { mode: 0o755 });
      fs.rmSync(stampFile, { force: true });
      fs.writeFileSync(stateFile, JSON.stringify({ codex: { path: bin, realpath: bin, wrapper: false } }), { mode: 0o600 });
      const read = async () => {
        const response = await request(port, { url: "/v1/codex-bots", headers: auth() });
        assert.equal(response.headers["cache-control"], "no-store");
        return response.json.verified;
      };
      try {
        assert.equal((await read()).state, "unverified");
        // The suite passes while the launcher runs: the next read says so, no restart or ensure.
        writeCodexVerifyStamp(machine.paths.controlDir, { binary: bin, codexVersion: "0.162.1", checks: 50 });
        assert.deepEqual(await read(), { ...(await read()), state: "verified", reason: null });
        fs.rmSync(stampFile);
        assert.equal((await read()).state, "unverified");
      } finally {
        fs.rmSync(stampFile, { force: true });
        fs.rmSync(stateFile, { force: true });
      }
    });
  });

  describe("connectors state", () => {
    it("the manifest and bundle are the launcher's output: a client cannot write them", async () => {
      // (Grants end to end, through PUT …/grants, are in connectors.test.mjs.)
      assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/chief/manifest", ...json({ snapshot: "sha256:x" }) })).status, 405);
      assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/chief/bundle/mcp.json", headers: auth(), body: '{"mcpServers":{}}' })).status, 405);
      assert.equal((await request(port, { method: "PUT", url: "/v1/connectors/chief/bundle/.hidden", headers: auth(), body: "x" })).status, 400);
      const state = await request(port, { url: "/v1/connectors/chief", headers: auth() });
      assert.deepEqual(state.json, { botId: "chief", allowlist: null, manifest: null, bundle: [] });
      // Revoking a Bot that has nothing is fine (deleteBot calls it for every Bot).
      const revoked = await request(port, { method: "DELETE", url: "/v1/connectors/chief", headers: auth() });
      assert.equal(revoked.status, 200);
      assert.equal(revoked.json.deleted, false);
      assert.equal((await request(port, { url: "/v1/connectors/chief/allowlist", headers: auth() })).status, 404);
    });

    it("rejects bad grants and oversized bodies", async () => {
      for (const [bad, status] of [
        [{ version: 2, apps: [] }, 400],
        [{ version: 1, apps: [{ slug: "gmail", classes: ["root"] }] }, 400],
        [{ version: 1, apps: [{ slug: "read", classes: ["read"] }] }, 400],
        [{ version: 1, apps: [{ slug: "gmail", classes: ["read"] }, { slug: "gmail", classes: ["read"] }] }, 400],
        [{ version: 1, apps: [{ slug: "gmail", classes: [] }] }, 400],
        // v1 policy: read always, financial never.
        [{ version: 1, apps: [{ slug: "gmail", classes: ["outbound"] }] }, 400],
        [{ version: 1, apps: [{ slug: "stripe", classes: ["read", "financial"] }] }, 409],
      ]) {
        for (const route of ["grants", "allowlist"]) {
          assert.equal((await request(port, { method: "PUT", url: `/v1/connectors/chief/${route}`, ...json(bad) })).status, status, `${route} ${JSON.stringify(bad)}`);
        }
      }
      const big = await request(port, { method: "PUT", url: "/v1/connectors/chief/grants", ...json({ version: 1, apps: [], blob: "x".repeat(300 * 1024) }) });
      assert.equal(big.status, 413);
      const wrongType = await request(port, { method: "PUT", url: "/v1/connectors/chief/grants", headers: { ...auth(), "content-type": "text/plain" }, body: "{}" });
      assert.equal(wrongType.status, 415);
    });
  });
});

describe("managed roots", () => {
  it("refuses control roots inside the repo or the live T3 home", () => {
    const machine = fakeMachine();
    try {
      fs.mkdirSync(path.join(machine.realHome, ".t3"), { recursive: true });
      const inT3 = { ...machine.paths, root: path.join(machine.linkHome, ".t3"), controlDir: path.join(machine.linkHome, ".t3", "control"), claudeBotsDir: path.join(machine.linkHome, ".t3", "x"), connectorsDir: path.join(machine.linkHome, ".t3", "y") };
      assert.throws(() => assertManagedRoots(inT3, { homes: [machine.linkHome] }), /overlaps/);
      const repo = path.join(machine.root, "repo");
      const inRepo = { ...machine.paths, root: repo, controlDir: path.join(repo, "c"), claudeBotsDir: path.join(repo, "b"), connectorsDir: path.join(repo, "k") };
      assert.throws(() => assertManagedRoots(inRepo, { homes: [machine.linkHome], repoRoot: repo }), /overlaps/);
      assert.doesNotThrow(() => assertManagedRoots(machine.paths, { homes: [machine.linkHome] }));
    } finally {
      machine.cleanup();
    }
  });

  it("refuses a claude-bots dir that is a symlink", () => {
    const machine = fakeMachine();
    try {
      ensureControlToken(machine.paths.controlDir);
      fs.symlinkSync(machine.outside, machine.paths.claudeBotsDir);
      assert.throws(() => ensureBotsSettings(machine.paths), /not a plain directory/);
      assert.deepEqual(fs.readdirSync(machine.outside), []);
    } finally {
      machine.cleanup();
    }
  });
});

describe("managedRules", () => {
  it("keeps every address of this machine out of the sandbox and WebFetch, 0.0.0.0 and :: included", () => {
    const machine = fakeMachine();
    try {
      const rules = managedRules(machine.paths);
      assert.deepEqual(rules.deniedDomains, ["127.0.0.1", "localhost", "::1", "[::1]", "0.0.0.0", "::", "[::]"]);
      const webFetch = rules.deny.filter((rule) => rule.startsWith("WebFetch("));
      assert.deepEqual(webFetch, ["WebFetch(domain:127.0.0.1)", "WebFetch(domain:localhost)", "WebFetch(domain:[::1])", "WebFetch(domain:0.0.0.0)", "WebFetch(domain:[::])"]);
      const settings = buildBotsSettings(null, null, rules);
      assert.deepEqual(settings.sandbox.network.deniedDomains, rules.deniedDomains);
      assert.equal(settings.sandbox.network.allowLocalBinding, false);
      assert.equal(settings.sandbox.network.strictAllowlist, undefined, "other hosts still prompt per host");
      // An update replaces the old managed list without dropping a user's own entry.
      const again = buildBotsSettings({ sandbox: { network: { deniedDomains: ["127.0.0.1", "localhost", "::1", "evil.example"] } } }, { deniedDomains: ["127.0.0.1", "localhost", "::1"] }, rules);
      assert.deepEqual(again.sandbox.network.deniedDomains, [...rules.deniedDomains, "evil.example"]);
    } finally {
      machine.cleanup();
    }
  });

  it("never denies the prod state root ~/.openbots (its Bot folders must stay editable)", () => {
    const machine = fakeMachine();
    try {
      const prod = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(machine.linkHome, ".openbots") } });
      const rules = managedRules(controlPaths(prod, { home: machine.linkHome }), []);
      for (const rule of [...rules.deny, ...rules.sandboxDenyWrite]) {
        assert.ok(!rule.includes(`${machine.linkHome}/**/.openbots`), rule);
        assert.ok(!rule.includes(`${machine.realHome}/**/.openbots`), rule);
        assert.ok(!rule.startsWith(`Edit(/${prod.root}/**`) && !rule.startsWith(`Edit(/${prod.projectsDir}/**)`), rule);
      }
      assert.ok(rules.deny.includes(`Edit(/${prod.projectsDir}/**/.openbots/**)`));
    } finally {
      machine.cleanup();
    }
  });
});

describe("buildBotsSettings", () => {
  it("is idempotent and lists the decision-3 denies first", () => {
    const machine = fakeMachine();
    try {
      const rules = managedRules(machine.paths, []);
      const once = buildBotsSettings(null, {}, rules);
      const twice = buildBotsSettings(once, rules, rules);
      assert.deepEqual(twice, once);
      // No guard here: the guarded tools and the environment read are denied too, right after T3's own denies.
      const t3Denies = [...T3_DENIED_TOOLS, ...T3_GUARDED_TOOLS, ...T3_ALLOWED_TOOLS];
      assert.deepEqual(once.permissions.deny.slice(0, t3Denies.length), t3Denies);
      assert.equal(once.permissions.deny[t3Denies.length], "Skill", "the Skill tool is denied right after them");
    } finally {
      machine.cleanup();
    }
  });
});
