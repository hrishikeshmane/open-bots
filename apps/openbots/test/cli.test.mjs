import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { FAKE_EXECUTOR_LOCK, holdFakeExecutor } from "../src/control/executor.mjs";
import { PACKAGED } from "../src/kit.mjs";
import { scratchDir } from "./scratch.mjs";
import { until as waitUntil } from "./until.mjs";
import { freePort } from "./freePorts.mjs";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "openbots.mjs");
const CHALLENGE_MODULE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "control", "challenge.mjs");
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** The shell's env without OPEN_BOTS_DEV (a QA shell's OPEN_BOTS_DEV=1 makes every command a dev one). */
function shellEnv() {
  const { OPEN_BOTS_DEV: _dev, ...shell } = process.env;
  return shell;
}

function cli(args, env = {}) {
  return spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", env: { ...shellEnv(), ...env } });
}

describe("openbots executor setup --fake and off, over a QA run that holds the fake Executor", () => {
  it("waits for the run's lock, then writes; off waits the same way", async () => {
    const state = path.join(scratchDir("openbots-cli-"), "dev");
    const env = { ...process.env, OPEN_BOTS_DEV_DIR: state };
    const runDir = path.join(state, "run");
    const run = (args) => {
      const child = spawn(process.execPath, [BIN, "--dev", "executor", ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
      const out = { text: "" };
      child.stdout.on("data", (chunk) => (out.text += chunk));
      child.stderr.on("data", (chunk) => (out.text += chunk));
      return { out, exit: new Promise((resolve) => child.on("exit", resolve)) };
    };
    const until = async (test) => {
      const deadline = Date.now() + 15_000;
      while (!test()) {
        if (Date.now() > deadline) throw new Error("timed out");
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    };
    for (const args of [["setup", "--fake"], ["off"]]) {
      const release = await holdFakeExecutor({ runDir });
      const cmd = run(args);
      await until(() => cmd.out.text.includes(`waiting for another fake-Executor run (pid ${process.pid})…`));
      const configured = fs.existsSync(path.join(state, "control", "executor.json"));
      assert.equal(configured, args[0] === "off", `${args.join(" ")}: nothing written while the run holds it`);
      release();
      assert.equal(await cmd.exit, 0, cmd.out.text);
      assert.equal(fs.existsSync(path.join(state, "control", "executor.json")), args[0] === "setup", cmd.out.text);
      assert.equal(fs.existsSync(path.join(runDir, FAKE_EXECUTOR_LOCK)), false, "released");
    }
    fs.rmSync(path.dirname(state), { recursive: true, force: true });
  });
});

describe("openbots CLI on a fresh state directory", () => {
  it("stop and status work before anything was ever started (first clone, CI)", () => {
    const state = path.join(scratchDir("openbots-cli-"), "never-used");
    const env = { OPEN_BOTS_DEV_DIR: state };
    const stop = cli(["stop", "--dev", "--port", "4799"], env);
    assert.equal(stop.status, 0, stop.stderr);
    assert.match(stop.stdout, /not running/);
    assert.doesNotMatch(stop.stderr, /ENOENT/);
    const status = cli(["status", "--dev", "--port", "4799"], env);
    assert.equal(status.status, 1);
    assert.match(status.stdout, /not running/);
    assert.ok(fs.existsSync(path.join(state, "run")), "the run directory is created for the lock");
    assert.equal(fs.existsSync(path.join(state, "run", "start.lock")), false, "the lock is released");
  });

  it("pair --forget-origin removes leftover bot-web origins without minting a pairing code", () => {
    const state = path.join(scratchDir("openbots-cli-"), "dev");
    const control = path.join(state, "control");
    fs.mkdirSync(control, { recursive: true, mode: 0o700 });
    const origins = ["http://127.0.0.1:5174", "http://localhost:5174", "http://127.0.0.1:5187", "http://localhost:5187"];
    fs.writeFileSync(path.join(control, "origins.json"), JSON.stringify({ origins }), { mode: 0o600 });
    const env = { OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_WEB_PORT: "5174" };
    const forget = cli(["pair", "--dev", "--port", "4799", "--forget-origin", "5187"], env);
    assert.equal(forget.status, 0, forget.stderr);
    assert.match(forget.stdout, /no longer allowed: http:\/\/127\.0\.0\.1:5187, http:\/\/localhost:5187/);
    assert.doesNotMatch(forget.stdout, /pairing code/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(control, "origins.json"), "utf8")).origins, origins.slice(0, 2));
    const bad = cli(["pair", "--dev", "--port", "4799", "--forget-origin", "evil.example"], env);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /not a port, a loopback origin or an entry of origins.json/);
    // The launcher's own bot-web (its last start's web port, else --web-port) needs --force.
    const own = cli(["pair", "--dev", "--port", "4799", "--forget-origin", "5174"], env);
    assert.equal(own.status, 1);
    assert.match(own.stderr, /launcher's own bot-web.*--force/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(control, "origins.json"), "utf8")).origins, origins.slice(0, 2));
    const forced = cli(["pair", "--dev", "--port", "4799", "--forget-origin", "5174", "--force"], env);
    assert.equal(forced.status, 0, forced.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(control, "origins.json"), "utf8")).origins, []);
  });

  it("refuses the live T3 before touching the filesystem", () => {
    // A scratch $HOME with its own ~/.t3: the refusal is by path, and nothing reads the real one.
    const user = scratchDir("openbots-cli-home-");
    fs.mkdirSync(path.join(user, ".t3"));
    const home = path.join(user, ".t3", `openbots-cli-test-${process.pid}`);
    const result = cli(["status", "--dev"], { HOME: user, OPEN_BOTS_DEV_DIR: home });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /another app's live server directory/);
    assert.equal(fs.existsSync(home), false);
    assert.match(cli(["status", "--dev", "--port", "3773"]).stderr, /reserved/);
  });
});

