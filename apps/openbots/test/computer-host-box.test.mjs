// The browser host for real: a Bot's headless shell in its bwrap box behind its proxy, driven
// over the Bot's socket the way the `computer` MCP server drives it. Fixture sites are served on
// private ports 4531/4532 and reached through the proxy's test allow (a dev launcher with
// OPEN_BOTS_COMPUTER_TEST_ALLOW only). Skipped, saying why, where the sandbox tools or the
// headless shell are missing.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { boxProcesses, findHeadlessShell, findSandboxTools, loadPlaywright } from "../src/computer/box.mjs";
import { createComputerHost } from "../src/computer/host.mjs";
import { computerPaths, computerRoot } from "../src/computer/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const devDir = process.env.OPEN_BOTS_DEV_DIR || path.join(os.homedir(), "opne-bots-dev");
// Socket paths must stay short (108 bytes): a short scratch root.
const root = scratchDir("obcu-");
const paths = { root, dev: true, t3Home: path.join(devDir, "t3home"), toolsDir: path.join(root, "no-tools"), runtimeDir: path.join(root, "runtime"), projectsDir: path.join(root, "projects") };

let skip = false;
try {
  if (process.platform !== "linux") throw new Error("the box is Linux only");
  findSandboxTools(paths);
  findHeadlessShell(paths);
  loadPlaywright(paths);
} catch (error) {
  skip = `the browser box can't run here: ${error.message}`;
}

const FIXTURE = (host) => `<!doctype html><title>Fixture ${host}</title><h1>Fixture ${host}</h1>
<button id=b onclick="document.getElementById('out').textContent='clicked '+(++window.n)">Press me</button>
<a href="http://two.test/next">Go to two</a>
<form method=post action="http://two.test/post"><input aria-label="Query" name=q><button>Send it</button></form>
<input aria-label="Password" type=password id=pw>
<p id=out>idle</p><script>window.n=0</script>`;

