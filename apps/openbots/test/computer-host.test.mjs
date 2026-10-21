// The browser host's own rules, without a browser (computer-host-box.test.mjs runs the real one):
// never --no-sandbox, the seccomp trial, the run lock, lazy start with a watchdog retry, idle stop,
// Take over, the files' modes and names.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { describe, it } from "node:test";

import { appendAudit, readAudit } from "../src/computer/audit.mjs";
import { assertSandboxed, BOX_INNER, boxArgs, CANT_ISOLATE, chromeArgs, findBoxPid, SANDBOX_WEAKENING_ARGS, seccompTrial, wrapperScript, writeBox, writeManagedPrefs } from "../src/computer/box.mjs";
import { createComputerHost } from "../src/computer/host.mjs";
import { computerPaths, computerRoot, ensureComputerDirs } from "../src/computer/paths.mjs";
import { shotName } from "../src/computer/snapshot.mjs";
import { scratchDir } from "./scratch.mjs";

const mode = (file) => fs.statSync(file).mode & 0o777;

describe("never --no-sandbox", () => {
  it("assertSandboxed refuses every sandbox-weakening argument and chromiumSandbox false", () => {
    for (const arg of SANDBOX_WEAKENING_ARGS) assert.throws(() => assertSandboxed([...chromeArgs(), arg]), /without its protections/, arg);
    assert.throws(() => assertSandboxed(["--no-sandbox=1"]), /without its protections/);
    assert.throws(() => assertSandboxed(chromeArgs(), { chromiumSandbox: false }), /chromiumSandbox/);
    assert.doesNotThrow(() => assertSandboxed(chromeArgs(), { chromiumSandbox: true }), "control: our own arguments");
    assert.equal(chromeArgs().some((arg) => SANDBOX_WEAKENING_ARGS.includes(arg.split("=")[0])), false);
  });

  it("the wrapper exits 97 before bwrap when given --no-sandbox", () => {
    const root = scratchDir("obbx-");
    const cp = ensureComputerDirs({ root }, "bot-1");
    // A stand-in bwrap that records it ran: the refusal must come first.
    const ran = path.join(root, "ran");
    const bwrap = path.join(root, "bwrap");
    fs.writeFileSync(bwrap, `#!/bin/sh\ntouch ${ran}\n`, { mode: 0o755 });
    writeBox({ cp, tools: { bwrap, socat: "/bin/true" }, chromeDir: root });
    assert.equal(mode(cp.wrapper), 0o700);
    for (const arg of ["--no-sandbox", "--disable-seccomp-filter-sandbox", "--single-process"]) {
      const result = spawnSync(cp.wrapper, ["--headless", arg], { encoding: "utf8" });
      assert.equal(result.status, 97, arg);
      assert.match(result.stderr, /without its protections/);
      assert.equal(fs.existsSync(ran), false);
    }
    assert.equal(spawnSync(cp.wrapper, ["--headless", "--remote-debugging-pipe"]).status, 0, "control: ordinary arguments reach bwrap");
    assert.equal(fs.existsSync(ran), true);
  });

  it("the box: every namespace, a clear environment, only the Bot's dirs writable", () => {
    const root = scratchDir("obbx-");
    const cp = computerPaths({ root }, "bot-1");
    const args = boxArgs({ cp, tools: { bwrap: "/b", socat: "/s" }, chromeDir: "/c" });
    for (const flag of ["--unshare-user", "--unshare-pid", "--unshare-ipc", "--unshare-uts", "--unshare-cgroup-try", "--unshare-net", "--die-with-parent", "--new-session", "--clearenv"]) assert.ok(args.includes(flag), flag);
    const writable = [];
    for (let index = 0; index < args.length; index += 1) if (args[index] === "--bind") writable.push(args[index + 1]);
    assert.deepEqual(writable.sort(), [cp.home, cp.profile, cp.proxySock, cp.tmp].sort());
    const env = new Map();
    for (let index = 0; index < args.length; index += 1) if (args[index] === "--setenv") env.set(args[index + 1], args[index + 2]);
    assert.equal(env.get("DBUS_SESSION_BUS_ADDRESS"), "disabled:");
    assert.equal(env.has("DISPLAY"), false);
    assert.ok(args.join(" ").includes(`--ro-bind ${cp.passwd} /etc/passwd`));
    assert.match(BOX_INNER, /UNIX-CONNECT:\/run\/proxy\.sock/);
    assert.match(wrapperScript({ cp, tools: { bwrap: "/b", socat: "/s" }, chromeDir: "/c" }), /^#!\/bin\/sh\n/);
  });

  it("chrome's flags: the proxy for loopback too, QUIC off, one tab", () => {
    const args = chromeArgs();
    for (const flag of ["--proxy-server=http://127.0.0.1:3128", "--proxy-bypass-list=<-loopback>", "--disable-quic", "--block-new-web-contents", "--password-store=basic", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"]) assert.ok(args.includes(flag), flag);
  });

  it("the profile's own settings turn the password manager and autofill off", () => {
    const profile = scratchDir("obpf-");
    fs.mkdirSync(path.join(profile, "Default"));
    fs.writeFileSync(path.join(profile, "Default", "Preferences"), JSON.stringify({ keep: 1, profile: { name: "x" } }));
    writeManagedPrefs(profile);
    const prefs = JSON.parse(fs.readFileSync(path.join(profile, "Default", "Preferences"), "utf8"));
    assert.equal(prefs.keep, 1);
    assert.equal(prefs.profile.name, "x");
    assert.equal(prefs.credentials_enable_service, false);
    assert.equal(prefs.profile.password_manager_enabled, false);
    assert.equal(prefs.autofill.credit_card_enabled, false);
  });
});

/** A fake /proc: `{ pid: { children: [..], cmdline: [..], seccomp } }`. */
function fakeProc(tree) {
  const root = scratchDir("obproc-");
  for (const [pid, info] of Object.entries(tree)) {
    fs.mkdirSync(path.join(root, pid, "task", pid), { recursive: true });
    fs.writeFileSync(path.join(root, pid, "task", pid, "children"), (info.children ?? []).join(" "));
    fs.writeFileSync(path.join(root, pid, "cmdline"), `${info.cmdline.join("\0")}\0`);
    fs.writeFileSync(path.join(root, pid, "status"), `Name:\tx\nSeccomp:\t${info.seccomp ?? 0}\n`);
  }
  return root;
}
const boxTree = ({ renderer = 2, extra = [] } = {}) => ({
  10: { children: [11], cmdline: ["/b/bwrap", "--unshare-net", "--bind", "/p", "/p"] },
  11: { children: [12], cmdline: ["/b/bwrap"] },
  12: { children: [13, 14], cmdline: [`/opt/chrome/chrome-headless-shell --headless --user-data-dir=/p --remote-debugging-pipe ${extra.join(" ")}`] },
  13: { cmdline: ["/opt/chrome/chrome-headless-shell --type=zygote"], seccomp: 0 },
  14: { cmdline: ["/opt/chrome/chrome-headless-shell --type=renderer --lang=en"], seccomp: renderer },
});

describe("the seccomp trial", () => {
  it("passes when every renderer runs a seccomp filter", async () => {
    const procs = await seccompTrial(10, { procRoot: fakeProc(boxTree()), waitMs: 0 });
    assert.deepEqual(procs.map((proc) => proc.type), ["bwrap", "bwrap", "browser", "zygote", "renderer"]);
  });
  it("fails closed without seccomp, without a renderer, or with --no-sandbox anywhere", async () => {
    await assert.rejects(seccompTrial(10, { procRoot: fakeProc(boxTree({ renderer: 0 })), waitMs: 0 }), new RegExp(`^Error: ${CANT_ISOLATE}`));
    const noRenderer = boxTree();
    delete noRenderer[14];
    noRenderer[12].children = [13];
    await assert.rejects(seccompTrial(10, { procRoot: fakeProc(noRenderer), waitMs: 0 }), new RegExp(CANT_ISOLATE));
    await assert.rejects(seccompTrial(10, { procRoot: fakeProc(boxTree({ extra: ["--no-sandbox"] })), waitMs: 0 }), /without its protections/);
  });
  it("finds the box by the profile its bwrap binds", () => {
    const procRoot = fakeProc({ 1: { children: [10, 20], cmdline: ["node"] }, 20: { cmdline: ["/b/bwrap", "--unshare-net", "--bind", "/other", "/other"] }, ...boxTree() });
    assert.equal(findBoxPid("/p", { parent: 1, procRoot }), 10);
    assert.equal(findBoxPid("/nope", { parent: 1, procRoot }), null);
  });
});

describe("files", () => {
  it("live under <state>/computer/<bot>, 0700, with a strict Bot id", () => {
    const root = scratchDir("obfp-");
    const cp = ensureComputerDirs({ root }, "bot-1");
    assert.equal(cp.dir, path.join(root, "computer", "bot-1"));
    assert.equal(computerRoot({ root }), path.join(root, "computer"));
    for (const dir of [computerRoot({ root }), cp.dir, cp.profile, cp.home, cp.tmp, cp.shots]) assert.equal(mode(dir), 0o700, dir);
    assert.deepEqual(Object.keys(cp).filter((key) => ["dir", "profile", "home", "tmp", "shots", "sock", "runJson", "audit", "proxySock"].includes(key)).length, 9);
    for (const bad of ["../x", "Bot", "-x", "", "a".repeat(64), "a/b"]) assert.throws(() => computerPaths({ root }, bad), /not a Bot id/, bad);
    assert.ok(computerPaths({ root }, "a".repeat(63)));
  });
  it("the audit is 0600 JSON lines, newest last", () => {
    const file = path.join(scratchDir("obau-"), "audit.jsonl");
    appendAudit(file, { tool: "preview_navigate", site: "a.example", decision: "free", text: "Opened" });
    appendAudit(file, { tool: "preview_confirm", site: "b.example", decision: "granted", by: "owner", callId: "toolu_1", shot: "toolu_1.jpg", text: "Allowed" });
    assert.equal(mode(file), 0o600);
    const rows = readAudit(file);
    assert.deepEqual(rows.map((row) => row.decision), ["free", "granted"]);
    assert.deepEqual(Object.keys(rows[1]), ["ts", "tool", "site", "decision", "by", "callId", "shot", "text"]);
    assert.throws(() => appendAudit(file, { tool: "x", decision: "maybe" }), /audit decision/);
    assert.deepEqual(readAudit(file, { limit: 1 }).map((row) => row.site), ["b.example"]);
  });
  it("names a shot by its tool call, else by time", () => {
    assert.equal(shotName("toolu_01ABC-x"), "toolu_01ABC-x.jpg");
    assert.match(shotName("../evil"), /^\d+-[A-Za-z0-9]{6}\.jpg$/);
    assert.match(shotName(null), /^\d+-[A-Za-z0-9]{6}\.jpg$/);
  });
});

// ---------------------------------------------------------------- the host with a stand-in browser

function fakeOpened() {
  const listeners = new Map();
  const on = (event, fn) => listeners.set(event, [...(listeners.get(event) ?? []), fn]);
  const page = {
    on,
    url: () => "https://shop.example/",
    title: async () => "Shop",
    ariaSnapshot: async () => '- button "Buy" [ref=e1]',
    waitForLoadState: async () => {},
    screenshot: async () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
  };
  const context = {
    on,
    newCDPSession: async () => ({ on() {}, send: async (method) => (method === "Page.getFrameTree" ? { frameTree: { frame: { id: "F" } } } : {}) }),
    browser: () => null,
    addInitScript: async () => {},
    cookies: async () => [{ domain: ".shop.example" }, { domain: "www.news.example.co.uk" }],
    close: async () => {},
    pages: () => [page],
  };
  return { context, page, pid: 2 ** 22 + 12345, emit: (event) => (listeners.get(event) ?? []).forEach((fn) => fn()) };
}

function fakeProvider({ failures = [] } = {}) {
  const calls = { open: 0, close: 0 };
  return {
    calls,
    provider: {
      kind: "local",
      async open() {
        calls.open += 1;
        const failure = failures.shift();
        if (failure) throw failure;
        return fakeOpened();
      },
      async close() {
        calls.close += 1;
      },
    },
  };
}

async function client(sock, botId) {
  const socket = net.connect(sock);
  await new Promise((resolve, reject) => socket.once("connect", resolve).once("error", reject));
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
    }
  });
  let id = 0;
  const send = (message) => new Promise((resolve) => {
    const mine = ++id;
    waiting.set(mine, resolve);
    socket.write(`${JSON.stringify({ id: mine, ...message })}\n`);
  });
  await send({ hello: { botId, pid: process.pid } });
  return { call: (tool, args = {}) => send({ tool, args, ctx: { threadId: "t", sessionId: "s", callId: "toolu_1" } }), close: () => socket.destroy() };
}

