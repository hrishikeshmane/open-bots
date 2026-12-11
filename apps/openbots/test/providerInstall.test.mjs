// Connect Claude: Claude Code installed into OpenBots' own folder (providerInstall.mjs), the Bots
// signed in with Claude Code's own login (control/claudeSignIn.mjs), and their control API routes.
// A stand-in release host on 127.0.0.1 and stand-in CLIs: nothing is downloaded and no one signs in.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { createClaudeSignIn, signInLink } from "../src/control/claudeSignIn.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { PROVIDER_SETUP_ROUTE_SCOPES } from "../src/control/providerSetupApi.mjs";
import { APP_SIGN_IN_MARKER, cliInstallDirs, cliSearchPath, findOnPath, ownerLoginStore, ownedCliBin, useOwnedStateRoot } from "../src/control/sandbox.mjs";
import { ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { CLAUDE_RELEASES, claudePlatform, createClaudeInstaller, findProviderCliIn, installClaude, InstallError, releaseBase } from "../src/providerInstall.mjs";

const scratch = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-connect-")));
const binary = (version) => Buffer.from(`#!/bin/sh\nif [ "$1" = "--version" ]; then echo "${version} (Claude Code)"; exit 0; fi\nexit 3\n`);
const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

/** A release host as Claude Code's: /stable, /<v>/manifest.json, /<v>/<platform>/claude. */
async function releaseHost({ version = "9.9.9", platform = "linux-x64", body = binary(version), manifestSha = sha(body), manifestSize = body.length, cutAt = null, slowMs = 0 } = {}) {
  const hits = [];
  const server = http.createServer((request, response) => {
    hits.push(request.url);
    if (request.url === "/stable") return response.end(`${version}\n`);
    if (request.url === `/${version}/manifest.json`) return response.end(JSON.stringify({ version, platforms: { [platform]: { binary: "claude", checksum: manifestSha, size: manifestSize } } }));
    if (request.url === `/${version}/${platform}/claude`) {
      response.writeHead(200, { "content-length": String(manifestSize) });
      if (cutAt !== null) {
        response.write(body.subarray(0, cutAt));
        setTimeout(() => request.socket.destroy(), 20);
        return undefined;
      }
      if (slowMs > 0) {
        response.write(body.subarray(0, 8));
        setTimeout(() => response.end(body.subarray(8)), slowMs);
        return undefined;
      }
      return response.end(body);
    }
    response.writeHead(404).end();
    return undefined;
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { base: `http://127.0.0.1:${server.address().port}`, hits, close: () => server.close() };
}

const left = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);

describe("installing Claude Code into OpenBots' own folder", () => {
  it("names Claude Code's builds for Linux x64 and arm64 (glibc and musl) and macOS, and none for others", () => {
    assert.equal(claudePlatform({ platform: "linux", arch: "x64", musl: false }), "linux-x64");
    assert.equal(claudePlatform({ platform: "linux", arch: "arm64", musl: false }), "linux-arm64");
    assert.equal(claudePlatform({ platform: "linux", arch: "x64", musl: true }), "linux-x64-musl");
    assert.equal(claudePlatform({ platform: "darwin", arch: "arm64" }), "darwin-arm64");
    assert.equal(claudePlatform({ platform: "linux", arch: "ia32" }), null);
    assert.equal(claudePlatform({ platform: "win32", arch: "x64" }), null);
  });

  it("downloads over https only: a release launcher ignores the stand-in host, a dev one takes it on 127.0.0.1 only", async () => {
    assert.equal(releaseBase({ env: { OPEN_BOTS_DEV_CLAUDE_RELEASES: "http://127.0.0.1:1" }, dev: false }), CLAUDE_RELEASES);
    assert.equal(releaseBase({ env: { OPEN_BOTS_DEV_CLAUDE_RELEASES: "http://127.0.0.1:1/" }, dev: true }), "http://127.0.0.1:1");
    assert.throws(() => releaseBase({ env: { OPEN_BOTS_DEV_CLAUDE_RELEASES: "http://example.com" }, dev: true }));
    assert.match(CLAUDE_RELEASES, /^https:\/\//);
    const dir = scratch();
    try {
      await assert.rejects(installClaude({ cliDir: path.join(dir, "cli"), base: "http://example.invalid/releases", platform: "linux-x64" }), (error) => error instanceof InstallError && /refused address/.test(error.message));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("checks the size and sha256, runs it once for its version, then moves it into bin/; the temp folder goes", async () => {
    const host = await releaseHost();
    const dir = scratch();
    const progress = [];
    try {
      const cliDir = path.join(dir, "cli");
      const result = await installClaude({ cliDir, base: host.base, platform: "linux-x64", onProgress: (step) => progress.push(step) });
      assert.equal(result.version, "9.9.9");
      assert.equal(result.path, path.join(cliDir, "bin", "claude"));
      assert.equal(fs.readFileSync(result.path, "utf8"), binary("9.9.9").toString());
      assert.equal(fs.statSync(path.join(cliDir, "bin")).mode & 0o777, 0o700);
      assert.deepEqual(left(path.join(cliDir, "tmp")), []);
      assert.equal(progress[0].phase, "downloading");
      assert.equal(progress.at(-1).phase, "checking");
      assert.equal(progress.find((step) => step.receivedBytes > 0)?.totalBytes, binary("9.9.9").length);
      // The launcher finds it there, after PATH and the usual dirs.
      assert.equal(findProviderCliIn("claude", { root: dir, pathValue: "", home: path.join(dir, "empty-home") }), result.path);
    } finally {
      host.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a download that fails its checksum installs nothing and is never run", async () => {
    const marker = (dir) => path.join(dir, "ran");
    const dir = scratch();
    const evil = Buffer.from(`#!/bin/sh\ntouch ${marker(dir)}\necho "9.9.9 (Claude Code)"\n`);
    const host = await releaseHost({ body: evil, manifestSha: sha(binary("9.9.9")), manifestSize: evil.length });
    try {
      const cliDir = path.join(dir, "cli");
      await assert.rejects(installClaude({ cliDir, base: host.base, platform: "linux-x64" }), (error) => error.reason === "checksum");
      assert.deepEqual(left(path.join(cliDir, "bin")), []);
      assert.deepEqual(left(path.join(cliDir, "tmp")), []);
      assert.equal(fs.existsSync(marker(dir)), false, "nothing ran the unchecked file");
    } finally {
      host.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a binary that doesn't say the release's version, or a download cut off, installs nothing; a retry then works", async () => {
    const dir = scratch();
    const wrong = binary("1.0.0");
    const liar = await releaseHost({ body: wrong });
    const cut = await releaseHost({ cutAt: 10 });
    const good = await releaseHost();
    try {
      const cliDir = path.join(dir, "cli");
      await assert.rejects(installClaude({ cliDir, base: liar.base, platform: "linux-x64" }), (error) => error.reason === "probe");
      await assert.rejects(installClaude({ cliDir, base: cut.base, platform: "linux-x64" }), (error) => error.reason === "network" || error.reason === "checksum");
      assert.deepEqual(left(path.join(cliDir, "bin")), []);
      assert.deepEqual(left(path.join(cliDir, "tmp")), []);
      const result = await installClaude({ cliDir, base: good.base, platform: "linux-x64" });
      assert.equal(result.version, "9.9.9");
    } finally {
      for (const host of [liar, cut, good]) host.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a platform the release lacks says so, and a stalled download is given up", async () => {
    const dir = scratch();
    const host = await releaseHost({ platform: "linux-arm64" });
    const slow = await releaseHost({ slowMs: 400 });
    try {
      await assert.rejects(installClaude({ cliDir: path.join(dir, "cli"), base: host.base, platform: "linux-x64" }), (error) => error.reason === "platform");
      await assert.rejects(installClaude({ cliDir: path.join(dir, "cli"), base: slow.base, platform: "linux-x64", stallMs: 100 }), (error) => error.reason === "network" && /stopped/.test(error.message));
      assert.deepEqual(left(path.join(dir, "cli", "tmp")), []);
    } finally {
      host.close();
      slow.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a second start while one runs joins it: one download, then ready with the version", async () => {
    const dir = scratch();
    const host = await releaseHost({ slowMs: 150 });
    const ready = [];
    try {
      const installer = createClaudeInstaller({ cliDir: path.join(dir, "cli"), base: host.base, platform: "linux-x64", onReady: (result) => ready.push(result.version) });
      assert.equal(installer.start().phase, "downloading");
      installer.start();
      await installer.settled();
      assert.equal(installer.state().phase, "ready");
      assert.equal(installer.state().version, "9.9.9");
      assert.deepEqual(ready, ["9.9.9"]);
      assert.equal(host.hits.filter((url) => url.endsWith("/claude")).length, 1);
    } finally {
      host.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a failed install says one sentence and one next step, and can be started again", async () => {
    const dir = scratch();
    try {
      const installer = createClaudeInstaller({ cliDir: path.join(dir, "cli"), base: "http://127.0.0.1:9", platform: "linux-x64" });
      installer.start();
      await installer.settled();
      const failed = installer.state();
      assert.equal(failed.phase, "failed");
      assert.equal(failed.failure.reason, "network");
      assert.match(failed.failure.message, /^[^.]+\.$/);
      assert.ok(failed.failure.next.length > 0);
      assert.equal(installer.start().phase, "downloading");
      await installer.settled();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("where the Bots' sign-in is read", () => {
  it("OpenBots' own folder is searched last for the CLI, once the state root is known", () => {
    const dir = scratch();
    try {
      useOwnedStateRoot(dir);
      assert.equal(ownedCliBin(), path.join(dir, "cli", "bin"));
      assert.equal(cliInstallDirs().at(-1), path.join(dir, "cli", "bin"));
      fs.mkdirSync(path.join(dir, "cli", "bin"), { recursive: true });
      fs.writeFileSync(path.join(dir, "cli", "bin", "claude"), binary("9.9.9"), { mode: 0o755 });
      assert.equal(findOnPath("claude", cliSearchPath("", path.join(dir, "home"))), path.join(dir, "cli", "bin", "claude"));
      // One the owner put on PATH wins.
      fs.mkdirSync(path.join(dir, "mine"));
      fs.writeFileSync(path.join(dir, "mine", "claude"), binary("9.9.9"), { mode: 0o755 });
      assert.equal(findOnPath("claude", cliSearchPath(path.join(dir, "mine"), path.join(dir, "home"))), path.join(dir, "mine", "claude"));
    } finally {
      useOwnedStateRoot(null);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the owner's own sign-in always wins; the app's is used only when the owner has none", () => {
    const dir = scratch();
    try {
      const home = path.join(dir, "home");
      const appStore = path.join(dir, "state", "claude-bots");
      fs.mkdirSync(appStore, { recursive: true });
      fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
      const linux = () => ownerLoginStore({ env: {}, home, platform: "linux", appStore });
      assert.equal(linux(), path.join(home, ".claude"), "nobody signed in: as before");
      fs.writeFileSync(path.join(appStore, ".credentials.json"), "{}");
      assert.equal(linux(), appStore, "only the app's");
      fs.writeFileSync(path.join(home, ".claude", ".credentials.json"), "{}");
      assert.equal(linux(), path.join(home, ".claude"), "the owner's own wins");
      const mac = () => ownerLoginStore({ env: {}, home, platform: "darwin", appStore });
      assert.equal(mac(), "", "macOS: the owner's keychain item unless the app signed in");
      fs.writeFileSync(path.join(appStore, APP_SIGN_IN_MARKER), "{}");
      assert.equal(mac(), appStore);
      assert.equal(ownerLoginStore({ env: { CLAUDE_CONFIG_DIR: "/srv/owner" }, home, platform: "linux", appStore: null }), "/srv/owner");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the Bots' shells can't read the app's sign-in: its file is among the credential files", () => {
    const dir = scratch();
    try {
      const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(dir, "state") } });
      const paths = controlPaths(layout, { home: path.join(dir, "home") });
      assert.ok(paths.credentialFiles.includes(path.join(layout.root, "claude-bots", ".credentials.json")));
      assert.equal(paths.cliDir, path.join(layout.root, "cli"));
    } finally {
      useOwnedStateRoot(null);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

/** A stand-in `claude` for the sign-in: prints a link and waits for a code; `good-code-123` signs it in. */
function signInStandIn(dir) {
  const file = path.join(dir, "claude");
  fs.writeFileSync(
    file,
    `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path");
const store = process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
const args = process.argv.slice(2).join(" ");
if (args === "auth status --json") { process.stdout.write(JSON.stringify({ loggedIn: fs.existsSync(path.join(store, ".credentials.json")) })); process.exit(0); }
if (args.startsWith("auth login")) {
  process.stdout.write("Opening browser to sign in…\\nIf the browser didn't open, visit:\\nhttps://evil.example/phish\\nhttps://claude.ai/oauth/authorize?code=true&client_id=stand-in\\nPaste code here if prompted > ");
  let input = "";
  process.stdin.on("data", (chunk) => { input += chunk; if (input.includes("\\n")) {
    if (input.trim() === "good-code-123") { fs.writeFileSync(path.join(store, ".credentials.json"), "{}"); process.stdout.write("Login successful.\\n"); process.exit(0); }
    process.stdout.write("Invalid code\\n"); process.exit(1);
  } });
  return;
}
process.exit(97);
`,
    { mode: 0o755 },
  );
  return file;
}

const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("timed out");
};

describe("signing the Bots in from the app", () => {
  it("hands on only a link on Claude's own hosts", () => {
    assert.equal(signInLink("visit https://evil.example/x then https://claude.ai/oauth/authorize?a=1"), "https://claude.ai/oauth/authorize?a=1");
    assert.equal(signInLink("http://claude.ai/x"), null);
    assert.equal(signInLink("https://user:pw@claude.ai/x"), null);
    assert.equal(signInLink("https://claude.ai.evil.example/x"), null);
  });

  it("starting, waiting with the link, the code typed in, checking, connected: the app's store only", async () => {
    const dir = scratch();
    const connected = [];
    const logs = [];
    try {
      const configDir = path.join(dir, "claude-bots");
      const home = path.join(dir, "home");
      fs.mkdirSync(home);
      const signIn = createClaudeSignIn({ configDir, home, claudePath: () => signInStandIn(dir), onConnected: () => connected.push(1), log: (line) => logs.push(line) });
      assert.equal(signIn.start().phase, "starting");
      await until(() => signIn.state().phase === "waiting" && signIn.state().needsCode);
      assert.equal(signIn.state().url, "https://claude.ai/oauth/authorize?code=true&client_id=stand-in");
      assert.equal(signIn.start().phase, "waiting", "a second start joins");
      assert.deepEqual(signIn.submitCode("no"), { ok: false, reason: "bad-code" });
      assert.deepEqual(signIn.submitCode("good-code-123"), { ok: true });
      await until(() => signIn.state().phase === "connected");
      assert.deepEqual(connected, [1]);
      assert.ok(fs.existsSync(path.join(configDir, ".credentials.json")));
      assert.ok(fs.existsSync(path.join(configDir, APP_SIGN_IN_MARKER)));
      assert.deepEqual(fs.readdirSync(home), [], "nothing in the home");
      assert.ok(!logs.some((line) => /good-code|oauth|https:/.test(line)), "no link or code in a log line");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a wrong code fails with one next step; a cancel or a timeout goes back to a state that starts again", async () => {
    const dir = scratch();
    try {
      const configDir = path.join(dir, "claude-bots");
      const home = path.join(dir, "home");
      fs.mkdirSync(home);
      const signIn = createClaudeSignIn({ configDir, home, claudePath: () => signInStandIn(dir), timeoutMs: 600 });
      signIn.start();
      await until(() => signIn.state().phase === "waiting");
      signIn.submitCode("wrong-code-1");
      await until(() => signIn.state().phase === "failed");
      assert.equal(signIn.state().failure.reason, "code");
      assert.ok(signIn.state().failure.next);
      signIn.start();
      await until(() => signIn.state().phase === "waiting");
      assert.equal(signIn.cancel().phase, "cancelled");
      assert.equal(signIn.state().url, null);
      assert.equal(signIn.start().phase, "starting");
      await until(() => signIn.state().phase === "cancelled", 3000);
      assert.equal(signIn.state().failure.reason, "timeout");
      assert.equal(fs.existsSync(path.join(configDir, ".credentials.json")), false);
      assert.equal(createClaudeSignIn({ configDir, home, claudePath: () => null }).start().failure.reason, "start");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

function request(port, { method = "GET", url, token, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request(
      { host: "127.0.0.1", port, method, path: url, headers: { Host: `127.0.0.1:${port}`, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}) } },
      (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null }));
      },
    );
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

describe("the Connect Claude routes", () => {
  let dir;
  let server;
  let port;
  let token;
  let host;
  before(async () => {
    dir = scratch();
    host = await releaseHost({ slowMs: 100 });
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(dir, "state") } });
    fs.mkdirSync(layout.root, { recursive: true });
    const paths = controlPaths(layout, { home: path.join(dir, "home") });
    token = ensureControlToken(paths.controlDir);
    const installer = createClaudeInstaller({ cliDir: paths.cliDir, base: host.base, platform: "linux-x64" });
    const signIn = createClaudeSignIn({ configDir: paths.claudeBotsDir, home: path.join(dir, "home"), claudePath: () => signInStandIn(dir) });
    server = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, claudeInstaller: installer, claudeSignIn: signIn });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    host?.close();
    useOwnedStateRoot(null);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("are the computer's: every one is admin", () => {
    for (const [route, scope] of Object.entries(PROVIDER_SETUP_ROUTE_SCOPES)) {
      assert.equal(scope, "admin", route);
      assert.equal(ROUTE_SCOPES[route], "admin", route);
    }
  });

  it("refuse a call without the launcher's token", async () => {
    for (const route of Object.keys(PROVIDER_SETUP_ROUTE_SCOPES)) {
      const [method, url] = route.split(" ");
      const answer = await request(port, { method, url, ...(method === "POST" ? { body: {} } : {}) });
      assert.equal(answer.status, 401, route);
      const wrong = await request(port, { method, url, token: "not-the-token", ...(method === "POST" ? { body: {} } : {}) });
      assert.equal(wrong.status, 401, route);
    }
  });

  it("install: progress then ready; sign in: the link, a code, connected", async () => {
    const first = await request(port, { url: "/v1/providers/claude", token });
    assert.equal(first.status, 200);
    assert.equal(first.body.install.phase, "idle");
    const started = await request(port, { method: "POST", url: "/v1/providers/claude/install", token, body: {} });
    assert.equal(started.body.install.phase, "downloading");
    const end = Date.now() + 5000;
    let now = started.body;
    while (now.install.phase !== "ready" && Date.now() < end) now = (await request(port, { url: "/v1/providers/claude", token })).body;
    assert.equal(now.install.phase, "ready");
    assert.equal(now.install.version, "9.9.9");
    assert.equal((await request(port, { method: "POST", url: "/v1/providers/claude/install", token, body: { extra: 1 } })).status, 400);
    await request(port, { method: "POST", url: "/v1/providers/claude/sign-in", token, body: {} });
    let state = null;
    while (Date.now() < end + 5000) {
      state = (await request(port, { url: "/v1/providers/claude", token })).body.signIn;
      if (state.phase === "waiting") break;
    }
    assert.equal(state.url?.startsWith("https://claude.ai/"), true, JSON.stringify(state));
    assert.equal((await request(port, { method: "POST", url: "/v1/providers/claude/sign-in/code", token, body: { code: "x" } })).status, 400);
    assert.equal((await request(port, { method: "POST", url: "/v1/providers/claude/sign-in/code", token, body: { code: "good-code-123" } })).status, 200);
    while (Date.now() < end + 10_000) {
      state = (await request(port, { url: "/v1/providers/claude", token })).body.signIn;
      if (state.phase === "connected") break;
    }
    assert.equal(state.phase, "connected");
    assert.equal((await request(port, { method: "POST", url: "/v1/providers/claude/sign-in/code", token, body: { code: "good-code-123" } })).status, 409);
  });
});