function fixtureServer(host) {
  return http.createServer((req, res) => {
    if (req.url === "/cookie") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<!doctype html><title>Cookie</title><p>cookie: ${String(req.headers.cookie ?? "none").replace(/[<>&]/g, "")}</p>`);
      return;
    }
    res.writeHead(200, { "content-type": "text/html", "set-cookie": `k${host.replace(/\W/g, "")}=v1; Max-Age=3600; Path=/` });
    res.end(FIXTURE(host));
  });
}

/** A socket client like mcp.mjs: hello, then id'd requests. */
async function connect(sock, botId) {
  const socket = net.connect(sock);
  await new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("error", reject);
  });
  socket.setEncoding("utf8");
  let buffer = "";
  const waiting = new Map();
  socket.on("data", (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const message = JSON.parse(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    }
  });
  let id = 0;
  const send = (message) =>
    new Promise((resolve) => {
      const mine = ++id;
      waiting.set(mine, resolve);
      socket.write(`${JSON.stringify({ id: mine, ...message })}\n`);
    });
  const hello = await send({ hello: { botId, pid: process.pid } });
  assert.equal(hello.ok, true);
  return {
    call: (tool, args = {}, ctx = { threadId: "thread-1", sessionId: "session-1", callId: null }) => send({ tool, args, ctx }),
    close: () => socket.destroy(),
  };
}

describe("the browser box", { skip, timeout: 60_000 }, () => {
  let one;
  let two;
  let host;
  const enabled = new Set(["bot-1", "bot-2"]);
  before(async () => {
    one = fixtureServer("one.test");
    two = fixtureServer("two.test");
    await new Promise((resolve) => one.listen(4531, "127.0.0.1", resolve));
    await new Promise((resolve) => two.listen(4532, "127.0.0.1", resolve));
    host = createComputerHost({
      paths,
      isEnabled: (botId) => enabled.has(botId),
      botIds: () => [...enabled],
      env: { OPEN_BOTS_COMPUTER_TEST_ALLOW: "1" },
      // The test process is the client here, not the computer's MCP server (computer-host.test.mjs checks that check).
      verifyPeers: false,
      testAllow: [
        { host: "one.test", port: 80, to: "127.0.0.1:4531" },
        { host: "two.test", port: 80, to: "127.0.0.1:4532" },
      ],
    });
    await host.start();
  });
  after(async () => {
    const pid = host?.boxPid("bot-2");
    await host?.close();
    if (pid) assert.throws(() => process.kill(pid, 0), "the box is gone after close");
    one?.close();
    two?.close();
  });

  it("opens a page after the owner allows it, reads it, clicks, and gates a second site", async () => {
    const cp = computerPaths(paths, "bot-1");
    assert.equal(fs.statSync(cp.sock).mode & 0o777, 0o600);
    assert.equal(fs.statSync(cp.dir).mode & 0o777, 0o700);
    const bot = await connect(cp.sock, "bot-1");
    try {
      // Nothing is granted yet: opening a site asks, and the browser isn't even started.
      const asked = await bot.call("preview_navigate", { url: "http://one.test/" });
      assert.equal(asked.ok, true);
      const approval = asked.result.needs_approval;
      assert.match(approval.token, /^cu_[A-Za-z0-9_-]{22}$/);
      assert.equal(approval.summary, "Open one.test? http://one.test/");
      assert.equal(host.status("bot-1").running, false);
      assert.equal(host.status("bot-1").pending.at(-1).summary, approval.summary);
      assert.equal(JSON.stringify(host.status("bot-1").pending).includes(approval.token), false, "pending never carries the token");

      const forged = await bot.call("preview_confirm", { token: approval.token, summary: "Open one.test? http://evil.test/" });
      assert.equal(forged.ok, false);
      assert.equal(forged.error.code, "summary_mismatch");
      const otherSession = await bot.call("preview_confirm", { token: approval.token, summary: approval.summary }, { threadId: "thread-2", sessionId: "session-2", callId: null });
      assert.equal(otherSession.error?.code, "bad_token");

      const opened = await bot.call("preview_confirm", { token: approval.token, summary: approval.summary });
      assert.equal(opened.ok, true, JSON.stringify(opened));
      assert.match(opened.result.text, /Opened http:\/\/one\.test\//);
      const reused = await bot.call("preview_confirm", { token: approval.token, summary: approval.summary });
      assert.equal(reused.error?.code, "bad_token");

      // The renderers run under seccomp; nothing in the box listens on this computer's TCP.
      const pid = host.boxPid("bot-1");
      assert.ok(pid);
      const procs = boxProcesses(pid);
      const renderers = procs.filter((proc) => proc.type === "renderer");
      assert.ok(renderers.length > 0 && renderers.every((proc) => proc.seccomp === 2), JSON.stringify(procs));
      assert.ok(procs.every((proc) => !proc.noSandbox));
      const listening = execFileSync("ss", ["-H", "-ltnp"], { encoding: "utf8" });
      for (const proc of procs) assert.equal(listening.includes(`pid=${proc.pid},`), false, `pid ${proc.pid} (${proc.type}) listens on TCP`);
      // The profile is the computer's, never inside a Bot folder.
      const cmdlines = procs.map((proc) => fs.readFileSync(`/proc/${proc.pid}/cmdline`, "utf8")).join("\n");
      assert.ok(cmdlines.includes(`--user-data-dir=${cp.profile}`));
      assert.ok(cp.profile.startsWith(`${computerRoot(paths)}${path.sep}`));
      assert.equal(cp.profile.startsWith(paths.projectsDir), false);

      const snap = await bot.call("preview_snapshot", { includeImage: true }, { threadId: "thread-1", sessionId: "session-1", callId: "toolu_snap1" });
      assert.equal(snap.ok, true, JSON.stringify(snap));
      assert.match(snap.result.text, /^url: http:\/\/one\.test\//);
      const ref = /button "Press me" \[ref=(e\d+)\]/.exec(snap.result.text)?.[1];
      assert.ok(ref, snap.result.text);
      assert.equal(snap.result.shot, "toolu_snap1.jpg");
      assert.equal(snap.result.image.mimeType, "image/jpeg");
      const shot = host.shot("bot-1", "toolu_snap1.jpg");
      assert.equal(shot[0], 0xff);
      assert.equal(shot[1], 0xd8);

      const clicked = await bot.call("preview_click", { locator: `aria-ref=${ref}` });
      assert.equal(clicked.ok, true, JSON.stringify(clicked));
      const after1 = await bot.call("preview_snapshot", {});
      assert.match(after1.result.text, /clicked 1/);

      // A password field is the owner's.
      const pwRef = /textbox "Password" \[ref=(e\d+)\]/.exec(after1.result.text)?.[1];
      assert.ok(pwRef, after1.result.text);
      const typed = await bot.call("preview_type", { locator: `aria-ref=${pwRef}`, text: "hunter2" });
      assert.equal(typed.error?.code, "refused");
      assert.match(typed.error.message, /Ask the owner to take over/);

      // A link to another site: the browser's own request is gated, then replayed after Allow.
      const linkRef = /link "Go to two" \[ref=(e\d+)\]/.exec(after1.result.text)?.[1];
      const gated = await bot.call("preview_click", { locator: `aria-ref=${linkRef}` });
      assert.equal(gated.ok, true, JSON.stringify(gated));
      assert.equal(gated.result.needs_approval?.summary, "Open two.test? http://two.test/next", JSON.stringify(gated));
      assert.equal(host.status("bot-1").site, "one.test", "the gated page never opened");
      const replayed = await bot.call("preview_confirm", { token: gated.result.needs_approval.token, summary: gated.result.needs_approval.summary });
      assert.equal(replayed.ok, true, JSON.stringify(replayed));
      assert.equal(host.status("bot-1").url, "http://two.test/next");
      assert.deepEqual(host.gates.grantsOf("bot-1").map((grant) => grant.site).sort(), ["one.test", "two.test"]);

      // A form on one site that sends to another asks every time, though both sites are granted.
      const home = await bot.call("preview_navigate", { url: "http://one.test/" });
      assert.equal(home.ok, true, JSON.stringify(home));
      assert.equal(home.result.needs_approval, undefined, "one.test is granted for this session");
      const form = await bot.call("preview_snapshot", {});
      const queryRef = /textbox "Query" \[ref=(e\d+)\]/.exec(form.result.text)?.[1];
      const sendRef = /button "Send it" \[ref=(e\d+)\]/.exec(form.result.text)?.[1];
      assert.equal((await bot.call("preview_type", { locator: `aria-ref=${queryRef}`, text: "hello" })).ok, true);
      const send = await bot.call("preview_click", { locator: `aria-ref=${sendRef}` });
      assert.equal(send.result?.needs_approval?.summary, "Send a form (POST) from one.test to two.test? http://two.test/post (fields: q)", JSON.stringify(send));
      assert.equal(send.result.needs_approval.method, "POST");
      assert.equal(host.status("bot-1").url, "http://one.test/");
      const sent = await bot.call("preview_confirm", { token: send.result.needs_approval.token, summary: send.result.needs_approval.summary });
      assert.equal(sent.ok, true, JSON.stringify(sent));
      assert.equal(host.status("bot-1").url, "http://two.test/post");
      assert.equal(host.gates.grantsOf("bot-1").some((grant) => grant.scope === "once"), false, "a once grant is spent by its replay");

      // Steps: every act and decision.
      const steps = host.steps("bot-1", { limit: 50 });
      assert.ok(steps.some((step) => step.decision === "granted" && step.by === "owner"));
      assert.ok(steps.some((step) => step.decision === "refused"));
      assert.ok(steps.some((step) => step.shot === "toolu_snap1.jpg" && step.callId === "toolu_snap1"));

      // The owner takes over: the Bot waits and sees nothing; a frame reaches the viewer.
      assert.deepEqual(await host.input("bot-1", { type: "takeControl" }), { controller: "you" });
      const blocked = await bot.call("preview_snapshot", {});
      assert.equal(blocked.error?.code, "owner_has_control");
      const frame = await host.frames("bot-1").wait(0, 5000);
      assert.ok(frame && frame.jpeg[0] === 0xff && frame.width > 0 && frame.width <= 1280, "a screencast frame");
      await host.input("bot-1", { type: "mouse", action: "move", x: 10, y: 10, button: "none", buttons: 0, clickCount: 0, modifiers: 0 });
      await host.input("bot-1", { type: "releaseControl" });
      await assert.rejects(host.input("bot-1", { type: "text", text: "x" }), (error) => error.status === 409);
      const back = await bot.call("preview_status", {});
      assert.equal(back.ok, true);
      assert.match(back.result.text, /controller: agent/);
    } finally {
      bot.close();
    }
  });

  it("keeps each Bot's cookies to itself", async () => {
    // bot-1 got a cookie from one.test above.
    assert.ok(host.status("bot-1").signedIn.includes("one.test"), JSON.stringify(host.status("bot-1")));
    const bot = await connect(computerPaths(paths, "bot-2").sock, "bot-2");
    try {
      const asked = await bot.call("preview_navigate", { url: "http://one.test/cookie" });
      const opened = await bot.call("preview_confirm", { token: asked.result.needs_approval.token, summary: asked.result.needs_approval.summary });
      assert.equal(opened.ok, true, JSON.stringify(opened));
      const snap = await bot.call("preview_snapshot", {});
      assert.match(snap.result.text, /cookie: none/);
      // bot-1's grants are not bot-2's.
      assert.equal(host.gates.grantsOf("bot-2").some((grant) => grant.site === "two.test"), false);
    } finally {
      bot.close();
    }
  });

  it("refuses this computer, its network and other schemes, with no card", async () => {
    const bot = await connect(computerPaths(paths, "bot-2").sock, "bot-2");
    try {
      for (const url of ["http://127.0.0.1:4531/", "http://169.254.169.254/latest/meta-data/", "http://10.0.0.1/", "http://localhost:4531/", "file:///etc/passwd", "javascript:alert(1)"]) {
        const answer = await bot.call("preview_navigate", { url });
        assert.equal(answer.ok, false, url);
        assert.equal(answer.error.code, "refused", url);
      }
    } finally {
      bot.close();
    }
  });

  it("refuses a hello from another Bot and a Bot whose computer is off", async () => {
    await assert.rejects(connect(computerPaths(paths, "bot-1").sock, "bot-2"));
    enabled.delete("bot-2");
    const bot = await connect(computerPaths(paths, "bot-2").sock, "bot-2");
    try {
      const answer = await bot.call("preview_status", {});
      assert.equal(answer.error?.code, "refused");
    } finally {
      bot.close();
      enabled.add("bot-2");
    }
  });

  it("signs out: closes the browser and wipes the profile, keeping the steps", async () => {
    const before = host.steps("bot-1").length;
    assert.deepEqual(await host.signOut("bot-1"), { signedIn: [] });
    const status = host.status("bot-1");
    assert.equal(status.running, false);
    assert.deepEqual(status.signedIn, []);
    assert.deepEqual(host.gates.grantsOf("bot-1"), []);
    assert.deepEqual(fs.readdirSync(computerPaths(paths, "bot-1").profile), []);
    assert.ok(host.steps("bot-1").length > before);
    assert.ok(host.shot("bot-1", "toolu_snap1.jpg"));
  });
});