describe("openbots --help, errors and reset (fresh-install QA FI-06, FI-08)", () => {
  const prod = () => path.join(scratchDir("openbots-cli-"), "state");

  it("prints usage for --help, -h and help, and a one-line error (no stack) for an unknown option or command", () => {
    for (const args of [["--help"], ["-h"], ["help"]]) {
      const result = cli(args, { OPEN_BOTS_HOME: prod() });
      assert.equal(result.status, 0, args.join(" "));
      assert.match(result.stdout, /^openbots: runs OpenBots/);
      assert.match(result.stdout, /Commands:[\s\S]*pair[\s\S]*reset[\s\S]*Options:[\s\S]*--web-port[\s\S]*--verbose/);
      assert.match(result.stdout, /Docs: https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/tree\/main\/docs\/guide\n$/);
    }
    const option = cli(["--bogus"]);
    assert.equal(option.status, 1);
    assert.match(option.stderr, /error: unknown option --bogus\n\[openbots\] Run `openbots --help`[^\n]* \(USAGE\)\n$/);
    assert.doesNotMatch(option.stderr, /at parseArgs|node:internal|ERR_PARSE_ARGS/);
    const command = cli(["frobnicate"], { OPEN_BOTS_HOME: prod() });
    assert.equal(command.status, 1);
    assert.match(command.stderr, /error: unknown command "frobnicate"\n\[openbots\] Run `openbots --help`[^\n]* \(USAGE\)\n$/);
  });

  it("gives each command its own few lines of help, however it is asked", () => {
    const env = { OPEN_BOTS_HOME: prod() };
    for (const [args, own] of [
      [["start", "--help"], /^ {2}openbots start \[--print\] {2,}start OpenBots/],
      [["help", "start"], /^ {2}openbots start \[--print\] {2,}start OpenBots/],
      [["token", "--help"], /^ {2}openbots token \[--json\] \[--ttl 15m\]/],
      [["tools", "-h"], /^ {2}openbots tools status \| install/],
      [["executor", "setup", "--help"], /^ {2}openbots executor setup/],
      [["status", "--help"], /^ {2}openbots status \[--json\][\s\S]*\n {2}openbots status --bots/],
      // A word after the command asks for help too: `uninstall help` never starts an uninstall.
      [["uninstall", "help"], /^ {2}openbots uninstall \[--yes\] \[--purge\]/],
    ]) {
      const result = cli(args, env);
      assert.equal(result.status, 0, `${args.join(" ")}: ${result.stderr}`);
      assert.match(result.stdout, own, args.join(" "));
      assert.doesNotMatch(result.stdout, /Commands:|Environment:/, `${args.join(" ")}: not the whole help`);
      assert.match(result.stdout, /`openbots --help` lists every command\.\n$/, args.join(" "));
      assert.ok(result.stdout.split("\n").length < 15, `${args.join(" ")}: a few lines`);
    }
    const unknown = cli(["help", "frobnicate"], env);
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /unknown command "frobnicate"/);
  });

  it("suggests the nearest command or option for a typo, and says what is wrong in its own words", () => {
    const env = { OPEN_BOTS_HOME: prod() };
    const said = (args) => {
      const result = cli(args, env);
      assert.equal(result.status, 1, `${args.join(" ")}: ${result.stdout}`);
      assert.equal(result.stderr.split("\n").filter(Boolean).length, 2, `${args.join(" ")}: one error line and one word line: ${result.stderr}`);
      return result.stderr;
    };
    assert.match(said(["strat"]), /unknown command "strat": did you mean `openbots start`\?\n.* \(USAGE\)\n$/);
    assert.match(said(["statsu"]), /did you mean `openbots status`\?/);
    assert.match(said(["status", "--prot", "4773"]), /error: unknown option --prot: did you mean --port\?\n/);
    assert.doesNotMatch(said(["status", "--prot", "4773"]), /positional|place it at the end/);
    assert.match(said(["logs", "-5"]), /unknown option -5: a number goes without the dash \(`openbots logs 5`\)/);
    assert.match(said(["status", "--port"]), /--port needs a value/);
    // A flag's bad value is the command's mistake, not a setting's.
    for (const value of ["99999", "abc"]) assert.match(said(["status", "--port", value]), new RegExp(`--port is not a port: "${value}"\n.* \\(USAGE\\)\n$`));
    // Words a command doesn't take are refused, never ignored.
    for (const args of [["stop", "now"], ["status", "extra"], ["pair", "extra"], ["routines", "run", "r1", "r2"]]) {
      assert.ok(said(args).includes(`\`openbots ${args[0]}\` doesn't take "${args.at(-1)}" (\`openbots ${args[0]} --help\``), args.join(" "));
    }
  });

  it("finds connect after the launcher's own options (`npm run openbots -- connect` puts --dev first)", () => {
    for (const args of [["connect", "--help"], ["--dev", "connect", "--help"], ["--verbose", "connect", "--help"], ["--dev", "--help", "connect"], ["--port", "4799", "connect", "-h"]]) {
      const result = cli(args, { OPEN_BOTS_HOME: prod() });
      assert.equal(result.status, 0, `${args.join(" ")}: ${result.stderr}`);
      assert.match(result.stdout, /^Usage: openbots connect \[user@\]host/, args.join(" "));
    }
    // no host: connect's own one-line refusal, exit 2 (the one-file openbots-connect.mjs keeps it; package-e2e checks it)
    for (const args of [["connect"], ["--dev", "connect"]]) {
      const result = cli(args, { OPEN_BOTS_HOME: prod() });
      assert.equal(result.status, 2, args.join(" "));
      assert.match(result.stderr, /error: say which computer[^\n]*`openbots connect --help`/, args.join(" "));
      assert.equal(result.stderr.trim().split("\n").length, 1, args.join(" "));
      assert.doesNotMatch(result.stderr, /unknown command/, args.join(" "));
    }
  });

  it("prints the release for --version, -v and version (the launcher's package.json, 0.2.0 on), and help names it", () => {
    const { version } = JSON.parse(fs.readFileSync(path.join(path.dirname(BIN), "..", "package.json"), "utf8"));
    // A release or its prerelease (0.6.0-mvp.1, QA MVP).
    assert.match(version, /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/);
    assert.notEqual(version, "0.0.1");
    for (const args of [["--version"], ["-v"], ["version"], ["start", "--version"]]) {
      const result = cli(args, { OPEN_BOTS_HOME: prod() });
      assert.equal(result.status, 0, args.join(" "));
      assert.equal(result.stdout, `openbots ${version}\n`, args.join(" "));
    }
    assert.match(cli(["--help"], { OPEN_BOTS_HOME: prod() }).stdout, new RegExp(`-v, --version +the OpenBots release \\(${version.replaceAll(".", "\\.")}\\)`));
  });

  it("takes OPEN_BOTS_DEDICATED_HOME and the server's data dir from host.env, over the shell's (QA v0.4)", () => {
    const state = prod();
    fs.mkdirSync(path.join(state, "config"), { recursive: true, mode: 0o700 });
    fs.chmodSync(state, 0o700);
    fs.writeFileSync(path.join(state, "config", "host.env"), `OPEN_BOTS_DEDICATED_HOME=0\nOPEN_BOTS_SERVER_HOME=${path.join(state, "data")}\nOPEN_BOTS_HOME=/elsewhere\n`, { mode: 0o600 });
    const result = cli(["status", "--json"], { OPEN_BOTS_HOME: state, OPEN_BOTS_DEDICATED_HOME: "1", OPEN_BOTS_SERVER_HOME: "", OPEN_BOTS_T3_HOME: "" });
    const status = JSON.parse(result.stdout);
    assert.equal(status.root, state, "OPEN_BOTS_HOME in it is ignored: the file picks the folder it is in");
    assert.deepEqual(status.serverHome, { path: os.homedir(), dedicated: false });
    assert.deepEqual(status.hostSettings, ["OPEN_BOTS_DEDICATED_HOME", "OPEN_BOTS_SERVER_HOME"]);
  });

  it("is one release: the web app's package.json says the same version (QA v0.4 bug 3)", () => {
    const launcher = JSON.parse(fs.readFileSync(path.join(path.dirname(BIN), "..", "package.json"), "utf8")).version;
    const web = path.join(path.dirname(BIN), "..", "..", "bot-web", "package.json");
    // The packed launcher (package-e2e's suite) has no web app sources beside it.
    if (fs.existsSync(web)) assert.equal(JSON.parse(fs.readFileSync(web, "utf8")).version, launcher);
  });

  it("is one release: the README names the launcher's version, once (QA v0.5 bug 1)", () => {
    const launcher = JSON.parse(fs.readFileSync(path.join(path.dirname(BIN), "..", "package.json"), "utf8")).version;
    const readme = path.join(path.dirname(BIN), "..", "..", "..", "README.md");
    // The packed launcher (package-e2e's suite) has no checkout above it; a checkout always has its README.
    if (PACKAGED) return;
    // Every release the README names, as "OpenBots <version>": one, so two can't disagree.
    const named = [...fs.readFileSync(readme, "utf8").matchAll(/\bOpenBots v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)/g)].map((match) => match[1]);
    assert.equal(named.length, 1, `the README names a release ${named.length} times (${named.join(", ")}): say it once, as "OpenBots ${launcher}"`);
    // A prerelease (0.6.0-mvp.1) is its release's (0.6.0) until it ships (QA MVP).
    assert.ok([launcher, launcher.replace(/-.*$/, "")].includes(named[0]), `the README says OpenBots ${named[0]}; apps/openbots/package.json says ${launcher}`);
  });

  it("reset deletes this install's T3 home only after its path is typed back, in prod too", () => {
    const state = prod();
    const t3Home = path.join(state, "t3");
    fs.mkdirSync(path.join(t3Home, "userdata"), { recursive: true });
    fs.writeFileSync(path.join(t3Home, "userdata", "statev2.sqlite"), "chats");
    fs.mkdirSync(path.join(state, "projects", "chief"), { recursive: true });
    const env = { OPEN_BOTS_HOME: state, OPEN_BOTS_DEV: "" };
    // No terminal to ask on, no --confirm: nothing happens, and it says what it would delete and keep.
    const refused = cli(["reset"], env);
    assert.equal(refused.status, 1);
    assert.match(refused.stdout, /reset deletes .*\/t3: every chat/);
    assert.match(refused.stdout, /keeps .*Bot folders/);
    assert.match(refused.stderr, /nothing deleted: pass --confirm .*\/t3/);
    const wrong = cli(["reset", "--confirm", state], env);
    assert.equal(wrong.status, 1);
    assert.match(wrong.stderr, /nothing deleted: that is not/);
    assert.ok(fs.existsSync(path.join(t3Home, "userdata", "statev2.sqlite")));
    const done = cli(["reset", "--confirm", t3Home], env);
    assert.equal(done.status, 0, done.stderr);
    assert.equal(fs.existsSync(t3Home), false);
    assert.ok(fs.existsSync(path.join(state, "projects", "chief")), "the Bot folders stay");
    // It ends with how to start again, spelled for this layout (it ended on "deleted …").
    assert.match(done.stdout.trimEnd().split("\n").at(-1), /^\[openbots\] deleted .*\/t3\. Start it again with `openbots start`: it signs your browser in again\.$/);
    const dev = path.join(path.dirname(state), "dev-reset");
    fs.mkdirSync(path.join(dev, "t3home", "userdata"), { recursive: true });
    const devDone = cli(["reset", "--dev", "--confirm", path.join(dev, "t3home")], { OPEN_BOTS_DEV_DIR: dev });
    assert.equal(devDone.status, 0, devDone.stderr);
    assert.match(devDone.stdout, /Start it again with `npm run openbots -- start`: it signs your browser in again\.\n$/);
  });

  it("reset refuses a T3 home outside the state root, a link, or one that holds the home, the root or the Bot folders; dev asks too (security review)", () => {
    const state = prod();
    fs.mkdirSync(path.join(state, "projects", "chief"), { recursive: true });
    const outside = path.join(path.dirname(state), "elsewhere");
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "keep"), "x");
    const env = { OPEN_BOTS_HOME: state, OPEN_BOTS_DEV: "" };
    const cases = [
      [outside, /not inside this install's state root/],
      [state, /not inside this install's state root/],
      [path.join(state, "projects"), /is or contains .*projects/],
      [path.join(state, "run"), /is or contains .*run/],
    ];
    for (const [t3Home, reason] of cases) {
      const result = cli(["reset", "--confirm", t3Home], { ...env, OPEN_BOTS_T3_HOME: t3Home });
      assert.equal(result.status, 1, t3Home);
      assert.match(result.stderr, /nothing deleted: /, t3Home);
      assert.match(result.stderr, reason, t3Home);
    }
    // (The user's home inside the T3 home: paths.test.mjs; the CLI refuses that state root before.)
    // A symbolic link, even to a directory inside the state root.
    const t3Home = path.join(state, "t3");
    fs.mkdirSync(path.join(state, "other-t3"));
    fs.symlinkSync(path.join(state, "other-t3"), t3Home);
    const link = cli(["reset", "--confirm", t3Home], env);
    assert.equal(link.status, 1);
    assert.match(link.stderr, /symbolic link/);
    assert.ok(fs.existsSync(path.join(outside, "keep")) && fs.existsSync(path.join(state, "projects", "chief")) && fs.existsSync(path.join(state, "other-t3")));
    // Dev: the same confirm (no terminal, no --confirm: nothing deleted).
    const dev = path.join(path.dirname(state), "dev");
    fs.mkdirSync(path.join(dev, "t3home", "userdata"), { recursive: true });
    const devReset = cli(["reset", "--dev"], { OPEN_BOTS_DEV_DIR: dev });
    assert.equal(devReset.status, 1);
    assert.match(devReset.stderr, /nothing deleted: pass --confirm .*t3home/);
    assert.ok(fs.existsSync(path.join(dev, "t3home", "userdata")));
    fs.rmSync(path.dirname(state), { recursive: true, force: true });
  });
});

/**
 * A stand-in supervisor (its command line names run/supervisor.json, as the real one's does; it
 * leads its own process group) that serves fake listeners and logs every request they get.
 * `serve`: "t3" (the descriptor, with `environmentId`) and/or "control" (answers 200 to anything,
 * like a launcher API that would take any bearer; "legacy": 401; "prove": the right challenge proof).
 */
const STAND_IN = `
import * as fs from "node:fs";
import * as http from "node:http";
const [, , , log, specJson] = process.argv;
const spec = JSON.parse(specJson);
const { challengeProof } = await import(spec.challengeModule);
const record = (server, request) => fs.appendFileSync(log, JSON.stringify({ server, method: request.method, url: request.url, headers: request.headers }) + "\\n");
const json = (response, body) => { response.writeHead(200, { "content-type": "application/json" }); response.end(JSON.stringify(body)); };
const handlers = {
  t3: (request, response) => { record("t3", request); json(response, request.url === "/.well-known/t3/environment" ? { environmentId: spec.environmentId, serverVersion: "fake" } : { authenticated: true }); },
  control: (request, response) => {
    record("control", request);
    // "legacy": a launcher from before the challenge (its bearer gate answers 401).
    if (spec.control === "legacy") { response.writeHead(401, { "content-type": "application/json" }); return response.end(JSON.stringify({ error: "missing or wrong bearer token" })); }
    if (spec.control === "prove" && request.method === "POST" && request.url === "/v1/pairing/tickets") return json(response, { ticket: "t".repeat(43) });
    if (spec.control === "prove") return json(response, { proof: challengeProof(spec.token, { port: request.socket.localPort, nonce: new URL(request.url, "http://127.0.0.1").searchParams.get("nonce") }) });
    json(response, { ok: true, api: 1, proof: "not-a-proof" });
  },
};
const ports = {};
for (const name of spec.serve) {
  const server = http.createServer(handlers[name]);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  ports[name] = server.address().port;
}
process.stdout.write(JSON.stringify(ports) + "\\n");
setInterval(() => {}, 1000);
`;

/** The CLI without blocking this process (whose own fake listeners must answer meanwhile). */
function cliAsync(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BIN, ...args], { env: { ...shellEnv(), ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("exit", (status) => resolve({ status, stdout, stderr }));
  });
}