describe("the host", () => {
  const setup = (options = {}) => {
    const root = scratchDir("obho-");
    const paths = { root, dev: false };
    const fake = fakeProvider(options);
    const host = createComputerHost({ paths, isEnabled: () => true, botIds: () => ["bot-1"], provider: fake.provider, settleMs: 0, verifyPeers: false, ...options.host });
    return { root, paths, host, fake };
  };

  it("listens without starting the browser, starts it on the first tool call, and reports signed-in sites", async () => {
    const { paths, host, fake } = setup();
    try {
      await host.start();
      const cp = computerPaths(paths, "bot-1");
      assert.equal(mode(cp.sock), 0o600);
      assert.equal(fake.calls.open, 0);
      assert.equal(host.status("bot-1").running, false);
      assert.equal(host.status("bot-1").controller, "unclaimed");
      assert.equal(host.frames("bot-1").latest(), null);
      assert.equal(await host.frames("bot-1").wait(0, 1000), null, "no browser, no frames, no wait");
      const bot = await client(cp.sock, "bot-1");
      const status = await bot.call("preview_status");
      assert.equal(status.ok, true);
      assert.equal(fake.calls.open, 0, "status alone doesn't start the browser");
      const snap = await bot.call("preview_snapshot", { includeImage: true });
      assert.equal(snap.ok, true, JSON.stringify(snap));
      assert.equal(snap.result.shot, "toolu_1.jpg");
      assert.equal(fake.calls.open, 1);
      assert.equal(mode(path.join(cp.shots, "toolu_1.jpg")), 0o600);
      const now = host.status("bot-1");
      assert.equal(now.running, true);
      assert.equal(now.controller, "agent");
      assert.equal(now.site, "shop.example");
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.deepEqual(host.status("bot-1").signedIn, ["example.co.uk", "shop.example"]);
      assert.equal(JSON.parse(fs.readFileSync(cp.runJson, "utf8")).pid, process.pid);
      bot.close();
    } finally {
      await host.close();
    }
  });

  it("retries a launch once (the watchdog), but never one that can't keep the browser apart", async () => {
    const { paths, host, fake } = setup({ failures: [new Error("Timeout 5000ms exceeded")] });
    try {
      await host.listen("bot-1");
      const bot = await client(computerPaths(paths, "bot-1").sock, "bot-1");
      assert.equal((await bot.call("preview_snapshot")).ok, true);
      assert.equal(fake.calls.open, 2);
      bot.close();
    } finally {
      await host.close();
    }
    const second = setup({ failures: [new Error(`${CANT_ISOLATE} (its pages run without a seccomp filter).`)] });
    try {
      await second.host.listen("bot-1");
      const bot = await client(computerPaths(second.paths, "bot-1").sock, "bot-1");
      const answer = await bot.call("preview_snapshot");
      assert.equal(answer.ok, false);
      assert.equal(answer.error.code, "browser_failed");
      assert.match(answer.error.message, new RegExp(`^${CANT_ISOLATE}`));
      assert.equal(second.fake.calls.open, 1);
      assert.equal(fs.existsSync(computerPaths(second.paths, "bot-1").runJson), false, "the lock is released");
      bot.close();
    } finally {
      await second.host.close();
    }
  });

  it("holds one browser per profile: a live launcher's lock refuses, a stale one is taken over", async () => {
    const { paths, host } = setup();
    try {
      await host.listen("bot-1");
      const cp = computerPaths(paths, "bot-1");
      // The test runner's own process: a live node that isn't this one.
      fs.writeFileSync(cp.runJson, JSON.stringify({ pid: process.ppid }));
      const bot = await client(cp.sock, "bot-1");
      const refused = await bot.call("preview_snapshot");
      assert.equal(refused.error?.code, "browser_failed");
      assert.match(refused.error.message, /another OpenBots launcher/);
      fs.writeFileSync(cp.runJson, JSON.stringify({ pid: 2 ** 22 + 1 }));
      assert.equal((await bot.call("preview_snapshot")).ok, true, "a dead pid's lock is stale");
      bot.close();
    } finally {
      await host.close();
    }
  });

  it("stops an idle browser, and keeps it while the owner holds it", async () => {
    const { paths, host, fake } = setup({ host: { idleMs: 40, viewerIdleMs: 10 } });
    try {
      await host.listen("bot-1");
      const bot = await client(computerPaths(paths, "bot-1").sock, "bot-1");
      await bot.call("preview_snapshot");
      assert.equal(host.status("bot-1").running, true);
      await new Promise((resolve) => setTimeout(resolve, 150));
      assert.equal(host.status("bot-1").running, false);
      assert.equal(fake.calls.close, 1);
      assert.equal(fs.existsSync(computerPaths(paths, "bot-1").runJson), false);
      // Take over starts it; the owner holding it keeps it past the idle time.
      assert.deepEqual(await host.input("bot-1", { type: "takeControl" }), { controller: "you" });
      await new Promise((resolve) => setTimeout(resolve, 150));
      assert.equal(host.status("bot-1").running, true);
      bot.close();
    } finally {
      await host.close();
    }
  });

  it("answers owner_has_control while the owner holds the browser, and 409s input without it", async () => {
    const { paths, host } = setup();
    try {
      await host.listen("bot-1");
      const bot = await client(computerPaths(paths, "bot-1").sock, "bot-1");
      await assert.rejects(host.input("bot-1", { type: "text", text: "x" }), (error) => error.status === 409);
      await host.input("bot-1", { type: "takeControl" });
      assert.equal(host.status("bot-1").controller, "you");
      for (const tool of ["preview_status", "preview_snapshot", "preview_navigate", "preview_confirm"]) {
        const answer = await bot.call(tool, { url: "https://shop.example/" });
        assert.deepEqual(answer.error, { code: "owner_has_control", message: "The owner is using the computer. Wait, then try again." }, tool);
      }
      await host.input("bot-1", { type: "releaseControl" });
      assert.equal(host.status("bot-1").controller, "agent");
      assert.equal((await bot.call("preview_status")).ok, true);
      const steps = host.steps("bot-1");
      assert.ok(steps.some((step) => step.tool === "take_over" && step.by === "owner"));
      assert.ok(steps.some((step) => step.tool === "give_back"));
      bot.close();
    } finally {
      await host.close();
    }
  });

  it("refuses unknown tools and bad arguments, and serves shots by their names only", async () => {
    const { paths, host } = setup();
    try {
      await host.listen("bot-1");
      const bot = await client(computerPaths(paths, "bot-1").sock, "bot-1");
      assert.equal((await bot.call("preview_evaluate", { expression: "1" })).error.code, "bad_args");
      assert.equal((await bot.call("preview_click", { locator: "aria-ref=e1", x: 1, y: 2 })).error.code, "bad_args");
      assert.equal((await bot.call("preview_click", {})).error.code, "bad_args");
      assert.equal((await bot.call("preview_navigate", { target: { kind: "environment-port", port: 5173 } })).error.code, "refused");
      assert.equal((await bot.call("preview_confirm", { token: "cu_AAAAAAAAAAAAAAAAAAAAAA", summary: "x" })).error.code, "bad_token");
      fs.writeFileSync(path.join(computerPaths(paths, "bot-1").shots, "a.jpg"), "jpg");
      assert.deepEqual(host.shot("bot-1", "a.jpg"), Buffer.from("jpg"));
      for (const name of ["../audit.jsonl", "a.png", "nope.jpg", ".jpg"]) assert.equal(host.shot("bot-1", name), null, name);
      bot.close();
    } finally {
      await host.close();
    }
  });

  it("unlisten removes the socket; remove deletes the Bot's computer dir", async () => {
    const { paths, host } = setup();
    try {
      await host.listen("bot-1");
      const cp = computerPaths(paths, "bot-1");
      await host.unlisten("bot-1");
      assert.equal(fs.existsSync(cp.sock), false);
      await host.listen("bot-1");
      await host.remove("bot-1");
      assert.equal(fs.existsSync(cp.dir), false);
    } finally {
      await host.close();
    }
  });
});

