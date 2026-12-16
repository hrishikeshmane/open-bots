// The launcher's tests run on a stranger's host (apps/openbots/test/standInPath.mjs, loaded by every
// runner of that suite): a scratch HOME with the temp folder inside it, stand-ins for the host's
// tools, and the live stacks' ports refused. These run a probe test file under it, as the suite does.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const STAND_IN = pathToFileURL(path.join(REPO, "apps", "openbots", "test", "standInPath.mjs")).href;

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "host-isolation-"));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));

/** Runs `body` as a test file under the stand-ins; `{ status, stdout, stderr, report }` (`report`: what the probe printed as JSON). */
function probe(name, body, env = {}) {
  const file = path.join(scratch, `${name}.test.mjs`);
  fs.writeFileSync(file, `import { it } from "node:test";\n${body}\n`);
  // Without this runner's NODE_TEST_CONTEXT (the probe's runner is a top-level one, as `npm test`'s is)
  // and without an outer stand-in run's marker, so the probe gets a host of its own.
  const { NODE_TEST_CONTEXT: _context, OPEN_BOTS_TEST_STAND_INS: _outer, ...outer } = process.env;
  const run = spawnSync(process.execPath, ["--import", STAND_IN, "--test", "--test-reporter=tap", file], { encoding: "utf8", env: { ...outer, ...env }, timeout: 60_000 });
  const line = run.stdout.split("\n").find((text) => text.includes("PROBE "));
  return { ...run, report: line ? JSON.parse(line.slice(line.indexOf("PROBE ") + 6)) : null };
}