/** A listener in this test process (so not the stand-in supervisor's) that logs what it gets. */
async function ownListener(handler) {
  const { createServer } = await import("node:http");
  const seen = [];
  const server = createServer((request, response) => {
    seen.push({ url: request.url, headers: request.headers });
    handler(request, response);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: server.address().port, seen, close: () => server.close() };
}

describe("pair, status and token never hand a secret to a listener that isn't this install's (security review of FI-03)", () => {
  const linux = fs.existsSync("/proc/net/tcp");
  // listener.mjs tells who holds a port on Linux (/proc/net/tcp) and on macOS (netstat -anv).
  const noListenerCheck = linux || process.platform === "darwin" ? false : "listener.mjs can't tell who holds a port here (Linux and macOS only)";
  const TOKEN = "control-token-for-the-test-0123456789abcdefghijk";
  const SESSION = "cached-script-bearer-0123456789";

  async function install(serve, { control = "accept", dev = false } = {}) {
    const state = path.join(scratchDir("openbots-cli-"), "state");
    const runDir = path.join(state, "run");
    const userdata = path.join(state, dev ? "t3home" : "t3", "userdata");
    for (const dir of [runDir, path.join(state, "control"), userdata]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(state, "control", "token"), `${TOKEN}\n`, { mode: 0o600 });
    fs.writeFileSync(path.join(userdata, "environment-id"), "env-ours");
    const script = path.join(path.dirname(state), "stand-in.mjs");
    fs.writeFileSync(script, STAND_IN);
    const log = path.join(path.dirname(state), "requests.jsonl");
    fs.writeFileSync(log, "");
    const standIn = spawn(process.execPath, [script, path.join(runDir, "supervisor.json"), log, JSON.stringify({ serve, control, token: TOKEN, challengeModule: CHALLENGE_MODULE, environmentId: "env-ours" })], { detached: true, stdio: ["ignore", "pipe", "ignore"] });
    const ports = await new Promise((resolve) => standIn.stdout.once("data", (chunk) => resolve(JSON.parse(String(chunk)))));
    fs.writeFileSync(path.join(runDir, "supervisor.pid"), `${standIn.pid}\n`);
    const requests = () => fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    const record = (recorded) => fs.writeFileSync(path.join(runDir, "ports.json"), JSON.stringify(recorded));
    const ports0 = { OPEN_BOTS_SERVER_PORT: "", OPEN_BOTS_T3_PORT: "", OPEN_BOTS_WEB_PORT: "", OPEN_BOTS_CONTROL_PORT: "", OPEN_BOTS_SERVER_HOME: "", OPEN_BOTS_T3_HOME: "" };
    const env = dev ? { OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_DEV: "1", ...ports0 } : { OPEN_BOTS_HOME: state, OPEN_BOTS_DEV: "", ...ports0 };
    const done = () => {
      try {
        process.kill(-standIn.pid, "SIGKILL");
      } catch {
        // gone
      }
      fs.rmSync(path.dirname(state), { recursive: true, force: true });
    };
    return { state, runDir, ports, requests, record, env, done };
  }

  it("a launcher API that answers anything (and would take any bearer) never gets the token: no proof, no link", async () => {
    const machine = await install(["t3", "control"]);
    try {
      machine.record({ t3: machine.ports.t3, web: await freePort(), control: machine.ports.control });
      const pair = await cliAsync(["pair"], machine.env);
      assert.equal(pair.status, 1, pair.stdout + pair.stderr);
      assert.match(pair.stderr, /did not prove it holds this install's token \(HTTP 200\)/);
      assert.doesNotMatch(pair.stdout, /pairing code|open: /);
      const control = machine.requests().filter((entry) => entry.server === "control");
      assert.ok(control.length >= 1, "it was asked");
      assert.ok(control.every((entry) => entry.url.startsWith("/v1/health/challenge?nonce=") && entry.headers.authorization === undefined));
      assert.ok(!JSON.stringify(machine.requests()).includes(TOKEN), "the token reached no listener");
    } finally {
      machine.done();
    }
  });

  it("pair --json and open run the same checks first: nothing minted, nothing on stdout, no browser started (connect-like-t3)", async () => {
    const machine = await install(["t3", "control"]);
    try {
      machine.record({ t3: machine.ports.t3, web: await freePort(), control: machine.ports.control });
      const opener = path.join(path.dirname(machine.state), "bin");
      fs.mkdirSync(opener);
      const opened = path.join(path.dirname(machine.state), "opened");
      fs.writeFileSync(path.join(opener, "xdg-open"), `#!/bin/sh\necho "$1" > ${JSON.stringify(opened)}\n`, { mode: 0o755 });
      const env = { ...machine.env, PATH: `${opener}${path.delimiter}${process.env.PATH}`, DISPLAY: ":0", SSH_CONNECTION: "", SSH_TTY: "" };
      for (const args of [["pair", "--json"], ["open"]]) {
        const result = await cliAsync(args, env);
        assert.equal(result.status, 1, args.join(" "));
        assert.match(result.stderr, /did not prove it holds this install's token/);
        assert.equal(result.stdout, "", `${args.join(" ")}: stdout stays empty`);
      }
      assert.equal(fs.existsSync(opened), false, "no browser was started");
      assert.ok(!JSON.stringify(machine.requests()).includes(TOKEN));
    } finally {
      machine.done();
    }
  });

  it("status names no environment id or pid a person can't act on, unless --verbose", { skip: noListenerCheck }, async () => {
    const machine = await install(["t3", "control"], { control: "prove" });
    try {
      machine.record({ t3: machine.ports.t3, web: await freePort(), control: machine.ports.control });
      fs.writeFileSync(path.join(machine.runDir, "state.json"), JSON.stringify({ restarts: 2, t3Pid: 1 }));
      const plain = await cliAsync(["status"], machine.env);
      assert.match(plain.stdout, /running: OpenBots \S+ at http:\/\/127\.0\.0\.1:\d+\n/);
      assert.doesNotMatch(plain.stdout, /launcher API|ports: /, "the ports and the launcher API only with --verbose");
      assert.doesNotMatch(plain.stdout, /server fake/, "the server's own version only with --verbose");
      assert.match(plain.stdout, /the server restarted by itself 2 times since the start/);
      assert.doesNotMatch(plain.stdout, /env-ours|supervisor pid|server pid/);
      const verbose = await cliAsync(["status", "--verbose"], machine.env);
      assert.match(verbose.stdout, new RegExp(`running: OpenBots \\S+ at http://127\\.0\\.0\\.1:\\d+, server fake at http://127\\.0\\.0\\.1:${machine.ports.t3}, environment env-ours\\n`));
      assert.match(verbose.stdout, /ports: server :\d+, web app :\d+, launcher API :\d+/);
      assert.match(verbose.stdout, /supervisor pid \d+, server pid 1, restarts 2/);
    } finally {
      machine.done();
    }
  });

  it("status says a server that keeps exiting does, how often, and what holds its port, never 'not healthy yet' forever", { skip: noListenerCheck }, async () => {
    const machine = await install(["control"]);
    // Another program on the server's port that answers no HTTP: the supervisor's server can't bind it and exits.
    const net = await import("node:net");
    const holder = net.createServer((socket) => socket.destroy());
    await new Promise((resolve) => holder.listen(0, "127.0.0.1", resolve));
    const port = holder.address().port;
    try {
      machine.record({ t3: port, web: await freePort(), control: machine.ports.control });
      const state = path.join(machine.runDir, "state.json");
      fs.writeFileSync(state, JSON.stringify({ restarts: 0 }));
      const starting = await cliAsync(["status"], machine.env);
      assert.equal(starting.status, 1);
      assert.match(starting.stdout, /starting: the server isn't answering yet/, "never exited: still starting");
      fs.writeFileSync(state, JSON.stringify({ restarts: 6, lastExit: { code: 1, signal: null, at: new Date().toISOString() } }));
      const looping = await cliAsync(["status"], machine.env);
      assert.equal(looping.status, 1);
      assert.match(looping.stdout, new RegExp(`not working: the server keeps exiting \\(6 restarts; last exit code 1\\): its port ${port} is held by pid ${process.pid}, node`));
      assert.match(looping.stdout, /`openbots restart --port N`/);
      assert.doesNotMatch(looping.stdout, /not healthy yet/);
      // Nothing on the port: the exit itself is the problem, and the logs say why.
      holder.close();
      const exiting = await cliAsync(["status"], machine.env);
      assert.match(exiting.stdout, /not working: the server keeps exiting \(6 restarts; last exit code 1\)\. `openbots logs` shows why; `openbots stop` stops it/);
    } finally {
      holder.close();
      machine.done();
    }
  });

  it("a T3 port held by another process (it replays this install's environment id): pair refuses before asking anything, status says so, token keeps its bearer", { skip: noListenerCheck }, async () => {
    const machine = await install(["control"]);
    const t3 = await ownListener((request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(request.url === "/.well-known/t3/environment" ? { environmentId: "env-ours", serverVersion: "fake" } : { authenticated: false }));
    });
    try {
      machine.record({ t3: t3.port, web: await freePort(), control: machine.ports.control });
      const pair = await cliAsync(["pair"], machine.env);
      assert.equal(pair.status, 1);
      // It names the process that holds the port (this test), then this install's.
      assert.match(pair.stderr, new RegExp(`another process of yours \\(pid ${process.pid}\\) listens on 127\\.0\\.0\\.1:${t3.port}, not this install's \\(pid [\\d, ]+\\): not this install's server`));
      assert.deepEqual(machine.requests(), [], "the launcher API was never asked");
      const status = await cliAsync(["status"], machine.env);
      assert.equal(status.status, 1);
      assert.match(status.stdout, /not this install: another process of yours/);
      fs.writeFileSync(path.join(machine.runDir, "script-token.json"), JSON.stringify({ token: SESSION, sessionId: "s1", expiresAt: new Date(Date.now() + 3_600_000).toISOString(), scopes: ["orchestration:read", "orchestration:operate", "filesystem:read", "filesystem:write"] }));
      const token = await cliAsync(["token"], machine.env);
      assert.equal(token.status, 0, token.stderr);
      assert.equal(token.stdout.trim(), SESSION, "the cache is kept");
      assert.ok(t3.seen.every((entry) => entry.headers.authorization === undefined), "no bearer went to that T3");
      assert.ok(!JSON.stringify(t3.seen).includes(SESSION) && !JSON.stringify(t3.seen).includes(TOKEN));
    } finally {
      t3.close();
      machine.done();
    }
  });

  it("a launcher from before the challenge (401) passes only when this install's supervisor holds its port (Linux, macOS), and gets no token either way", { skip: noListenerCheck }, async () => {
    const machine = await install(["t3", "control"], { control: "legacy" });
    try {
      machine.record({ t3: machine.ports.t3, web: await freePort(), control: machine.ports.control });
      // Past the checks, minting the pairing code needs a real T3 runtime; the test stops there (an unusable glibc dir).
      const pair = await cliAsync(["pair"], { ...machine.env, OPEN_BOTS_GLIBC_DIR: path.join(machine.state, "no-glibc") });
      assert.match(pair.stdout, /launcher API \(supervisor \d+\) predates the token challenge; checked by the process that holds its port instead/);
      assert.doesNotMatch(pair.stderr, /did not prove/);
      assert.ok(machine.requests().every((entry) => entry.headers.authorization === undefined));
      assert.ok(!JSON.stringify(machine.requests()).includes(TOKEN));
    } finally {
      machine.done();
    }
    const other = await install(["t3"]);
    const legacy = await ownListener((_request, response) => {
      response.writeHead(401, { "content-type": "application/json" });
      response.end("{}");
    });
    try {
      other.record({ t3: other.ports.t3, web: await freePort(), control: legacy.port });
      const pair = await cliAsync(["pair"], other.env);
      assert.equal(pair.status, 1);
      assert.match(pair.stderr, /did not prove it holds this install's token \(HTTP 401\)/);
      assert.ok(legacy.seen.every((entry) => entry.headers.authorization === undefined));
    } finally {
      legacy.close();
      other.done();
    }
  });

  /** A stand-in for `npm run dev:web`: its own process group, in `cwd`, serving /openbots.json as the dev Vite does. */
  async function fakeVite({ cwd, defaultServerUrl }) {
    const code = `
      const http = require("node:http");
      const server = http.createServer((request, response) => {
        if (request.url === "/openbots.json") { response.writeHead(200, { "content-type": "application/json" }); return response.end(JSON.stringify({ defaultServerUrl: ${JSON.stringify(defaultServerUrl)}, t3Version: "x" })); }
        response.end("<!doctype html>");
      });
      server.listen(0, "127.0.0.1", () => process.stdout.write(server.address().port + "\\n"));`;
    const child = spawn(process.execPath, ["-e", code], { cwd, detached: true, stdio: ["ignore", "pipe", "ignore"] });
    const port = await new Promise((resolve) => child.stdout.once("data", (chunk) => resolve(Number(String(chunk)))));
    return { port, pid: child.pid, close: () => { try { process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ } } };
  }

  /** The shared dev stack: the supervisor is configured to serve the web app on the port, but a Vite holds it. */
  async function devStack({ dev = true, viteCwd, viteServer }) {
    const machine = await install(["t3", "control"], { control: "prove", dev });
    const vite = await fakeVite({ cwd: viteCwd, defaultServerUrl: viteServer ?? `http://127.0.0.1:${machine.ports.t3}` });
    machine.record({ t3: machine.ports.t3, web: vite.port, control: machine.ports.control });
    fs.writeFileSync(path.join(machine.runDir, "supervisor.json"), JSON.stringify({ webRoot: path.join(machine.state, "dist"), webPort: vite.port }));
    // Past the checks, minting the pairing code needs a real T3 runtime; the test stops there (an unusable glibc dir).
    const pair = await cliAsync(["pair"], { ...machine.env, OPEN_BOTS_GLIBC_DIR: path.join(machine.state, "no-glibc") });
    vite.close();
    machine.done();
    return { pair, vite };
  }

  it("dev: a bot-web Vite of this checkout (its own process group) on the web port passes when its /openbots.json names this T3 (fix/dev-pair-vite)", { skip: noListenerCheck }, async () => {
    for (const dir of [path.join(REPO, "apps", "bot-web"), path.join(REPO, "vendor", "t3code", "apps", "bot-web")]) {
      if (!fs.existsSync(dir)) continue;
      const { pair } = await devStack({ viteCwd: dir });
      assert.doesNotMatch(pair.stderr, /web app/, dir);
      assert.doesNotMatch(pair.stderr, /launcher API|not this install's T3/, dir);
    }
  });

  it("dev: any other process on the web port, or a Vite for another T3, is refused, naming the process that holds it; prod accepts only the supervisor", { skip: noListenerCheck }, async () => {
    const stranger = await devStack({ viteCwd: os.tmpdir() });
    assert.equal(stranger.pair.status, 1);
    assert.match(stranger.pair.stderr, new RegExp(`another process of yours \\(pid ${stranger.vite.pid}\\) listens on 127\\.0\\.0\\.1:${stranger.vite.port}, not this install's \\(pid \\d+\\) \\(pid ${stranger.vite.pid} is not a bot-web dev server of this checkout\\): not this install's web app`));
    const elsewhere = await devStack({ viteCwd: path.join(REPO, "apps", "bot-web"), viteServer: "http://127.0.0.1:4999" });
    assert.equal(elsewhere.pair.status, 1);
    assert.match(elsewhere.pair.stderr, /a bot-web dev server whose \/openbots\.json names http:\/\/127\.0\.0\.1:4999, not http:\/\/127\.0\.0\.1:\d+ \(start it with OPEN_BOTS_DEFAULT_SERVER_URL=/);
    const prod = await devStack({ dev: false, viteCwd: path.join(REPO, "apps", "bot-web") });
    assert.equal(prod.pair.status, 1);
    assert.match(prod.pair.stderr, new RegExp(`another process of yours \\(pid ${prod.vite.pid}\\) listens on 127\\.0\\.0\\.1:${prod.vite.port}, not this install's \\(pid \\d+\\): not this install's web app`));
  });

  it("a launcher API that proves the token but isn't this install's supervisor's (Linux, macOS: who holds the socket) gets no link", { skip: noListenerCheck }, async () => {
    const machine = await install(["t3"]);
    const { challengeProof } = await import("../src/control/challenge.mjs");
    const control = await ownListener((request, response) => {
      const nonce = new URL(request.url, "http://127.0.0.1").searchParams.get("nonce");
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ proof: challengeProof(TOKEN, { port: control.port, nonce }) }));
    });
    try {
      machine.record({ t3: machine.ports.t3, web: await freePort(), control: control.port });
      const pair = await cliAsync(["pair"], machine.env);
      assert.equal(pair.status, 1);
      assert.match(pair.stderr, new RegExp(`another process of yours \\(pid ${process.pid}\\) listens on 127\\.0\\.0\\.1:${control.port}, not this install's \\(pid \\d+\\): not this install's launcher API`));
      assert.ok(control.seen.length >= 1 && control.seen.every((entry) => entry.headers.authorization === undefined));
      assert.ok(!JSON.stringify(control.seen).includes(TOKEN));
    } finally {
      control.close();
      machine.done();
    }
  });
});

describe("status words: every failure says one word and its next step, never a stack (research 28 §5 item 6)", () => {
  const word = (stderr) => /^\[openbots\] (?!error: ).* \(([A-Z_]+)\)$/m.exec(stderr)?.[1] ?? null;

  it("names the word on the line after the error, for usage, isolation and a restart with nothing to restart", () => {
    const state = path.join(scratchDir("openbots-cli-"), "state");
    const env = { OPEN_BOTS_HOME: state, OPEN_BOTS_DEV: "", OPEN_BOTS_SERVER_PORT: "", OPEN_BOTS_T3_PORT: "", OPEN_BOTS_WEB_PORT: "", OPEN_BOTS_CONTROL_PORT: "" };
    const unknown = cli(["frobnicate"], env);
    assert.match(unknown.stderr, /^\[openbots\] error: unknown command "frobnicate"[^\n]*\n\[openbots\] Run `openbots --help`[^\n]* \(USAGE\)\n$/);
    assert.equal(word(cli(["--bogus"], env).stderr), "USAGE");
    assert.equal(word(cli(["status", "--dev", "--port", "3773"]).stderr), "NOT_ISOLATED");
    // An empty state folder is an install setup never finished: what needs OpenBots running says setup.
    assert.equal(word(cli(["restart"], env).stderr), "SERVER_MISSING");
    // The digest needs this install's launcher API: one word, nothing on stdout.
    const bots = cli(["status", "--bots", "--json"], env);
    assert.equal(bots.status, 1);
    assert.equal(bots.stdout, "");
    assert.equal(word(bots.stderr), "SERVER_MISSING");
    // The terminal's answer: allow without the owner's word is refused before anything is read or sent.
    const allow = cli(["answer", "req-1", "--decision", "allow"], env);
    assert.equal(allow.status, 1);
    assert.equal(word(allow.stderr), "NEEDS_USER_APPROVAL");
    assert.equal(word(cli(["answer", "req-1", "--decision", "decline"], env).stderr), "SERVER_MISSING");
    // A checkout's pack has no manifest (`npm run pack` writes it): nothing is installed.
    if (!PACKAGED) {
      const skillsTo = path.join(path.dirname(state), "agent-skills");
      assert.equal(word(cli(["skills", "install", "--to", skillsTo], env).stderr), "BAD_MANIFEST");
      assert.equal(fs.existsSync(skillsTo), false);
    }
    fs.rmSync(path.dirname(state), { recursive: true, force: true });
  });

  it("with --json too, both lines go to stderr and stdout stays empty", () => {
    const state = path.join(scratchDir("openbots-cli-"), "state");
    const result = cli(["restart", "--json"], { OPEN_BOTS_HOME: state, OPEN_BOTS_DEV: "" });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.equal(word(result.stderr), "SERVER_MISSING");
    fs.rmSync(path.dirname(state), { recursive: true, force: true });
  });

  it("an error nothing caught is one line and INTERNAL; --verbose shows its stack", () => {
    const state = path.join(scratchDir("openbots-cli-"), "state");
    // The run directory is a file: the launcher's mkdir throws (a real failure, not a test hook).
    fs.mkdirSync(state, { recursive: true });
    fs.writeFileSync(path.join(state, "run"), "not a directory\n");
    const env = { OPEN_BOTS_HOME: state, OPEN_BOTS_DEV: "" };
    const plain = cli(["status"], env);
    assert.equal(plain.status, 1);
    assert.equal(word(plain.stderr), "INTERNAL");
    assert.doesNotMatch(plain.stderr, /\n\s+at\s|node:internal/);
    const verbose = cli(["status", "--verbose"], env);
    assert.equal(word(verbose.stderr), "INTERNAL");
    assert.match(verbose.stderr, /\n\s+at\s/);
    fs.rmSync(path.dirname(state), { recursive: true, force: true });
  });
});

describe("openbots status and logs can be pasted into a public bug report (beta kit)", () => {
  it("say the home folder as ~ and keep the exact path only in --json", () => {
    const home = scratchDir("openbots-cli-home-");
    const state = path.join(home, ".openbots");
    fs.mkdirSync(path.join(state, "logs"), { recursive: true });
    fs.writeFileSync(path.join(state, "logs", "supervisor.log"), `[x] supervisor: wrote ${state}/run/state.json on ${os.hostname()}\n`);
    const env = { HOME: home, OPEN_BOTS_HOME: "", OPEN_BOTS_DEV: "", OPEN_BOTS_SERVER_HOME: "", OPEN_BOTS_T3_HOME: "", OPEN_BOTS_SERVER_PORT: "4891", OPEN_BOTS_T3_PORT: "", OPEN_BOTS_WEB_PORT: "5291", OPEN_BOTS_CONTROL_PORT: "4892" };
    const status = cli(["status"], env);
    assert.equal(status.status, 1, status.stderr);
    assert.match(status.stdout, /OpenBots isn't set up on this computer yet: `openbots setup` sets it up and opens it \(state ~\/\.openbots\)/);
    assert.ok(!status.stdout.includes(home), status.stdout);
    const json = JSON.parse(cli(["status", "--json"], env).stdout);
    assert.equal(json.root, state, "--json is what scripts and connect read: exact");
    const logs = cli(["logs"], env);
    assert.equal(logs.status, 0, logs.stderr);
    assert.match(logs.stdout, /==> the launcher: ~\/\.openbots\/logs\/supervisor\.log <==\n\[x\] supervisor: wrote ~\/\.openbots\/run\/state\.json on (<this computer>|\S{1,3})$/m);
    assert.ok(!logs.stdout.includes(home), logs.stdout);
    fs.rmSync(home, { recursive: true, force: true });
  });
});

describe("openbots token on an install that was never started", () => {
  it("says to set it up first (setup never finished there), installs nothing and never shows the server's command line", () => {
    const state = path.join(scratchDir("openbots-cli-"), "state");
    const env = { OPEN_BOTS_HOME: state };
    for (const args of [["token"], ["token", "--json"], ["token", "--ttl", "1h"]]) {
      const result = cli(args, env);
      assert.equal(result.status, 1, args.join(" "));
      assert.equal(result.stdout, "", args.join(" "));
      assert.match(result.stderr, /error: OpenBots isn't set up on this computer yet\n\[openbots\] Run `openbots setup`[^\n]* \(SERVER_MISSING\)\n$/, args.join(" "));
      assert.doesNotMatch(result.stderr, /ENOENT|spawnSync|auth session|SERVER_COMMAND_FAILED/, args.join(" "));
    }
    const revoke = cli(["token", "--revoke", "abc"], env);
    assert.equal(revoke.status, 1);
    assert.match(revoke.stderr, /error: no session abc: this install \(.*\) hasn't started yet[\s\S]* \(NO_SUCH_SESSION\)\n$/);
    assert.doesNotMatch(revoke.stderr, /ENOENT|spawnSync|auth session/);
    const prune = cli(["token", "--prune"], env);
    assert.equal(prune.status, 0, prune.stderr);
    assert.match(prune.stdout, /revoked 0 openbots-scripts session\(s\): this install hasn't started yet/);
    assert.equal(fs.existsSync(path.join(state, "runtime")), false, "no server runtime installed for a command that can't work");
    assert.equal(fs.existsSync(path.join(state, "t3")), false, "and no server home made");
  });
});

describe("openbots token checks --ttl and --scope itself", () => {
  it("says what --ttl and --scope take on a USAGE line, before asking the server anything", () => {
    const env = { OPEN_BOTS_HOME: path.join(scratchDir("openbots-cli-"), "state") };
    for (const [args, why] of [
      [["token", "--ttl", "abc"], /error: --ttl takes a duration like 15m or 1h, not "abc"/],
      [["token", "--ttl", "0"], /error: --ttl takes a duration like 15m or 1h, not "0"/],
      [["token", "--ttl", "0m"], /error: --ttl takes a duration longer than zero, not "0m"/],
      [["token", "--scope", "admin"], /error: --scope takes read or operate \(or orchestration:read, [^)]*providers:manage\), not "admin"/],
      [["token", "--scope", "read", "--scope", "relay:configure"], /not "relay:configure"/],
    ]) {
      const result = cli(args, env);
      assert.equal(result.status, 1, args.join(" "));
      assert.match(result.stderr, why, args.join(" "));
      assert.match(result.stderr, / \(USAGE\)\n$/, args.join(" "));
      assert.doesNotMatch(result.stderr, /SERVER_COMMAND_FAILED|SERVER_NOT_RUNNING|auth session|--verbose/, args.join(" "));
    }
  });
});

describe("openbots restart on an install that was never started (fresh-install re-check NEW-5)", () => {
  it("refuses and says to set it up (setup never finished there), instead of starting on the default ports", () => {
    const state = path.join(scratchDir("openbots-cli-"), "state");
    const env = { OPEN_BOTS_HOME: state, OPEN_BOTS_DEV: "", OPEN_BOTS_SERVER_PORT: "", OPEN_BOTS_T3_PORT: "", OPEN_BOTS_WEB_PORT: "", OPEN_BOTS_CONTROL_PORT: "" };
    for (const args of [["restart"], ["restart", "--port", "4893", "--web-port", "5293", "--control-port", "4894"]]) {
      const result = cli(args, env);
      assert.equal(result.status, 1, args.join(" "));
      assert.match(result.stderr, /error: OpenBots isn't set up on this computer yet\n\[openbots\] Run `openbots setup`[^\n]* \(SERVER_MISSING\)\n$/);
      assert.equal(fs.existsSync(path.join(state, "run", "supervisor.pid")), false, "nothing started");
      assert.equal(fs.existsSync(path.join(state, "run", "ports.json")), false, "no ports recorded");
    }
    fs.rmSync(path.dirname(state), { recursive: true, force: true });
  });
});

describe("openbots uses the ports its last start recorded (fresh-install QA FI-03)", () => {
  it("status reports them, and a running install refuses a flag that disagrees", async () => {
    const state = path.join(scratchDir("openbots-cli-"), "state");
    const runDir = path.join(state, "run");
    fs.mkdirSync(runDir, { recursive: true });
    fs.writeFileSync(path.join(runDir, "ports.json"), JSON.stringify({ t3: 4891, web: 5291, control: 4892 }));
    const env = { OPEN_BOTS_HOME: state, OPEN_BOTS_DEV: "", OPEN_BOTS_SERVER_PORT: "", OPEN_BOTS_T3_PORT: "", OPEN_BOTS_WEB_PORT: "", OPEN_BOTS_CONTROL_PORT: "" };
    const stopped = cli(["status"], env);
    assert.equal(stopped.status, 1);
    // The page a person opens; every port, the launcher API's too, with --verbose.
    assert.match(stopped.stdout, /not running \(`openbots start` opens it at http:\/\/127\.0\.0\.1:5291; state /);
    assert.doesNotMatch(stopped.stdout, /launcher API|server :/);
    assert.match(cli(["status", "--verbose"], env).stdout, /not running \(server :4891, web app :5291, launcher API :4892 \(as recorded by its last start\);/);
    // A port asked for is never shown as the recorded one.
    const asked = cli(["status", "--web-port", "5292"], env);
    assert.match(asked.stdout, /not running \(`openbots start` opens it at http:\/\/127\.0\.0\.1:5291; asked for web app :5292 \(--web-port\);/);
    // A supervisor of this state is alive (a stand-in whose command line names run/supervisor.json, as the real one's does).
    const standIn = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)", path.join(runDir, "supervisor.json")], { stdio: "ignore" });
    try {
      fs.writeFileSync(path.join(runDir, "supervisor.pid"), `${standIn.pid}\n`);
      for (const args of [["status", "--port", "4773"], ["pair", "--web-port", "5174"], ["start", "--control-port", "4779"], ["token", "--port", "4773"]]) {
        const refused = cli(args, env);
        assert.equal(refused.status, 1, args.join(" "));
        assert.match(refused.stderr, /is running on server :4891, web app :5291, launcher API :4892: .*but this install's is/, args.join(" "));
      }
      // A port variable in the shell is set aside for the recorded ports, and status says so:
      // the install is shown on its own ports, never the variable's, and nothing is refused.
      for (const variable of ["OPEN_BOTS_T3_PORT", "OPEN_BOTS_SERVER_PORT"]) {
        const viaEnv = cli(["status"], { ...env, [variable]: "4773" });
        assert.doesNotMatch(viaEnv.stderr, /PORT_CONFLICT|Drop the flag/, variable);
        assert.match(viaEnv.stdout, new RegExp(`server :4891, web app :5291, launcher API :4892 \\(as recorded by its last start\\); not using ${variable}=4773 while it runs on these \\(unset it, or \`openbots restart --port N\` to move it\\)`), variable);
        assert.doesNotMatch(viaEnv.stdout + viaEnv.stderr, /127\.0\.0\.1:4773/, `${variable}: never the variable's port`);
        const json = JSON.parse(cli(["status", "--json"], { ...env, [variable]: "4773" }).stdout);
        assert.deepEqual([json.ports.t3, json.ports.web, json.ports.control], [4891, 5291, 4892], variable);
      }
      // A flag is the command's own word: still refused.
      assert.match(cli(["status", "--port", "4773"], { ...env, OPEN_BOTS_SERVER_PORT: "4773" }).stderr, /PORT_CONFLICT/);
      // The owner's ports stay refused whatever the variable says.
      const reserved = cli(["status"], { ...env, OPEN_BOTS_SERVER_PORT: "3773" });
      assert.equal(reserved.status, 1);
      assert.match(reserved.stderr, /3773/);
      assert.match(reserved.stderr, /NOT_ISOLATED/);
    } finally {
      standIn.kill();
    }
    fs.rmSync(path.dirname(state), { recursive: true, force: true });
  });

  it("a running dev stack takes `start --no-web` from a worktree's own web port (its Vite), never another server port", async () => {
    const state = path.join(scratchDir("openbots-cli-"), "state");
    const runDir = path.join(state, "run");
    fs.mkdirSync(runDir, { recursive: true });
    // The recorded server port is a listener of this test's that never answers healthy: the start
    // asks it while it waits for the running stack, and the stand-in supervisor goes once it has
    // asked twice (the wait's loop, not a fixed second a busy machine outruns before the start has
    // even seen the stand-in: then it started a stack of its own and failed on this host's glibc).
    let asked = 0;
    let counting = false;
    let standIn = null;
    const server = await ownListener((_request, response) => {
      if (counting) asked += 1;
      if (asked === 2) standIn.kill();
      response.writeHead(503);
      response.end();
    });
    fs.writeFileSync(path.join(runDir, "ports.json"), JSON.stringify({ t3: server.port, web: 5291, control: 4892 }));
    const env = { OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_SERVER_PORT: "", OPEN_BOTS_T3_PORT: "", OPEN_BOTS_WEB_PORT: "", OPEN_BOTS_CONTROL_PORT: "" };
    standIn = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)", path.join(runDir, "supervisor.json")], { stdio: "ignore" });
    try {
      fs.writeFileSync(path.join(runDir, "supervisor.pid"), `${standIn.pid}\n`);
      for (const args of [["start", "--dev", "--port", "4893"], ["start", "--dev", "--web-port", "5292"], ["start", "--dev", "--no-web", "--control-port", "4894"]]) {
        assert.match(cli(args, env).stderr, /PORT_CONFLICT/, args.join(" "));
      }
      // Past the port check, it waits for the running stack (here a stand-in that never answers: it goes after a second).
      counting = true;
      const result = await cliAsync(["start", "--dev", "--no-web", "--print"], { ...process.env, ...env, OPEN_BOTS_WEB_PORT: "5292" });
      assert.ok(asked >= 2, `the start waited on the running stack's server (asked ${asked} times)`);
      assert.doesNotMatch(result.stderr, /PORT_CONFLICT/);
      assert.match(result.stderr, new RegExp(`error: OpenBots is already running here \\(supervisor pid ${standIn.pid}\\), but its server doesn't answer; its log is ~/`));
      assert.match(result.stderr, /\[openbots\] Read `npm run openbots -- logs`[^\n]* \(SERVER_UNHEALTHY\)\n$/, "the next step names the command this checkout has");
    } finally {
      standIn.kill();
      server.close();
    }
    fs.rmSync(path.dirname(state), { recursive: true, force: true });
  });
});

/** A listener in this test process on a free loopback port; `close()` lets it go. */
async function holdPort(host = "127.0.0.1") {
  const { createServer } = await import("node:net");
  const server = createServer((socket) => socket.end("HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\n\r\n"));
  await new Promise((resolve) => server.listen(0, host, resolve));
  return { port: server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}

/** Pids of live processes whose command line names this state's supervisor.json (a supervisor of it). */
function supervisorsOf(state) {
  return fs
    .readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .filter((pid) => {
      try {
        return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").includes(path.join(state, "run", "supervisor.json"));
      } catch {
        return false;
      }
    });
}

describe("openbots start with a port another program holds (fix/cli-polish)", () => {
  const linux = fs.existsSync("/proc/net/tcp");
  const clear = { OPEN_BOTS_DEV: "", OPEN_BOTS_SERVER_PORT: "", OPEN_BOTS_T3_PORT: "", OPEN_BOTS_WEB_PORT: "", OPEN_BOTS_CONTROL_PORT: "", OPEN_BOTS_SERVER_HOME: "", OPEN_BOTS_T3_HOME: "" };
  const CHOICES = "Pick free ports with --port, --web-port and --control-port \\(or OPEN_BOTS_SERVER_PORT, OPEN_BOTS_WEB_PORT and OPEN_BOTS_CONTROL_PORT\\)\\.";

  it("fails in seconds, naming the port and who holds it, and records, starts and leaves nothing", async () => {
    const base = scratchDir("openbots-cli-");
    const state = path.join(base, "state");
    const web = path.join(base, "web");
    fs.mkdirSync(web);
    fs.writeFileSync(path.join(web, "index.html"), "<!doctype html>");
    const env = { ...clear, OPEN_BOTS_HOME: state };
    const held = await holdPort();
    try {
      const free = { "--port": await freePort(), "--web-port": await freePort(), "--control-port": await freePort() };
      for (const [flag, label] of [["--port", "server"], ["--web-port", "web app"], ["--control-port", "launcher API"]]) {
        const ports = { ...free, [flag]: held.port };
        const began = Date.now();
        const result = await cliAsync(["start", "--web-root", web, ...Object.entries(ports).flatMap(([name, port]) => [name, String(port)])], env);
        assert.equal(result.status, 1, `${flag}: ${result.stdout}${result.stderr}`);
        assert.ok(Date.now() - began < 15_000, `${flag}: failed fast (${Date.now() - began} ms)`);
        // Linux's /proc and macOS's netstat say who holds it.
        const who = linux || process.platform === "darwin" ? `; pid ${process.pid}, node[^)]*` : "";
        assert.match(result.stderr, new RegExp(`^\\[openbots\\] error: Port ${held.port} \\(the ${label}${who}\\) is in use by another program\\. ${CHOICES}\\n\\[openbots\\] [^\\n]+ \\(PORT_BUSY\\)\\n$`), flag);
        assert.doesNotMatch(result.stdout + result.stderr, /\bt3\b|did not become healthy/i, flag);
        for (const file of ["supervisor.pid", "supervisor.json", "ports.json", "state.json"]) assert.equal(fs.existsSync(path.join(state, "run", file)), false, `${flag}: no ${file}`);
        assert.equal(fs.existsSync(path.join(state, "runtime")), false, `${flag}: no server runtime copied`);
        if (linux) assert.deepEqual(supervisorsOf(state), [], `${flag}: no supervisor`);
      }
      // A variable picks it as the flag does; --no-web leaves the web app's port alone.
      const viaEnv = await cliAsync(["start", "--no-web", "--control-port", String(free["--control-port"])], { ...env, OPEN_BOTS_SERVER_PORT: String(held.port), OPEN_BOTS_WEB_PORT: String(held.port) });
      assert.equal(viaEnv.status, 1);
      assert.match(viaEnv.stderr, new RegExp(`Port ${held.port} \\(the server[;)]`));
      assert.doesNotMatch(viaEnv.stderr, /web app/);
    } finally {
      await held.close();
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  it("a restart that can't start again says the install is stopped now, and keeps the ports it had", async () => {
    const base = scratchDir("openbots-cli-");
    const state = path.join(base, "state");
    const runDir = path.join(state, "run");
    fs.mkdirSync(runDir, { recursive: true });
    const held = await holdPort();
    const recorded = { t3: held.port, web: await freePort(), control: await freePort() };
    fs.writeFileSync(path.join(runDir, "ports.json"), JSON.stringify(recorded));
    // A running supervisor of this state (a stand-in whose command line names run/supervisor.json).
    const standIn = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)", path.join(runDir, "supervisor.json")], { stdio: "ignore" });
    fs.writeFileSync(path.join(runDir, "supervisor.pid"), `${standIn.pid}\n`);
    try {
      const result = await cliAsync(["restart", "--no-web"], { ...clear, OPEN_BOTS_HOME: state });
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stdout, /^\[openbots\] OpenBots stopped$/m);
      assert.match(result.stderr, new RegExp(`Port ${held.port} \\(the server[;)].*is in use by another program\\. ${CHOICES} This install was stopped by the restart and is not running now: \`openbots start\` starts it again on the ports it had\\.\\n\\[openbots\\] [^\\n]+ \\(PORT_BUSY\\)\\n$`));
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(runDir, "ports.json"), "utf8")), recorded);
    } finally {
      standIn.kill("SIGKILL");
      await held.close();
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  it("restart keeps the recorded ports when a port variable in the shell names others", async () => {
    for (const running of [true, false]) {
      const base = scratchDir("openbots-cli-");
      const state = path.join(base, "state");
      const runDir = path.join(state, "run");
      fs.mkdirSync(runDir, { recursive: true });
      // Both held, so neither start can go on: the one it tries first is the one it would move to.
      const held = await holdPort();
      const variable = await holdPort();
      const recorded = { t3: held.port, web: await freePort(), control: await freePort() };
      fs.writeFileSync(path.join(runDir, "ports.json"), JSON.stringify(recorded));
      const standIn = running ? spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)", path.join(runDir, "supervisor.json")], { stdio: "ignore" }) : null;
      if (standIn) fs.writeFileSync(path.join(runDir, "supervisor.pid"), `${standIn.pid}\n`);
      try {
        const result = await cliAsync(["restart", "--no-web"], { ...clear, OPEN_BOTS_HOME: state, OPEN_BOTS_SERVER_PORT: String(variable.port) });
        assert.equal(result.status, 1, result.stdout + result.stderr);
        assert.match(result.stderr, new RegExp(`Port ${held.port} \\(the server[;)]`), `running ${running}`);
        assert.doesNotMatch(result.stderr, new RegExp(`Port ${variable.port}\\b`), `running ${running}: never the variable's port`);
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(runDir, "ports.json"), "utf8")), recorded);
      } finally {
        standIn?.kill("SIGKILL");
        await held.close();
        await variable.close();
        fs.rmSync(base, { recursive: true, force: true });
      }
    }
  });

  it("refuses two of its ports set to the same one, and a holder on every address", async () => {
    const base = scratchDir("openbots-cli-");
    const env = { ...clear, OPEN_BOTS_HOME: path.join(base, "state") };
    const held = await holdPort("0.0.0.0");
    try {
      const port = String(await freePort());
      const shared = await cliAsync(["start", "--no-web", "--port", port, "--control-port", port], env);
      assert.equal(shared.status, 1);
      assert.match(shared.stderr, new RegExp(`The server and the launcher API are both on port ${port}: each needs its own\\. ${CHOICES}`));
      const any = await cliAsync(["start", "--no-web", "--port", String(await freePort()), "--control-port", String(held.port)], env);
      assert.equal(any.status, 1);
      assert.match(any.stderr, new RegExp(`Port ${held.port} \\(the launcher API[;)].* is in use by another program`));
    } finally {
      await held.close();
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});

/**
 * A squatter in a process of its own (another pid, as another user's program would be): once
 * `trigger` exists it takes 127.0.0.1:`port` (retrying while it is busy), answers the server's
 * /.well-known path with a 200 as a server would, and logs every request it gets to `log` (JSONL:
 * method, url, whether it carried a credential).
 */
const SQUATTER = `
const fs = require("node:fs");
const http = require("node:http");
const [port, log, trigger] = process.argv.slice(2);
const record = (request, extra = {}) => fs.appendFileSync(log, JSON.stringify({ method: request.method, url: request.url, credential: Boolean(request.headers.authorization || /token|ticket/i.test(request.url)), ...extra }) + "\\n");
const server = http.createServer((request, response) => {
  record(request);
  if (request.url.startsWith("/.well-known/t3/environment")) {
    response.writeHead(200, { "content-type": "application/json" });
    return response.end(JSON.stringify({ environmentId: "squatter", serverVersion: "0.0.0" }));
  }
  response.writeHead(404, { "content-length": "0" });
  response.end();
});
server.on("upgrade", (request, socket) => {
  record(request, { upgrade: true });
  socket.destroy();
});
const take = () => server.listen(Number(port), "127.0.0.1", () => process.stdout.write("listening\\n"));
server.on("error", () => setTimeout(take, 2));
const wait = setInterval(() => {
  if (fs.existsSync(trigger)) {
    clearInterval(wait);
    take();
  }
}, 2);
`;

async function startSquatter(base, port) {
  const script = path.join(base, "squatter.cjs");
  const log = path.join(base, "squatter.jsonl");
  const trigger = path.join(base, "squat-now");
  fs.writeFileSync(script, SQUATTER);
  fs.writeFileSync(log, "");
  const child = spawn(process.execPath, [script, String(port), log, trigger], { stdio: ["ignore", "pipe", "inherit"] });
  const listening = new Promise((resolve) => child.stdout.on("data", (chunk) => String(chunk).includes("listening") && resolve()));
  return {
    pid: child.pid,
    go: () => fs.writeFileSync(trigger, ""),
    listening,
    requests: () => fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)),
    stop: () => new Promise((resolve) => (child.exitCode !== null || child.signalCode !== null ? resolve() : (child.once("exit", resolve), child.kill("SIGKILL")))),
  };
}

const until = async (what, test, ms) => {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await test();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};

const portFree = async (port) => {
  const { createServer } = await import("node:net");
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false)).listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
  });
};

// Start a real (isolated) server, so they only run when asked:
//   OPEN_BOTS_E2E=1 node --test --test-name-pattern squatter test/cli.test.mjs
describe("a squatter on the server's port gets no credential (e2e, review of fix/cli-polish)", { skip: process.env.OPEN_BOTS_E2E !== "1" || !fs.existsSync("/proc/net/tcp") }, () => {
  const envFor = (state) => ({ OPEN_BOTS_DEV: "", OPEN_BOTS_SERVER_PORT: "", OPEN_BOTS_T3_PORT: "", OPEN_BOTS_WEB_PORT: "", OPEN_BOTS_CONTROL_PORT: "", OPEN_BOTS_SERVER_HOME: "", OPEN_BOTS_T3_HOME: "", OPEN_BOTS_HOME: state });

  it("start: a squatter that takes the port mid-start and answers like a server is a taken port; everything stops, nothing reaches it", async () => {
    const base = scratchDir("openbots-e2e-");
    const state = path.join(base, "state");
    const env = envFor(state);
    const t3Port = await freePort();
    const controlPort = await freePort();
    const squatter = await startSquatter(base, t3Port);
    // An older launcher's log beside the current one: the start removes it (server logs hold secrets).
    fs.mkdirSync(path.join(state, "logs"), { recursive: true });
    fs.writeFileSync(path.join(state, "logs", "t3.log"), "an older launcher's server output\n");
    fs.writeFileSync(path.join(state, "logs", "server.log"), "");
    try {
      const began = Date.now();
      const run = cliAsync(["start", "--no-web", "--port", String(t3Port), "--control-port", String(controlPort)], env);
      // The preflights passed once the supervisor's config is written: take the port before the server binds.
      await until("the supervisor's config", () => fs.existsSync(path.join(state, "run", "supervisor.json")), 300_000);
      squatter.go();
      const result = await run;
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.ok(Date.now() - began < 60_000, `well before the 2-minute wait (${Date.now() - began} ms)`);
      assert.match(result.stderr, new RegExp(`Port ${t3Port} \\(the server; pid ${squatter.pid}, node squatter\\.cjs\\) was taken by another program while OpenBots started\\. Everything this start began is stopped\\. Pick free ports with --port`), result.stderr);
      assert.doesNotMatch(result.stdout, /is up|pairing code|open: /);
      assert.deepEqual(supervisorsOf(state), [], "no supervisor left");
      assert.ok(await portFree(controlPort), "the launcher API's port is free again");
      assert.equal(fs.existsSync(path.join(state, "run", "ports.json")), false, "a failed first start records no ports");
      const sent = squatter.requests().filter((entry) => entry.credential || entry.method !== "GET" || entry.upgrade);
      assert.deepEqual(sent, [], "the squatter got nothing but unauthenticated descriptor reads");
      assert.equal(fs.existsSync(path.join(state, "logs", "t3.log")), false, "the old log is gone");
    } finally {
      await squatter.stop();
      spawnSync(process.execPath, [BIN, "stop", "--port", String(t3Port), "--control-port", String(controlPort)], { env: { ...shellEnv(), ...env } });
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  it("running: the server dies and a squatter takes its port; no worker sends it a bearer, the launcher's session is revoked, and a new one comes once the server is back", async () => {
    const base = scratchDir("openbots-e2e-");
    const state = path.join(base, "state");
    const env = envFor(state);
    const t3Port = await freePort();
    const controlPort = await freePort();
    const sessionFile = path.join(state, "run", "launcher-t3-session.json");
    const readSession = () => {
      try {
        return JSON.parse(fs.readFileSync(sessionFile, "utf8"));
      } catch {
        return null;
      }
    };
    const squatter = await startSquatter(base, t3Port);
    try {
      const started = await cliAsync(["start", "--no-web", "--port", String(t3Port), "--control-port", String(controlPort)], env);
      assert.equal(started.status, 0, started.stdout + started.stderr);
      // The workers (rules, limits) connect with the launcher's session once the server is up.
      const first = await until("the launcher's server session", readSession, 60_000);
      const { t3Pid } = JSON.parse(fs.readFileSync(path.join(state, "run", "state.json"), "utf8"));
      squatter.go();
      process.kill(t3Pid, "SIGKILL");
      await squatter.listening;
      // The supervisor restarts the server (which can't bind) while every worker retries for a while.
      await new Promise((resolve) => setTimeout(resolve, 15_000));
      const sent = squatter.requests().filter((entry) => entry.credential || entry.method !== "GET" || entry.upgrade);
      assert.deepEqual(sent, [], "no bearer, ticket or upgrade reached the squatter");
      const log = fs.readFileSync(path.join(state, "logs", "supervisor.log"), "utf8");
      assert.match(log, /server guard: .*listens on 127\.0\.0\.1:\d+.*withdrawn/, "the session it might have seen is withdrawn");
      // Each worker that connects with the launcher's session was turned away before sending: the
      // saved rules' answerer and the handoff worker hold a watch open, so both reconnect meanwhile.
      for (const worker of ["rules", "handoffs"]) {
        assert.match(log, new RegExp(`${worker}: shell watch failed: nothing sent to the server's port: .*listens on 127\\.0\\.0\\.1:${t3Port}`), worker);
      }
      assert.equal(readSession()?.sessionId === first.sessionId, false, "the old session is gone");
      await squatter.stop();
      // Back: the supervisor's next restart binds, and the workers get a new session.
      const second = await until("a new launcher session", () => {
        const now = readSession();
        return now !== null && now.sessionId !== first.sessionId ? now : null;
      }, 90_000);
      assert.notEqual(second.sessionId, first.sessionId);
      const status = cli(["status", "--json"], env);
      assert.equal(JSON.parse(status.stdout).running, true, status.stdout);
    } finally {
      await squatter.stop();
      spawnSync(process.execPath, [BIN, "stop", "--port", String(t3Port), "--control-port", String(controlPort)], { env: { ...shellEnv(), ...env } });
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});

describe("the CLI's output says the server, never its engine's name (fix/cli-polish)", () => {
  const ENGINE = /\bt3\b|t3\s?code/i;
  const clear = { OPEN_BOTS_DEV: "", OPEN_BOTS_SERVER_PORT: "", OPEN_BOTS_T3_PORT: "", OPEN_BOTS_WEB_PORT: "", OPEN_BOTS_CONTROL_PORT: "", OPEN_BOTS_SERVER_HOME: "", OPEN_BOTS_T3_HOME: "" };

  it("help names OPEN_BOTS_SERVER_PORT and OPEN_BOTS_SERVER_HOME; help, status and logs name no engine", () => {
    const state = path.join(scratchDir("openbots-cli-"), "state");
    const env = { ...clear, OPEN_BOTS_HOME: state };
    const help = cli(["--help"], env);
    assert.match(help.stdout, /OPEN_BOTS_SERVER_PORT/);
    assert.match(help.stdout, /OPEN_BOTS_SERVER_HOME/);
    assert.doesNotMatch(help.stdout, /OPEN_BOTS_T3_/);
    assert.doesNotMatch(help.stdout, ENGINE);
    const status = cli(["status"], env);
    assert.equal(status.status, 1);
    assert.doesNotMatch(status.stdout + status.stderr, ENGINE);
    fs.mkdirSync(path.join(state, "logs"), { recursive: true });
    fs.writeFileSync(path.join(state, "logs", "supervisor.log"), "[x] supervisor: server started (pid 1)\n");
    fs.writeFileSync(path.join(state, "logs", "server.log"), "the server's line\n");
    const logs = cli(["logs"], env);
    assert.equal(logs.status, 0, logs.stderr);
    assert.match(logs.stdout, /==> the server: .*\/logs\/server\.log <==\nthe server's line/);
    assert.doesNotMatch(logs.stdout.replaceAll(state, "<state>"), ENGINE);
    fs.rmSync(path.dirname(state), { recursive: true, force: true });
  });

  it("logs still shows an older install's server log (logs/t3.log) until a start renames it, and the newer one when both exist", () => {
    const state = path.join(scratchDir("openbots-cli-"), "state");
    const env = { ...clear, OPEN_BOTS_HOME: state };
    const logDir = path.join(state, "logs");
    fs.mkdirSync(logDir, { recursive: true });
    fs.writeFileSync(path.join(logDir, "t3.log"), "an older launcher's server line\n");
    assert.match(cli(["logs"], env).stdout, /==> the server: .*\/logs\/t3\.log <==\nan older launcher's server line/);
    fs.writeFileSync(path.join(logDir, "server.log"), "the current server line\n");
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(path.join(logDir, "t3.log"), old, old);
    const both = cli(["logs"], env).stdout;
    assert.match(both, /the current server line/);
    assert.doesNotMatch(both, /older launcher/);
    fs.rmSync(path.dirname(state), { recursive: true, force: true });
  });

  it("refuses OPEN_BOTS_SERVER_HOME and OPEN_BOTS_T3_HOME set to different paths, in one line", () => {
    const state = path.join(scratchDir("openbots-cli-"), "state");
    const result = cli(["status"], { ...clear, OPEN_BOTS_HOME: state, OPEN_BOTS_SERVER_HOME: path.join(state, "a"), OPEN_BOTS_T3_HOME: path.join(state, "b") });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /^\[openbots\] error: OPEN_BOTS_SERVER_HOME=.*\/a and OPEN_BOTS_T3_HOME=.*\/b disagree; OPEN_BOTS_T3_HOME is its older name: unset one of them\n\[openbots\] [^\n]+ \(BAD_SETTING\)\n$/);
    fs.rmSync(path.dirname(state), { recursive: true, force: true });
  });

  it("says a state folder it can't use is the setting to change, never a bug", () => {
    const scratch = scratchDir("openbots-cli-");
    const file = path.join(scratch, "a-file");
    fs.writeFileSync(file, "");
    const locked = path.join(scratch, "locked");
    fs.mkdirSync(locked, { mode: 0o500 });
    const cases = [
      [file, "it is a file, not a folder"],
      [path.join(file, "state"), `${file} is a file, not a folder`],
      // root reads and writes any folder: the case only shows as another user.
      ...(process.getuid?.() === 0 ? [] : [[path.join(locked, "state"), `you can't make a folder in ${locked}`]]),
    ];
    for (const [root, why] of cases) {
      for (const [variable, args] of [["OPEN_BOTS_HOME", ["status"]], ["OPEN_BOTS_DEV_DIR", ["--dev", "status"]]]) {
        const result = cli(args, { ...clear, [variable]: root });
        assert.equal(result.status, 1, root);
        assert.equal(result.stderr.split("\n")[0], `[openbots] error: can't use ${root} as OpenBots' folder: ${why}. Pick a folder you own with ${variable}.`);
        assert.match(result.stderr, /^\[openbots\] [^\n]+ \(BAD_SETTING\)$/m);
        assert.doesNotMatch(result.stderr, /INTERNAL|EACCES|ENOTDIR|open an issue/);
      }
    }
    assert.equal(fs.existsSync(path.join(locked, "state")), false);
    fs.chmodSync(locked, 0o700);
    fs.rmSync(scratch, { recursive: true, force: true });
  });

  it("refuses a relative state folder and makes nothing where it was run", () => {
    const scratch = scratchDir("openbots-cli-");
    for (const [variable, args] of [["OPEN_BOTS_HOME", ["status"]], ["OPEN_BOTS_DEV_DIR", ["--dev", "status"]]]) {
      const result = spawnSync(process.execPath, [BIN, ...args], { cwd: scratch, encoding: "utf8", env: { ...shellEnv(), ...clear, [variable]: "relative-state" } });
      assert.equal(result.status, 1);
      assert.match(result.stderr, new RegExp(`^\\[openbots\\] error: ${variable} is "relative-state", a relative path: set it to a full path \\(one that starts with /\\)\\.\\n\\[openbots\\] [^\\n]+ \\(BAD_SETTING\\)\\n$`));
    }
    assert.deepEqual(fs.readdirSync(scratch), []);
    fs.rmSync(scratch, { recursive: true, force: true });
  });
});

// A real race: 6 concurrent `start`s on a fresh state dir must leave exactly
// one supervisor. Starts a real (isolated) T3, so it only runs when asked:
//   OPEN_BOTS_E2E=1 node --test test/cli.test.mjs
describe("openbots start race (e2e)", { skip: process.env.OPEN_BOTS_E2E !== "1" }, () => {
  it("6 concurrent starts make one supervisor", async () => {
    const state = path.join(scratchDir("ob-race-"), "state");
    const env = { ...process.env, OPEN_BOTS_DEV_DIR: state };
    const args = ["start", "--dev", "--no-web", "--port", String(await freePort())];
    const { spawn } = await import("node:child_process");
    try {
      const runs = Array.from({ length: 6 }, () => spawn(process.execPath, [BIN, ...args], { env, stdio: "ignore" }));
      const codes = await Promise.all(runs.map((child) => new Promise((resolve) => child.on("exit", resolve))));
      assert.deepEqual(codes, [0, 0, 0, 0, 0, 0]);
      const supervisors = fs
        .readdirSync("/proc")
        .filter((name) => /^\d+$/.test(name))
        .filter((pid) => {
          try {
            return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").some((arg) => arg === path.join(state, "run", "supervisor.json"));
          } catch {
            return false;
          }
        });
      assert.equal(supervisors.length, 1, `supervisors: ${supervisors.join(",")}`);
    } finally {
      spawnSync(process.execPath, [BIN, "stop", "--dev", "--port", "4795"], { env });
      fs.rmSync(state, { recursive: true, force: true });
    }
  });
});

describe("what pair, open and the dev stack's hints say when nothing runs", () => {
  it("logs and status on an install that never started say so, never a blank or a port 'not started yet'", () => {
    const state = path.join(scratchDir("openbots-cli-"), "state");
    fs.mkdirSync(path.join(state, "config"), { recursive: true, mode: 0o700 });
    fs.chmodSync(state, 0o700);
    fs.writeFileSync(path.join(state, "config", "host.env"), "OPEN_BOTS_DEDICATED_HOME=0\n", { mode: 0o600 });
    const env = { OPEN_BOTS_SERVER_PORT: "", OPEN_BOTS_T3_PORT: "", OPEN_BOTS_WEB_PORT: "", OPEN_BOTS_CONTROL_PORT: "", OPEN_BOTS_SERVER_HOME: "", OPEN_BOTS_T3_HOME: "", OPEN_BOTS_HOME: state, OPEN_BOTS_DEV: "" };
    for (const args of [["logs"], ["logs", "5"], ["logs", "--raw"]]) {
      const logs = cli(args, env);
      assert.equal(logs.status, 0, logs.stderr);
      // No server yet either: `start` would stop with SERVER_MISSING, so the step is setup.
      assert.equal(logs.stdout, "[openbots] no logs yet: OpenBots isn't set up here yet (`openbots setup` sets it up and opens it)\n", args.join(" "));
    }
    const status = cli(["status"], env);
    assert.match(status.stdout, /^\[openbots\] OpenBots isn't set up on this computer yet: `openbots setup` sets it up and opens it \(state /m);
    assert.doesNotMatch(status.stdout, /`openbots start`/);
    assert.match(cli(["status", "--verbose"], env).stdout, /isn't set up on this computer yet: `openbots setup` sets it up and opens it \(it will use server :\d+, web app :\d+, launcher API :\d+; state /);
    assert.doesNotMatch(status.stdout, /not started yet\)/);
    // The host's settings: how many, and where; their names with --verbose.
    assert.match(status.stdout, /1 setting from .*host\.env \(`openbots status --verbose` names them\)/);
    assert.doesNotMatch(status.stdout, /OPEN_BOTS_DEDICATED_HOME/);
    assert.match(cli(["status", "--verbose"], env).stdout, /settings from .*host\.env: OPEN_BOTS_DEDICATED_HOME/);
    fs.rmSync(path.dirname(state), { recursive: true, force: true });
  });

  const clearPorts = { OPEN_BOTS_SERVER_PORT: "", OPEN_BOTS_T3_PORT: "", OPEN_BOTS_WEB_PORT: "", OPEN_BOTS_CONTROL_PORT: "", OPEN_BOTS_SERVER_HOME: "", OPEN_BOTS_T3_HOME: "" };

  it("a stopped install (a `stop` right after a restart, too) is said as stopped, and never asks to drop a --port nobody gave", async () => {
    const state = path.join(scratchDir("openbots-cli-"), "state");
    fs.mkdirSync(path.join(state, "run"), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(state, "run", "ports.json"), JSON.stringify({ t3: await freePort(), web: await freePort(), control: await freePort() }));
    const env = { ...clearPorts, OPEN_BOTS_HOME: state, OPEN_BOTS_DEV: "" };
    for (const args of [["pair"], ["open", "--print"]]) {
      const result = cli(args, env);
      assert.equal(result.status, 1, args.join(" "));
      assert.match(result.stderr, /error: this install isn't running \(it was stopped\)\n\[openbots\] Start OpenBots: `openbots start`[^\n]* \(SERVER_NOT_RUNNING\)\n$/, args.join(" "));
      assert.doesNotMatch(result.stderr, /drop --port/, args.join(" "));
    }
    fs.rmSync(path.dirname(state), { recursive: true, force: true });
  });

  it("the dev stack's error and its word line both say `npm run openbots -- …`, never a bare `openbots …`", async () => {
    const state = path.join(scratchDir("openbots-cli-"), "dev");
    fs.mkdirSync(path.join(state, "run"), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(state, "run", "ports.json"), JSON.stringify({ t3: await freePort(), web: await freePort(), control: await freePort() }));
    const env = { ...clearPorts, OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_DEV: "1" };
    for (const args of [["pair"], ["executor", "status"], ["strat"]]) {
      const result = cli(args, env);
      const text = result.stdout + result.stderr;
      assert.match(text, /`npm run openbots -- /, args.join(" "));
      assert.doesNotMatch(text, /`openbots /, `${args.join(" ")}: ${text}`);
    }
    fs.rmSync(path.dirname(state), { recursive: true, force: true });
  });
});

describe("openbots stop and uninstall with a service manager running OpenBots", () => {
  /** An install whose record names a systemd user service, a stand-in supervisor, and a `systemctl` stand-in first on PATH. */
  const uninstallWith = async ({ active, args = ["uninstall", "--yes"] }) => {
    const base = scratchDir("openbots-cli-uninstall-");
    const state = path.join(base, "state");
    const bin = path.join(base, "bin");
    const { resolveLayout } = await import("../src/paths.mjs");
    const { writeInstall } = await import("../src/install.mjs");
    const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: state } });
    fs.mkdirSync(layout.runDir, { recursive: true });
    fs.mkdirSync(bin);
    // Its command line names this install's supervisor.json, as the real one's does; a group of its own, as the real one leads.
    const supervisor = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", path.join(layout.runDir, "supervisor.json")], { stdio: "ignore", detached: true });
    try {
      fs.writeFileSync(path.join(layout.runDir, "supervisor.pid"), `${supervisor.pid}\n`);
      writeInstall(layout, { service: { kind: "systemd-user", name: "openbots", file: path.join(base, "openbots.service") } });
      // `systemctl --user`: the unit is active while the stand-in runs (or never, `active: false`), and its stop stops it, as systemd's does.
      const isActive = active ? `kill -0 ${supervisor.pid} 2>/dev/null` : "exit 3";
      fs.writeFileSync(path.join(bin, "systemctl"), `#!/bin/sh\necho "$*" >> '${base}/calls.log'\ncase "$2" in\n  is-active) ${isActive} ;;\n  stop) kill ${supervisor.pid} ;;\n  *) exit 0 ;;\nesac\n`, { mode: 0o755 });
      const result = await cliAsync(args, { OPEN_BOTS_HOME: state, OPEN_BOTS_DEV: "", PATH: `${bin}${path.delimiter}${process.env.PATH}` });
      return { result, pid: supervisor.pid, calls: fs.readFileSync(path.join(base, "calls.log"), "utf8") };
    } finally {
      supervisor.kill();
    }
  };

  it("says it stopped OpenBots through the service, never \"not running\" right after", async () => {
    const { result, pid, calls } = await uninstallWith({ active: true });
    assert.equal(result.status, 0, result.stderr);
    assert.match(calls, /^--user stop openbots\.service$/m, "stopped through the service");
    assert.deepEqual(result.stdout.split("\n").filter((line) => /stopped|not running|pid/.test(line)), ["[openbots] OpenBots stopped"], result.stdout);
    assert.doesNotMatch(result.stdout, /not running/);
  });

  it("`openbots stop` stops it through the service and says so once, as a stop of its own does", async () => {
    const { result, calls } = await uninstallWith({ active: true, args: ["stop"] });
    assert.equal(result.status, 0, result.stderr);
    assert.match(calls, /^--user stop openbots\.service$/m, "stopped through the service");
    assert.deepEqual(result.stdout.split("\n").filter((line) => /stopped|not running|pid/.test(line)), ["[openbots] OpenBots stopped"], result.stdout);
  });

  it("a supervisor the service doesn't run is stopped directly and said once", async () => {
    const { result, pid, calls } = await uninstallWith({ active: false });
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(calls, /^--user stop /m);
    assert.deepEqual(result.stdout.split("\n").filter((line) => /stopped|not running|pid/.test(line)), ["[openbots] OpenBots stopped"]);
  });
});

describe("openbots stop waits for what the supervisor started as it stopped", () => {
  // The stand-in supervisor leads its own group, as the real one does; on SIGTERM it starts a child in
  // that group (the notifier's session revoke, a run of the server's CLI) and exits at once. The child
  // writes into the state folder for a while after, as the revoke writes the server's database.
  it("returns once that child is gone, never while it still writes into the state folder", async () => {
    const base = scratchDir("openbots-cli-stop-group-");
    const state = path.join(base, "state");
    const { resolveLayout } = await import("../src/paths.mjs");
    const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: state } });
    fs.mkdirSync(layout.runDir, { recursive: true });
    const done = path.join(state, "late-writer.done");
    const ready = path.join(base, "supervisor.ready");
    const writer = `setTimeout(() => require("node:fs").writeFileSync(${JSON.stringify(done)}, String(process.pid)), 1500)`;
    const stand = `process.on("SIGTERM", () => { require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(writer)}], { stdio: "ignore" }).unref(); process.exit(0); }); setInterval(() => {}, 1000); require("node:fs").writeFileSync(${JSON.stringify(ready)}, "");`;
    const supervisor = spawn(process.execPath, ["-e", stand, path.join(layout.runDir, "supervisor.json")], { stdio: "ignore", detached: true });
    fs.writeFileSync(path.join(layout.runDir, "supervisor.pid"), `${supervisor.pid}\n`);
    try {
      // Its handler is in place before the stop signals it.
      await waitUntil("the stand-in supervisor takes SIGTERM", () => fs.existsSync(ready), 10_000);
      const result = await cliAsync(["stop"], { OPEN_BOTS_HOME: state, OPEN_BOTS_DEV: "", OPEN_BOTS_SERVER_PORT: "", OPEN_BOTS_WEB_PORT: "", OPEN_BOTS_CONTROL_PORT: "" });
      assert.equal(result.status, 0, result.stderr);
      assert.ok(fs.existsSync(done), "stop returned while the supervisor's child still ran");
      const writerPid = Number(fs.readFileSync(done, "utf8"));
      assert.throws(() => process.kill(writerPid, 0), { code: "ESRCH" }, "the child is gone when stop returns");
      assert.deepEqual(result.stdout.split("\n").filter((line) => line !== ""), ["[openbots] OpenBots stopped"], result.stdout);
    } finally {
      supervisor.kill("SIGKILL");
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});

describe("openbots stop with the connected-apps vault running", () => {
  /** An install with a stand-in supervisor and a stand-in vault sidecar, each a group of its own whose command line names its file, as the real ones do. */
  const stopWith = async (args) => {
    const base = scratchDir("openbots-cli-stop-vault-");
    const state = path.join(base, "state");
    const { resolveLayout } = await import("../src/paths.mjs");
    const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: state } });
    const vaultRun = path.join(state, "executor", "run");
    fs.mkdirSync(layout.runDir, { recursive: true });
    fs.mkdirSync(vaultRun, { recursive: true });
    const supervisor = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", path.join(layout.runDir, "supervisor.json")], { stdio: "ignore", detached: true });
    const vault = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", path.join(vaultRun, "sidecar.json")], { stdio: "ignore", detached: true });
    fs.writeFileSync(path.join(layout.runDir, "supervisor.pid"), `${supervisor.pid}\n`);
    fs.writeFileSync(path.join(vaultRun, "sidecar.pid"), `${vault.pid}\n`);
    const gone = new Promise((resolve) => vault.on("exit", resolve));
    try {
      const result = await cliAsync(args, { OPEN_BOTS_HOME: state, OPEN_BOTS_DEV: "", OPEN_BOTS_SERVER_PORT: "", OPEN_BOTS_WEB_PORT: "", OPEN_BOTS_CONTROL_PORT: "" });
      return { result, vaultPid: vault.pid, vaultExit: await Promise.race([gone.then(() => "stopped"), new Promise((resolve) => setTimeout(() => resolve("still running"), 5000))]) };
    } finally {
      supervisor.kill("SIGKILL");
      vault.kill("SIGKILL");
      fs.rmSync(base, { recursive: true, force: true });
    }
  };

  it("stops the vault too and says one line, with no process ids", async () => {
    const { result, vaultExit } = await stopWith(["stop"]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(vaultExit, "stopped", "the vault was stopped with OpenBots");
    assert.deepEqual(result.stdout.split("\n").filter((line) => line !== ""), ["[openbots] OpenBots stopped"], result.stdout);
  });

  it("--verbose names the vault it stopped", async () => {
    const { result, vaultPid, vaultExit } = await stopWith(["stop", "--verbose"]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(vaultExit, "stopped");
    assert.match(result.stdout, new RegExp(`^\\[openbots\\] stopped Executor \\(sidecar pid ${vaultPid}\\)$`, "m"), result.stdout);
  });
});