describe("the socket's peer check", () => {
  // A stand-in for the computer's MCP server: `node …/computer/mcp.mjs <sock> <botId> [<claimed pid>]`
  // says hello, prints the answer, and holds the connection until its stdin closes.
  const CLIENT = `import * as net from "node:net";
const [sock, botId, claimed] = process.argv.slice(2);
const socket = net.connect(sock, () => socket.write(JSON.stringify({ id: 0, hello: { botId, pid: claimed ? Number(claimed) : process.pid } }) + "\\n"));
socket.setEncoding("utf8");
socket.on("data", (line) => process.stdout.write(line));
process.stdin.on("end", () => socket.destroy());
process.stdin.resume();
`;
  const setupPeers = async () => {
    const root = scratchDir("obpe-");
    const paths = { root, dev: false, projectsDir: path.join(root, "projects") };
    fs.mkdirSync(path.join(paths.projectsDir, "bot-1"), { recursive: true });
    fs.mkdirSync(path.join(paths.projectsDir, "bot-2"), { recursive: true });
    const script = path.join(root, "launcher", "computer", "mcp.mjs");
    fs.mkdirSync(path.dirname(script), { recursive: true });
    fs.writeFileSync(script, CLIENT);
    const host = createComputerHost({ paths, isEnabled: () => true, provider: fakeProvider().provider });
    await host.listen("bot-1");
    return { paths, host, script, sock: computerPaths(paths, "bot-1").sock };
  };
  const run = (script, args, cwd) => {
    const child = spawn(process.execPath, [script, ...args], { cwd, stdio: ["pipe", "pipe", "inherit"] });
    const answer = new Promise((resolve) => {
      let out = "";
      child.stdout.on("data", (chunk) => {
        out += chunk;
        if (out.includes("\n")) resolve(JSON.parse(out.slice(0, out.indexOf("\n"))));
      });
    });
    return { child, answer, stop: () => child.stdin.end() };
  };

  it("takes the MCP server started from the Bot's folder, holding the connection", async () => {
    const { paths, host, script, sock } = await setupPeers();
    try {
      const good = run(script, [sock, "bot-1"], path.join(paths.projectsDir, "bot-1"));
      assert.deepEqual(await good.answer, { id: 0, ok: true });
      good.stop();
      const elsewhere = run(script, [sock, "bot-1"], path.join(paths.projectsDir, "bot-2"));
      assert.equal((await elsewhere.answer).error?.code, "refused", "started from another Bot's folder");
      elsewhere.stop();
    } finally {
      await host.close();
    }
  });

  it("refuses a process claiming another's pid, and one that isn't the MCP server", async () => {
    const { paths, host, script, sock } = await setupPeers();
    try {
      // The real server holds its own connection; a second process claims its pid.
      const real = run(script, [sock, "bot-1"], path.join(paths.projectsDir, "bot-1"));
      assert.equal((await real.answer).ok, true);
      const liar = run(script, [sock, "bot-1", String(real.child.pid)], path.join(paths.projectsDir, "bot-1"));
      assert.equal((await liar.answer).error?.code, "refused");
      liar.stop();
      real.stop();
      // This test process: right pid, but not `…/computer/mcp.mjs` and not in the Bot folder.
      const socket = net.connect(sock);
      socket.setEncoding("utf8");
      const answer = await new Promise((resolve) => {
        socket.once("connect", () => socket.write(`${JSON.stringify({ id: 0, hello: { botId: "bot-1", pid: process.pid } })}\n`));
        socket.once("data", (line) => resolve(JSON.parse(line)));
      });
      socket.destroy();
      assert.equal(answer.error?.code, "refused");
    } finally {
      await host.close();
    }
  });
});
