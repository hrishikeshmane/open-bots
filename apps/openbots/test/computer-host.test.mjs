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
import { createDownloadStore, sanitizeDownloadName, saveDownloadTo } from "../src/computer/downloads.mjs";
import { createComputerHost } from "../src/computer/host.mjs";
import { computerPaths, computerRoot, ensureComputerDirs } from "../src/computer/paths.mjs";
import { friendlyError, shotName } from "../src/computer/snapshot.mjs";
import { scratchDir } from "./scratch.mjs";
import { until } from "./until.mjs";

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
    assert.deepEqual(writable.sort(), [cp.downloads, cp.home, cp.profile, cp.proxySock, cp.tmp].sort());
    assert.equal(args[args.indexOf(cp.downloads) + 1], "/bot/downloads", "the quarantine as the browser sees it");
    const env = new Map();
    for (let index = 0; index < args.length; index += 1) if (args[index] === "--setenv") env.set(args[index + 1], args[index + 2]);
    assert.equal(env.get("DBUS_SESSION_BUS_ADDRESS"), "disabled:");
    assert.equal(env.has("DISPLAY"), false);
    assert.ok(args.join(" ").includes(`--ro-bind ${cp.passwd} /etc/passwd`));
    assert.match(BOX_INNER, /UNIX-CONNECT:\/run\/proxy\.sock/);
    assert.match(wrapperScript({ cp, tools: { bwrap: "/b", socat: "/s" }, chromeDir: "/c" }), /^#!\/bin\/sh\n/);
  });

  it("chrome's flags: the proxy for loopback too, QUIC off, site isolation; new tabs are the host's to block", () => {
    const args = chromeArgs();
    assert.equal(args.includes("--block-new-web-contents"), false, "a click may open a second tab (the host closes the rest)");
    for (const flag of ["--proxy-server=http://127.0.0.1:3128", "--proxy-bypass-list=<-loopback>", "--disable-quic", "--site-per-process", "--password-store=basic", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"]) assert.ok(args.includes(flag), flag);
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
  it("waits for a renderer read before it installed its filter, and fails closed if it never does", async (t) => {
    // Chrome retitles a forked renderer a moment before the renderer installs its filter.
    const procRoot = fakeProc(boxTree({ renderer: 0 }));
    let reads = 0;
    const filterOnSecondLook = async () => {
      reads += 1;
      fs.writeFileSync(path.join(procRoot, "14", "status"), "Name:\tx\nSeccomp:\t2\n");
    };
    const procs = await seccompTrial(10, { procRoot, waitMs: 10_000, sleep: filterOnSecondLook });
    assert.equal(reads, 1);
    assert.equal(procs.find((proc) => proc.type === "renderer").seccomp, 2);
    // On a clock only its own sleeps move: a busy machine can't spend the wait for it.
    let waited = 0;
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    await assert.rejects(seccompTrial(10, { procRoot: fakeProc(boxTree({ renderer: 0 })), waitMs: 300, sleep: async (ms) => { waited += ms; t.mock.timers.tick(ms); } }), /its pages run without a seccomp filter/);
    assert.equal(waited, 300, "it looked again until the deadline");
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
    for (const dir of [computerRoot({ root }), cp.dir, cp.profile, cp.home, cp.tmp, cp.shots, cp.downloads]) assert.equal(mode(dir), 0o700, dir);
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
  it("tells a tab between pages from a stale ref, in words for whoever reads it", () => {
    // Chrome's answer to a Reload sent just after a cross-site address committed (seen in the box test).
    const between = new Error('page.reload: Protocol error (Page.reload): Not attached to an active page\nCall log:\n  - waiting for navigation until "commit"');
    assert.equal(friendlyError(between), "The page was still changing. Try again.");
    for (const stale of ["locator.click: Element is not attached to the DOM", 'locator.click: Selector "aria-ref=e9" does not match any element', "No element matches selector aria-ref=e3"]) {
      assert.match(friendlyError(new Error(stale)), /^That element is gone or the ref is stale\./, stale);
    }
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
  /** What the host sent the tabs' CDP sessions (Page.startScreencast, …). */
  const tabSent = [];
  const on = (event, fn) => listeners.set(event, [...(listeners.get(event) ?? []), fn]);
  const visits = [];
  let current = "https://shop.example/";
  const page = {
    on,
    visits,
    url: () => current,
    goto: async (url, options) => {
      visits.push(["goto", url, options?.waitUntil]);
      if (url.includes("unreachable")) throw new Error("page.goto: net::ERR_NAME_NOT_RESOLVED at " + url);
      if (url.includes("/attachment")) {
        // The browser turns it into a download (its event just after the navigation gives up) and stays.
        setTimeout(() => browserSession.fire("Browser.downloadWillBegin", { guid: "0a1b2c3d-0000-4000-8000-0000000000aa", url, suggestedFilename: "paper.pdf", frameId: "F" }), 20);
        throw new Error("page.goto: Download is starting");
      }
      current = url;
      return null;
    },
    goBack: async () => visits.push(["back"]),
    keyboard: { press: async (combo) => page.onPress?.(combo) },
    /** Errors the next Reloads throw, in order (Chrome's answer while the tab is between pages). */
    reloadFailures: [],
    reload: async () => {
      const failure = page.reloadFailures.shift();
      if (failure) throw failure;
      visits.push(["reload"]);
    },
    title: async () => "Shop",
    ariaSnapshot: async () => '- button "Buy" [ref=e1]',
    waitForLoadState: async () => {},
    screenshot: async () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    /** The page's fields (fakeField), in one frame: what clearSecretFields reads and empties. */
    fields: [],
    frames: () => [{ $$: async () => page.fields.map((field) => ({ evaluate: async (fn) => fn(field), dispose: async () => {} })) }],
  };
  /** The browser-level session: what the host sent, and a way to fire its events. */
  const sessionListeners = new Map();
  const browserSession = {
    sent: [],
    on: (event, fn) => sessionListeners.set(event, [...(sessionListeners.get(event) ?? []), fn]),
    send: async (method, params) => {
      browserSession.sent.push([method, params]);
      return {};
    },
    fire: (event, params) => (sessionListeners.get(event) ?? []).forEach((fn) => fn(params)),
  };
  const context = {
    on,
    newCDPSession: async () => ({ on() {}, send: async (method) => (tabSent.push(method), method === "Page.getFrameTree" ? { frameTree: { frame: { id: "F" } } } : method === "Target.getTargetInfo" ? { targetInfo: { targetId: "F", type: "page" } } : {}) }),
    browser: () => ({ newBrowserCDPSession: async () => browserSession }),
    addInitScript: async () => {},
    cookies: async () => [{ domain: ".shop.example" }, { domain: "www.news.example.co.uk" }],
    close: async () => {},
    pages: () => [page],
  };
  return { context, page, browserSession, tabSent, pid: 2 ** 22 + 12345, emit: (event) => (listeners.get(event) ?? []).forEach((fn) => fn()) };
}

/** A stand-in input: its attributes, its value, and the events its emptying fired. */
function fakeField({ type = "text", value = "", tagName = "INPUT", ...attributes }) {
  return { type, value, tagName, id: attributes.id ?? "", labels: [], events: [], getAttribute: (name) => attributes[name] ?? null, dispatchEvent(event) { this.events.push(event.type); } };
}

function fakeProvider({ failures = [] } = {}) {
  const calls = { open: 0, close: 0, opened: null };
  return {
    calls,
    provider: {
      kind: "local",
      async open() {
        calls.open += 1;
        const failure = failures.shift();
        if (failure) throw failure;
        calls.opened = fakeOpened();
        return calls.opened;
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
      assert.equal((await bot.call("preview_snapshot")).ok, true);
      // The call started it (not "running now": with a 40 ms idle time a busy machine can be past it
      // before the next line, and the stop below is the point).
      assert.equal(fake.calls.open, 1);
      // Past its idle time with nobody using it, it stops by itself: waited for (the stop awaits the
      // cookies, the browser's close and the proxy's before it gives the run lock back), not a fixed
      // sleep a busy machine outruns. Nothing else here stops it, so a host that never stops fails.
      const runJson = computerPaths(paths, "bot-1").runJson;
      const stopped = () => ({ running: host.status("bot-1").running, closes: fake.calls.close, runJson: fs.existsSync(runJson) });
      for (const deadline = Date.now() + 10_000; JSON.stringify(stopped()) !== JSON.stringify({ running: false, closes: 1, runJson: false }); ) {
        assert.ok(Date.now() < deadline, `an idle browser stops within 10 s: ${JSON.stringify(stopped())}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      // Take over starts it; the owner holding it keeps it past the idle time.
      assert.deepEqual(await host.input("bot-1", { type: "takeControl" }), { controller: "you" });
      await new Promise((resolve) => setTimeout(resolve, 150));
      assert.equal(host.status("bot-1").running, true);
      bot.close();
    } finally {
      await host.close();
    }
  });

  it("keeps the screencast while a frame long-poll waits, past the viewer idle time (review G2 R1)", async () => {
    const { paths, host, fake } = setup({ host: { idleMs: 10_000, viewerIdleMs: 30 } });
    try {
      await host.listen("bot-1");
      const bot = await client(computerPaths(paths, "bot-1").sock, "bot-1");
      await bot.call("preview_snapshot");
      const frames = host.frames("bot-1");
      // A viewer that waits on a screen that doesn't change: one poll, longer than the idle time.
      const pending = frames.wait(0, 250);
      assert.ok(fake.calls.opened.tabSent.includes("Page.startScreencast"));
      await new Promise((resolve) => setTimeout(resolve, 150));
      assert.equal(fake.calls.opened.tabSent.includes("Page.stopScreencast"), false, "a waiting poll is a viewer");
      await pending;
      // Nobody asks any more: past the idle time the screencast stops.
      await until("the screencast stops", () => fake.calls.opened.tabSent.includes("Page.stopScreencast"));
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

  it("empties what the owner typed into secret fields before the Bot gets the browser back (sec-beta P2-7)", async () => {
    const { paths, host, fake } = setup();
    try {
      await host.listen("bot-1");
      const bot = await client(computerPaths(paths, "bot-1").sock, "bot-1");
      await host.input("bot-1", { type: "takeControl" });
      const fields = {
        password: fakeField({ type: "password", value: "hunter2" }),
        code: fakeField({ value: "123456", autocomplete: "one-time-code" }),
        card: fakeField({ value: "4111 1111 1111 1111", name: "cardnumber" }),
        email: fakeField({ type: "email", value: "me@example.com", name: "email" }),
        hidden: fakeField({ type: "hidden", value: "csrf-abc", name: "otp" }),
        note: fakeField({ tagName: "TEXTAREA", type: "textarea", value: "hello" }),
      };
      fake.calls.opened.page.fields = Object.values(fields);
      await host.input("bot-1", { type: "releaseControl" });
      assert.deepEqual(Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.value])), { password: "", code: "", card: "", email: "me@example.com", hidden: "csrf-abc", note: "hello" });
      assert.deepEqual(fields.password.events, ["input", "change"], "the page's own state sees it emptied");
      assert.equal(host.status("bot-1").controller, "agent");
      bot.close();
    } finally {
      await host.close();
    }
  });

  it("lets the owner open an address while they hold it (no gate), never a local one", async () => {
    const { host } = setup();
    try {
      await host.listen("bot-1");
      const navigate = { type: "navigate", url: "news.example/today" };
      await assert.rejects(host.input("bot-1", navigate), (error) => error.status === 409 && error.code === "not_in_control", "only while you hold it");
      await host.input("bot-1", { type: "takeControl" });
      assert.equal(host.status("bot-1").running, true, "Take over starts the browser");
      assert.deepEqual(await host.input("bot-1", navigate), { controller: "you" });
      assert.equal(host.status("bot-1").url, "https://news.example/today");
      for (const url of ["http://127.0.0.1:8080/", "http://localhost/", "file:///etc/passwd", "http://169.254.169.254/"]) {
        await assert.rejects(host.input("bot-1", { type: "navigate", url }), (error) => error.status === 409 && error.code === "refused", url);
      }
      await assert.rejects(host.input("bot-1", { type: "navigate", url: "https://unreachable.example/" }), (error) => error.status === 502 && /could not be reached/.test(error.message));
      await host.input("bot-1", { type: "back" });
      await host.input("bot-1", { type: "reload" });
      assert.equal(host.gates.grantsOf("bot-1").length, 0, "the owner's browsing grants the Bot nothing");
      const step = host.steps("bot-1").find((row) => row.tool === "owner_navigate");
      assert.deepEqual([step.by, step.decision, step.site, step.text], ["owner", "free", "news.example", "You opened https://news.example/today"]);
      await host.input("bot-1", { type: "releaseControl" });
      assert.equal(host.status("bot-1").url, "https://news.example/today", "the Bot's tab stays where the owner left it");
    } finally {
      await host.close();
    }
  });

  it("sends the owner's Reload again when Chrome refused it because the tab was between pages", async () => {
    const { host, fake } = setup();
    try {
      await host.listen("bot-1");
      await host.input("bot-1", { type: "takeControl" });
      await host.input("bot-1", { type: "navigate", url: "https://news.example/today" });
      const { page } = fake.calls.opened;
      page.reloadFailures.push(new Error("page.reload: Protocol error (Page.reload): Not attached to an active page"), new Error("page.reload: Protocol error (Page.reload): Not attached to an active page"));
      assert.deepEqual(await host.input("bot-1", { type: "reload" }), { controller: "you" });
      assert.deepEqual(page.visits.at(-1), ["reload"], "the page reloaded once its new page was active");
      assert.equal(page.reloadFailures.length, 0);
      // Any other failure is the owner's to read at once.
      page.reloadFailures.push(new Error("page.reload: net::ERR_CONNECTION_REFUSED"));
      await assert.rejects(host.input("bot-1", { type: "reload" }), (error) => error.status === 502 && error.message === "The site could not be reached.");
    } finally {
      await host.close();
    }
  });

  it("opens a site the owner allowed for good without a card, and tells a rule card what a token asks", async () => {
    const asked = [];
    const { paths, host } = setup({ host: { siteAllowed: (botId, site) => (asked.push([botId, site]), site === "news.example") } });
    try {
      await host.listen("bot-1");
      const bot = await client(computerPaths(paths, "bot-1").sock, "bot-1");
      const opened = await bot.call("preview_navigate", { url: "https://www.news.example/today" });
      assert.equal(opened.ok, true, JSON.stringify(opened));
      assert.equal(opened.result.needs_approval, undefined, "no card for a ruled site");
      assert.deepEqual(asked[0], ["bot-1", "news.example"]);
      const step = host.steps("bot-1").findLast((row) => row.tool === "preview_navigate");
      assert.deepEqual([step.decision, step.by, step.text], ["granted", "owner", "Opened https://www.news.example/today (allowed for this site)"]);
      assert.deepEqual(host.gates.grantsOf("bot-1"), [], "a rule is not a session grant");
      const gated = await bot.call("preview_navigate", { url: "https://shop.example/cart" });
      const token = gated.result.needs_approval.token;
      assert.deepEqual(host.tokenInfo("bot-1", token), { site: "shop.example", kind: "navigate", method: "GET", url: "https://shop.example/cart", summary: "Open shop.example? https://shop.example/cart" });
      assert.equal(host.tokenInfo("bot-2", token), null);
      assert.equal(host.tokenInfo("bot-1", token).kind, "navigate", "tokenInfo spends nothing");
      bot.close();
    } finally {
      await host.close();
    }
    // A broken rules store allows nothing.
    const broken = setup({ host: { siteAllowed: () => { throw new Error("torn"); } } });
    try {
      await broken.host.listen("bot-1");
      const bot = await client(computerPaths(broken.paths, "bot-1").sock, "bot-1");
      assert.ok((await bot.call("preview_navigate", { url: "https://news.example/" })).result.needs_approval);
      bot.close();
    } finally {
      await broken.host.close();
    }
  });

  it("downloads into the quarantine: 0600, a note for the Bot, caps, status, save and delete", async () => {
    const { root, paths, host, fake } = setup({ host: { downloadCaps: { file: 1000, total: 900 } } });
    try {
      await host.listen("bot-1");
      const cp = computerPaths(paths, "bot-1");
      const bot = await client(cp.sock, "bot-1");
      await bot.call("preview_snapshot");
      const session = fake.calls.opened.browserSession;
      assert.deepEqual(session.sent.find(([method]) => method === "Browser.setDownloadBehavior"), ["Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath: "/bot/downloads", eventsEnabled: true }]);
      const guid = "0a1b2c3d-0000-4000-8000-000000000001";
      // A download begun by an act: the Bot reads a note; the file lands named by its id.
      fake.calls.opened.page.onPress = () => session.fire("Browser.downloadWillBegin", { guid, url: "https://files.example/r.sh", suggestedFilename: "../.report\u0007.sh", frameId: "F" });
      const answer = await bot.call("preview_press", { key: "Enter" });
      assert.match(answer.result.text, /The page downloaded report\.sh; the owner can save it to your folder\./);
      fs.writeFileSync(path.join(cp.downloads, guid), "#!/bin/sh\necho hi\n", { mode: 0o755 });
      session.fire("Browser.downloadProgress", { guid, totalBytes: 18, receivedBytes: 18, state: "completed" });
      assert.equal(mode(path.join(cp.downloads, guid)), 0o600, "no exec bit");
      assert.equal(mode(cp.downloadsJson), 0o600);
      let [listed] = host.status("bot-1").downloads;
      assert.deepEqual(listed, { id: guid, name: "report.sh", url: "https://files.example/r.sh", site: "files.example", size: 18, state: "done", at: listed.at });
      assert.ok(!JSON.stringify(host.status("bot-1").downloads).includes(cp.downloads), "no file paths");
      // Checked again on list.
      fs.chmodSync(path.join(cp.downloads, guid), 0o700);
      host.status("bot-1");
      assert.equal(mode(path.join(cp.downloads, guid)), 0o600);
      // Over a cap: canceled through the browser, and noted.
      const big = "0a1b2c3d-0000-4000-8000-000000000002";
      session.fire("Browser.downloadWillBegin", { guid: big, url: "https://files.example/big.iso", suggestedFilename: "big.iso" });
      session.fire("Browser.downloadProgress", { guid: big, totalBytes: 5000, receivedBytes: 10, state: "inProgress" });
      assert.deepEqual(session.sent.findLast(([method]) => method === "Browser.cancelDownload"), ["Browser.cancelDownload", { guid: big }]);
      session.fire("Browser.downloadProgress", { guid: big, totalBytes: 5000, receivedBytes: 10, state: "canceled" });
      [listed] = host.status("bot-1").downloads;
      assert.deepEqual([listed.id, listed.state, listed.note], [big, "canceled", "Canceled: larger than 1000 B."]);
      // The total cap counts what the quarantine holds.
      const third = "0a1b2c3d-0000-4000-8000-000000000003";
      session.fire("Browser.downloadWillBegin", { guid: third, url: "https://files.example/c.bin", suggestedFilename: "c.bin" });
      session.fire("Browser.downloadProgress", { guid: third, totalBytes: 0, receivedBytes: 800, state: "inProgress" });
      assert.equal(session.sent.findLast(([method]) => method === "Browser.cancelDownload")[1].guid, big, "18 + 800 bytes fit in 900");
      session.fire("Browser.downloadProgress", { guid: third, totalBytes: 0, receivedBytes: 890, state: "inProgress" });
      assert.equal(session.sent.findLast(([method]) => method === "Browser.cancelDownload")[1].guid, third, "18 + 890 bytes don't");
      assert.match(host.status("bot-1").downloads[0].note, /the downloads are full/);
      // Save: into the Bot folder's downloads/, unique names, 0600.
      const folder = path.join(root, "projects", "bot-1");
      fs.mkdirSync(folder, { recursive: true });
      assert.deepEqual(await host.saveDownload("bot-1", guid, { folder }), { saved: "downloads/report.sh" });
      assert.deepEqual(await host.saveDownload("bot-1", guid, { folder }), { saved: "downloads/report (2).sh" });
      assert.equal(host.status("bot-1").downloads.find((row) => row.id === guid).saved, "downloads/report (2).sh", "the row remembers its last save");
      assert.equal(createDownloadStore(cp).get(guid).saved, "downloads/report (2).sh", "persisted in downloads.json");
      assert.equal(fs.readFileSync(path.join(folder, "downloads", "report.sh"), "utf8"), "#!/bin/sh\necho hi\n");
      assert.equal(mode(path.join(folder, "downloads", "report (2).sh")), 0o600);
      await assert.rejects(host.saveDownload("bot-1", big, { folder }), (error) => error.status === 409, "not finished");
      await assert.rejects(host.saveDownload("bot-1", "0a1b2c3d-0000-4000-8000-00000000000f", { folder }), (error) => error.status === 404);
      assert.deepEqual(await host.deleteDownload("bot-1", guid), { ok: true });
      assert.equal(fs.existsSync(path.join(cp.downloads, guid)), false);
      assert.equal(host.status("bot-1").downloads.some((row) => row.id === guid), false);
      await assert.rejects(host.deleteDownload("bot-1", guid), (error) => error.status === 404);
      // The steps say so; Sign out wipes the quarantine.
      assert.ok(host.steps("bot-1").some((row) => row.text.startsWith("Downloaded report.sh")));
      await host.signOut("bot-1");
      assert.deepEqual(host.status("bot-1").downloads, []);
      assert.deepEqual(fs.readdirSync(cp.downloads), []);
      assert.equal(mode(cp.downloads), 0o700);
      bot.close();
    } finally {
      await host.close();
    }
  });

  it("is the popup blocker: a tab the page opens on its own closes; during an act at most 4 stay", async () => {
    const { paths, host, fake } = setup({ host: { tabCloseGraceMs: 30 } });
    try {
      await host.listen("bot-1");
      const bot = await client(computerPaths(paths, "bot-1").sock, "bot-1");
      await bot.call("preview_snapshot");
      const { browserSession: session, page } = fake.calls.opened;
      assert.ok(session.sent.some(([method, params]) => method === "Fetch.enable" && params.patterns[0].urlPattern === "*"), "requests pause browser-wide");
      assert.deepEqual(host.status("bot-1").tabs, [{ id: "F", url: "https://shop.example/", site: "shop.example", title: null, bot: true, viewing: true }]);
      session.fire("Target.targetCreated", { targetInfo: { type: "page", targetId: "P0", openerId: "F", url: "" } });
      // Not closed under Playwright while it may still be paused for its debugger (that hangs a
      // same-site opener's renderer): refused at once, closed after the grace (or when handed over).
      assert.equal(session.sent.some(([method]) => method === "Target.closeTarget"), false);
      await until("the page's own tab is closed after the grace", () => session.sent.some(([method]) => method === "Target.closeTarget"));
      assert.deepEqual(session.sent.findLast(([method]) => method === "Target.closeTarget"), ["Target.closeTarget", { targetId: "P0" }]);
      assert.ok(host.steps("bot-1").some((row) => row.text === "The page tried to open a new tab on its own; it was closed."));
      // During an act: four extra tabs may open; the fifth closes with a note.
      page.onPress = () => {
        for (let n = 1; n <= 5; n += 1) session.fire("Target.targetCreated", { targetInfo: { type: "page", targetId: `P${n}`, openerId: "F", url: `https://shop.example/${n}` } });
      };
      const pressed = await bot.call("preview_press", { key: "Enter" });
      assert.match(pressed.result.text, /The page opened another tab \(https:\/\/shop\.example\/5\); this browser keeps at most 4 besides yours, so it was closed\./);
      await until("the fifth tab is closed", () => session.sent.some(([method, params]) => method === "Target.closeTarget" && params.targetId === "P5"));
      assert.deepEqual(session.sent.filter(([method]) => method === "Target.closeTarget").map(([, params]) => params.targetId), ["P0", "P5"]);
      // A request from a closed tab fails.
      session.fire("Fetch.requestPaused", { requestId: "r1", frameId: "P5", resourceType: "Document", request: { url: "https://shop.example/5", method: "GET", headers: {} } });
      await new Promise((resolve) => setTimeout(resolve, 5));
      assert.deepEqual(session.sent.findLast(([method]) => method.startsWith("Fetch.") && method !== "Fetch.enable"), ["Fetch.failRequest", { requestId: "r1", errorReason: "Aborted" }]);
      // The owner holding it: their tabs stay.
      await host.input("bot-1", { type: "takeControl" });
      session.fire("Target.targetCreated", { targetInfo: { type: "page", targetId: "P9", openerId: "F", url: "" } });
      assert.equal(session.sent.some(([method, params]) => method === "Target.closeTarget" && params.targetId === "P9"), false);
      await assert.rejects(host.input("bot-1", { type: "closeTab", tabId: "F" }), (error) => error.status === 409, "never the Bot's tab");
      await assert.rejects(host.input("bot-1", { type: "viewTab", tabId: "nope" }), (error) => error.status === 404);
      bot.close();
    } finally {
      await host.close();
    }
  });

  it("decides a frame's requests too: a send to another site stops, a top navigation is the tab's", async () => {
    const { paths, host, fake } = setup();
    try {
      await host.listen("bot-1");
      const bot = await client(computerPaths(paths, "bot-1").sock, "bot-1");
      await bot.call("preview_snapshot");
      const { browserSession: session } = fake.calls.opened;
      const answer = () => session.sent.findLast(([method]) => method === "Fetch.continueRequest" || method === "Fetch.failRequest");
      const pause = async (requestId, frameId, request, resourceType = "XHR") => {
        session.fire("Fetch.requestPaused", { requestId, frameId, resourceType, request: { method: "GET", headers: {}, ...request } });
        await new Promise((resolve) => setTimeout(resolve, 5));
        return answer();
      };
      // An out-of-process frame's id is none the tab's own session named.
      assert.deepEqual(await pause("r1", "OOPIF", { url: "https://tracker.example/collect", method: "POST", postData: "k=v" }), ["Fetch.failRequest", { requestId: "r1", errorReason: "BlockedByClient" }]);
      assert.ok(host.steps("bot-1").some((row) => row.text === "The page tried to send data (POST) to tracker.example on its own; it was stopped."));
      assert.deepEqual(await pause("r2", "OOPIF", { url: "https://ads.example/frame" }, "Document"), ["Fetch.continueRequest", { requestId: "r2" }], "a frame's own page loads (the proxy still filters it)");
      // A frame sending the tab elsewhere is a main-frame document of the tab: gated.
      assert.deepEqual(await pause("r3", "F", { url: "https://elsewhere.example/" }, "Document"), ["Fetch.failRequest", { requestId: "r3", errorReason: "Aborted" }]);
      assert.ok(host.steps("bot-1").some((row) => row.text === "The page tried to open elsewhere.example on its own; it was stopped."));
      assert.equal(host.status("bot-1").url, "https://shop.example/");
      bot.close();
    } finally {
      await host.close();
    }
  });

  it("a navigate to a file's address downloads it: one download step, no \"Opened\"", async () => {
    const { paths, host } = setup({ host: { siteAllowed: () => true } });
    try {
      await host.listen("bot-1");
      const bot = await client(computerPaths(paths, "bot-1").sock, "bot-1");
      const answer = await bot.call("preview_navigate", { url: "https://shop.example/attachment" });
      assert.equal(answer.ok, true, JSON.stringify(answer));
      assert.equal(answer.result.text, "The page downloaded paper.pdf and stayed on https://shop.example/; the owner can save it to your folder.");
      assert.equal(host.steps("bot-1").some((row) => row.tool === "preview_navigate"), false, "no Opened step");
      assert.equal(host.status("bot-1").downloads[0].name, "paper.pdf");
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

// computer/socket.mjs tells the MCP server's process apart by its socket inode, cwd and argv in /proc
// (Linux only, like the browser box itself).
describe("the socket's peer check", { skip: fs.existsSync("/proc/self/fd") ? false : "Linux only: the peer check reads /proc/<pid>" }, () => {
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

describe("the download quarantine", () => {
  it("names a download by a plain base name, never hidden, at most 120 characters", () => {
    const cases = { "../.evil name.sh": "evil name.sh", "a\u202eexe.txt": "aexe.txt", "...": "download", "": "download", " .bashrc": "bashrc", "C:\\x\\y.pdf": "y.pdf", "ok.tar.gz": "ok.tar.gz", "a\u0000b\nc": "abc", "q?.txt": "q_.txt" };
    for (const [raw, name] of Object.entries(cases)) assert.equal(sanitizeDownloadName(raw), name, JSON.stringify(raw));
    const long = sanitizeDownloadName(`${"x".repeat(300)}.pdf`);
    assert.equal(long.length, 120);
    assert.ok(long.endsWith(".pdf"));
  });

  it("marks what an earlier run left coming as failed, and a vanished file as gone", () => {
    const cp = ensureComputerDirs({ root: scratchDir("obdl-") }, "bot-1");
    const store = createDownloadStore(cp);
    store.begin({ guid: "aaaaaaaa-1", url: "https://x.example/a", suggestedFilename: "a", site: "x.example" });
    store.begin({ guid: "bbbbbbbb-2", url: "https://x.example/b", suggestedFilename: "b", site: "x.example" });
    fs.writeFileSync(store.fileOf("bbbbbbbb-2"), "b");
    store.progress({ guid: "bbbbbbbb-2", totalBytes: 1, receivedBytes: 1, state: "completed" });
    assert.equal(store.begin({ guid: "../x", url: "", suggestedFilename: "x" }), null, "an id that isn't one");
    const again = createDownloadStore(cp);
    assert.deepEqual(again.list().map((row) => [row.id, row.state]), [["bbbbbbbb-2", "done"], ["aaaaaaaa-1", "failed"]]);
    fs.rmSync(again.fileOf("bbbbbbbb-2"));
    assert.equal(again.list()[0].state, "failed");
    assert.equal(again.list()[0].note, "The file is gone.");
  });

  it("saves only into a real downloads/ folder, never over a file or through a link", () => {
    const root = scratchDir("obsv-");
    const source = path.join(root, "src");
    fs.writeFileSync(source, "data", { mode: 0o755 });
    const folder = path.join(root, "bot");
    fs.mkdirSync(folder);
    assert.equal(saveDownloadTo({ source, name: "notes", folder }), "downloads/notes");
    assert.equal(saveDownloadTo({ source, name: "notes", folder }), "downloads/notes (2)");
    assert.equal(mode(path.join(folder, "downloads")), 0o700);
    // A planted link in the target's place is skipped, never followed.
    const outside = path.join(root, "outside");
    fs.symlinkSync(outside, path.join(folder, "downloads", "x.txt"));
    assert.equal(saveDownloadTo({ source, name: "x.txt", folder }), "downloads/x (2).txt");
    assert.equal(fs.existsSync(outside), false);
    // A symlinked downloads/ is refused.
    const other = path.join(root, "bot2");
    fs.mkdirSync(other);
    fs.mkdirSync(path.join(root, "elsewhere"));
    fs.symlinkSync(path.join(root, "elsewhere"), path.join(other, "downloads"));
    assert.throws(() => saveDownloadTo({ source, name: "a", folder: other }), (error) => error.status === 409 && /link/.test(error.message));
    assert.deepEqual(fs.readdirSync(path.join(root, "elsewhere")), []);
    // A source that is a link is refused (O_NOFOLLOW).
    const linked = path.join(root, "linked");
    fs.symlinkSync(source, linked);
    assert.throws(() => saveDownloadTo({ source: linked, name: "l", folder }), (error) => error.status === 404);
  });
});