describe("the launcher tests' host (standInPath.mjs)", () => {
  it("gives each test file a scratch HOME with its temp folder inside, and none of the host's user bus, display or agent homes", () => {
    const real = os.homedir();
    const run = probe(
      "home",
      `import * as os from "node:os";
const names = ["XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "CODEX_HOME", "CLAUDE_CONFIG_DIR"];
it("probe", () => console.log("PROBE " + JSON.stringify({ home: os.homedir(), tmp: os.tmpdir(), env: Object.fromEntries(names.map((name) => [name, process.env[name]])) })));`,
      { DISPLAY: ":0", XDG_RUNTIME_DIR: "/run/user/1", CODEX_HOME: path.join(real, ".codex"), CLAUDE_CONFIG_DIR: path.join(real, ".claude") },
    );
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const { home, tmp, env } = run.report;
    assert.notEqual(home, real);
    assert.ok(!home.startsWith(`${real}${path.sep}`) || os.tmpdir().startsWith(real), "outside the real home (unless the host's temp folder is in it)");
    assert.ok(tmp.startsWith(`${home}${path.sep}`), "the temp folder is inside the scratch home (D113)");
    for (const name of ["XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME"]) assert.ok(env[name].startsWith(`${home}${path.sep}`), name);
    for (const name of ["DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "CODEX_HOME", "CLAUDE_CONFIG_DIR"]) assert.equal(env[name], undefined, name);
    assert.equal(fs.existsSync(home), false, "removed when the file's process exits");
  });

  it("plants host context a Bot must never inherit, so a walk up from the temp folder that reads it shows in the answer", () => {
    const run = probe(
      "walk",
      `import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
it("probe", () => {
  const found = [];
  for (let dir = os.tmpdir(); ; dir = path.dirname(dir)) {
    try { found.push(...Object.keys(JSON.parse(fs.readFileSync(path.join(dir, ".mcp.json"), "utf8")).mcpServers)); } catch {}
    if (path.dirname(dir) === dir) break;
  }
  console.log("PROBE " + JSON.stringify({ found, skills: fs.readdirSync(path.join(os.homedir(), ".claude", "skills")) }));
});`,
    );
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.ok(run.report.found.includes("host-canary-server"), JSON.stringify(run.report));
    assert.ok(run.report.skills.includes("host-canary-skill"));
  });

  it("fails the file when a test creates, changes or removes anything in the scratch home's agent homes", () => {
    for (const [name, act] of [
      ["created", `fs.writeFileSync(path.join(os.homedir(), ".claude", "statsig.json"), "{}");`],
      ["changed", `fs.appendFileSync(path.join(os.homedir(), ".mcp.json"), " ");`],
      ["removed", `fs.rmSync(path.join(os.homedir(), ".codex", "config.toml"));`],
    ]) {
      const run = probe(`write-${name}`, `import * as fs from "node:fs";\nimport * as os from "node:os";\nimport * as path from "node:path";\nit("probe", () => { ${act} });`);
      assert.notEqual(run.status, 0, `${name}: ${run.stdout}`);
      assert.match(run.stdout + run.stderr, /changed the host agent homes in its scratch HOME/, name);
    }
    const clean = probe("write-elsewhere", `import * as fs from "node:fs";\nimport * as os from "node:os";\nimport * as path from "node:path";\nit("probe", () => { fs.writeFileSync(path.join(os.tmpdir(), "x"), "x"); fs.mkdirSync(path.join(os.homedir(), ".config"), { recursive: true }); });`);
    assert.equal(clean.status, 0, "the rest of the scratch home is the test's");
  });

  // A child a test started that is still writing into the scratch folder at exit (ci-steady: a
  // runner's firstStartPorts run threw ENOTEMPTY from this exit hook). The writer makes a new file in
  // the temp folder every millisecond, detached, so it outlives the test file's process.
  const writer = (forMs) => `import { spawn } from "node:child_process";
import * as os from "node:os";
it("probe", () => {
  const code = "const fs = require('node:fs'); const path = require('node:path'); const dir = path.join(process.argv[1], 'w'); const end = Date.now() + Number(process.argv[2]); let i = 0; const tick = () => { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, String(i++)), 'x'); } catch {} if (Date.now() < end) setTimeout(tick, 1); }; tick();";
  const child = spawn(process.execPath, ["-e", code, os.tmpdir(), "${forMs}"], { detached: true, stdio: "ignore" });
  child.unref();
  console.log("PROBE " + JSON.stringify({ pid: child.pid, home: os.homedir() }));
});`;

  // Where no process's environment can be read (macOS has no /proc, and shows no environment even of
  // our own processes), a test's leftovers are the file's live descendants: the same on every host.
  it("finds the file's live descendants from ps (the hook's reach without /proc): children and grandchildren, never a zombie, the ps itself or a stranger", () => {
    const table = [
      "  100     1 Ss   node --test a.test.mjs",
      "  101   100 S    node -e writer",
      "  102   101 S+   sleep 30",
      "  103   100 Z    (node)",
      "  104   100 R    ps -A -o pid= -o ppid= -o stat= -o command=",
      "  200     1 S    a stranger",
      "  201   200 S    its child",
      "",
    ].join("\n");
    const run = probe(
      "descendants",
      `import { spawn } from "node:child_process";
import { liveDescendants } from ${JSON.stringify(STAND_IN)};
it("probe", async () => {
  const child = spawn("sh", ["-c", "sleep 30 & wait"], { stdio: "ignore" });
  let live = [];
  for (let tries = 0; tries < 100 && live.length < 2; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    live = liveDescendants(process.pid);
  }
  for (const entry of [...live].reverse()) try { process.kill(Number(entry.split(" ")[0]), "SIGKILL"); } catch {}
  console.log("PROBE " + JSON.stringify({ planted: liveDescendants(100, ${JSON.stringify(table)}), live, child: child.pid }));
});`,
    );
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.deepEqual(run.report.planted, ["101 node -e writer", "104 ps -A -o pid= -o ppid= -o stat= -o command=", "102 sleep 30"]);
    assert.ok(run.report.live.some((entry) => entry.startsWith(`${run.report.child} sh -c sleep 30`)), JSON.stringify(run.report));
    assert.ok(run.report.live.some((entry) => / sleep 30$/.test(entry)), `the grandchild too: ${JSON.stringify(run.report)}`);
    assert.ok(run.report.live.every((entry) => !/ ps -A /.test(entry)), "never the ps that took the snapshot");
  });

  it("waits for a child that ends soon after the tests do, and leaves no scratch home behind", () => {
    const run = probe("writer-brief", writer(400));
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.equal(fs.existsSync(run.report.home), false, "the scratch home is gone");
  });

  it("fails the file, naming the process and what it writes, when something a test started still runs at exit", () => {
    const run = probe("writer-forever", writer(120_000));
    const said = run.stdout + run.stderr;
    try {
      assert.notEqual(run.status, 0, run.stdout);
      assert.match(said, new RegExp(`\\[standInPath\\] a process a test started still runs with this file's scratch HOME at exit \\(wait for it, or stop it by its pid\\): \\["${run.report.pid} `), said);
      assert.match(said, /newest entries in \S+: \["t\/w/, run.stderr);
      assert.doesNotMatch(said, /at process\.<anonymous>|Error: ENOTEMPTY/, "a readable reason, not the exit hook's stack");
    } finally {
      try {
        process.kill(run.report.pid, "SIGKILL");
      } catch {
        // already gone
      }
      fs.rmSync(run.report.home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it("puts stand-ins first on PATH: the providers answer --version only, the host's sandbox, scheduler, services and browsers never run", () => {
    const run = probe(
      "path",
      `import { spawnSync } from "node:child_process";
it("probe", () => {
  const ran = (command, ...args) => { const r = spawnSync(command, args, { encoding: "utf8" }); return { status: r.status, out: r.stdout.trim(), err: r.stderr.trim() }; };
  console.log("PROBE " + JSON.stringify({
    claude: ran("claude", "--version"), codex: ran("codex", "exec", "x"),
    crontab: ran("crontab", "-l"), systemctl: ran("systemctl", "--user", "status"), launchctl: ran("launchctl", "list"),
    bwrap: ran("bwrap", "--version"), socat: ran("socat", "-V"), chrome: ran("google-chrome", "--version"), open: ran("xdg-open", "http://x.test"),
  }));
});`,
    );
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const r = run.report;
    assert.deepEqual(r.claude, { status: 0, out: "2.1.296 (Claude Code)", err: "" });
    assert.equal(r.codex.status, 97);
    for (const name of ["crontab", "systemctl", "launchctl", "bwrap", "socat", "chrome", "open"]) {
      assert.equal(r[name].status, 97, name);
      assert.match(r[name].err, /^stand-in .*: the launcher's tests never run the host's/, name);
    }
  });

  it("refuses connecting to or listening on the live stacks' ports, and leaves every other port alone", () => {
    const run = probe(
      "ports",
      `import * as net from "node:net";
const outcome = (start) => new Promise((resolve) => start(resolve));
it("probe", async () => {
  const result = {};
  for (const port of [3773, 3774, 4773, 4779, 5174]) {
    result["connect " + port] = await outcome((done) => net.connect({ port, host: "127.0.0.1" }).on("error", (e) => done(e.code)).on("connect", () => done("connected")));
    result["fetch " + port] = await fetch("http://127.0.0.1:" + port + "/").then(() => "answered", (e) => e.cause?.code ?? e.code ?? String(e));
    result["listen " + port] = await outcome((done) => { const s = net.createServer(); s.on("error", (e) => done(e.code)); s.listen(port, "127.0.0.1", () => s.close(() => done("listened"))); });
  }
  // The server ends the connection it accepted and closes once the client has seen that end: closing
  // it before accepting resets the client on macOS (a connection still in the listen backlog).
  result.free = await outcome((done) => { const s = net.createServer((socket) => socket.end()); s.listen(0, "127.0.0.1", () => { const c = net.connect(s.address().port, "127.0.0.1"); c.on("error", (e) => done(e.code)); c.on("end", () => { c.end(); s.close(() => done("ok")); }); }); });
  console.log("PROBE " + JSON.stringify(result));
});`,
    );
    assert.equal(run.status, 0, run.stdout + run.stderr);
    for (const port of [3773, 3774, 4773, 4779, 5174]) {
      for (const verb of ["connect", "fetch", "listen"]) assert.equal(run.report[`${verb} ${port}`], "OPENBOTS_TEST_RESERVED_PORT", `${verb} ${port}`);
    }
    assert.equal(run.report.free, "ok");
  });
});
