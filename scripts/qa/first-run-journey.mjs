#!/usr/bin/env node
// A newcomer's whole first run, measured: the README's install command typed into a real terminal
// in a throwaway HOME, then the app it produced walked in headless Chrome to the first reply.
// It prints what a person would count: commands, questions, lines, seconds per phase, bytes
// downloaded, screens before the first chat, seconds to the first reply. Run it on two tarballs to
// compare a change the same way on the same machine.
//
//   node scripts/qa/first-run-journey.mjs --tarball T --out DIR --ports 4883,4894,4889 \
//     --executor-port 4896 --stub-port 4897 [--scenario healthy|no-cli|signed-out|codex-only|busy-port|no-tools|ssh] \
//     [--seed-cache] [--rerun] [--keep] [--installer --release-port 4870] [--sealed] [--whole|--phone]
//
// Scenarios (each a fresh HOME):
//   healthy    Claude Code installed and able to answer; a desktop session (the link is opened)
//   no-cli     neither `claude` nor `codex` anywhere
//   signed-out Claude Code installed but never signed in (its model calls, if any, reach the stub)
//   codex-only no `claude`; a stand-in `codex` that answers only `--version` (it signs nothing in)
//   busy-port  another program holds the server's port
//   no-tools   the sandbox tools can't be had (the package's own copy is replaced by a broken one)
//   A setup screen is where a run stops: it records the one button the screen offers and never
//   presses one that installs a program or signs in.
//   ssh        healthy, but over SSH: no browser to open here
// --seed-cache copies this machine's download cache into the throwaway HOME, so nothing large is
// downloaded (the first measured run should go without it once, to see the real download).
// --rerun runs setup a second time on the finished install and measures that too.
// --installer types the README's one line instead of the release file's command:
// `curl -fsSL <release site>/install.sh | sh`, against a copy of the GitHub release site on
// 127.0.0.1:--release-port (release-server.mjs: this tarball under its version, its SHA256SUMS,
// the release list, and install.sh itself), through OPEN_BOTS_RELEASE_TEST_BASE_URL.
//
// --sealed runs all of it in a network and mount namespace of its own (fixtures/offline-namespace.mjs,
// Linux): only loopback, and the person's own agent files covered. Use it wherever this computer has
// a real Claude Code: nothing it starts can reach a model or read a real sign-in. Needs --seed-cache
// (nothing can be downloaded in there); exits 2 where no namespace can be made.
// --whole goes on after the first reply, in the same terminal and the same open page: a second Bot
// by hand, `openbots status`, `stop` (what the page then says), `status`, `start` (the page back by
// itself), and `uninstall`, answered as a person who wants it gone. `summary.whole` has each step's
// seconds, its last line, and the longest wait with nothing said; every command's transcript is kept.
//
// --phone walks the same install on a 390x844 touch screen instead, every press a real touch
// (phoneHand.mjs): pairing to the first reply, a second Bot and its first reply, a file, Settings,
// Tasks, and back. `summary.phone` has each press (where, how big, what was under the finger), each
// layout shift nobody pressed for, and the phone audit of every screen; the pictures are 390 only.
// A press that lands on something else, or a screen the audit has a finding on, fails the run.
//
// --service-default measures what a real install does since setup turns the always-on service on by
// default: OPEN_BOTS_SERVICE_DEFAULT=on with a FAKE service manager first on PATH (fake-systemctl.mjs
// as `systemctl`: it records every call, runs and stops the unit as systemd would, keeps its state
// in files of this run; `loginctl`, `launchctl`, `crontab` and `sudo` are stand-ins too). Never the
// machine's own. The summary's `service` says what was installed, the manager's calls, and that
// `openbots stop` then stays stopped; a check that fails there fails the run.
//
// Safe here: the throwaway HOME holds everything; the ports are the ones given (never 3773/3774,
// never the dev stack's); `crontab`, `sudo`, `systemctl`, `loginctl`, `launchctl` and `xdg-open` are stand-ins
// first on PATH, so no service, package or browser of this machine is touched. No model is called:
// Claude Code talks to a local stub that answers every turn with one line.
import "../lib/privateHome.mjs";

import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { findNativeClaude } from "../lib/nativeClaude.mjs";
import { launchChrome } from "./cdp.mjs";
import { PHONE, phoneHand } from "./phoneHand.mjs";
import { enterOfflineNamespace, insideOfflineNamespace, sealOfflineNamespace } from "./fixtures/offline-namespace.mjs";
import { removeState } from "./removeState.mjs";
import { cacheDir } from "../../apps/openbots/src/compatFetch.mjs";

const { values } = parseArgs({
  options: {
    tarball: { type: "string" },
    out: { type: "string" },
    ports: { type: "string" },
    "executor-port": { type: "string" },
    "stub-port": { type: "string" },
    scenario: { type: "string", default: "healthy" },
    "seed-cache": { type: "boolean", default: false },
    rerun: { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
    claude: { type: "string" },
    installer: { type: "boolean", default: false },
    "release-port": { type: "string" },
    "service-default": { type: "boolean", default: false },
    sealed: { type: "boolean", default: false },
    whole: { type: "boolean", default: false },
    phone: { type: "boolean", default: false },
    "stopped-for": { type: "string", default: "8" },
  },
});
if (values.phone && values.whole) throw new Error("--phone and --whole are two walks: run them one at a time");
if (values.sealed) {
  if (!values["seed-cache"]) throw new Error("--sealed needs --seed-cache: nothing can be downloaded in there");
  const refused = enterOfflineNamespace(import.meta.filename);
  if (refused !== null) {
    process.stdout.write(`SKIP  ${refused.skip}\n`);
    process.exit(2);
  }
  const { covered } = sealOfflineNamespace();
  process.stdout.write(`[journey] sealed: loopback only${covered.length > 0 ? `; covered ${covered.join(", ")}` : ""}\n`);
}
const SCENARIOS = ["healthy", "no-cli", "signed-out", "codex-only", "busy-port", "no-tools", "ssh"];
if (!SCENARIOS.includes(values.scenario)) throw new Error(`--scenario is one of ${SCENARIOS.join(", ")}`);
for (const name of ["tarball", "out", "ports", "executor-port", "stub-port"]) if (!values[name]) throw new Error(`--${name} is required`);
const [serverPort, webPort, controlPort] = values.ports.split(",").map(Number);
const executorPort = Number(values["executor-port"]);
const stubPort = Number(values["stub-port"]);
const releasePort = values.installer ? Number(values["release-port"]) : null;
if (values.installer && !values["release-port"]) throw new Error("--installer needs --release-port");
for (const port of [serverPort, webPort, controlPort, executorPort, stubPort, ...(releasePort === null ? [] : [releasePort])]) {
  if (!Number.isInteger(port) || [3773, 3774, 4773, 4779, 5174, 4312].includes(port)) throw new Error(`refusing port ${port}: pick private ports`);
}
const scenario = values.scenario;
const tarball = path.resolve(values.tarball);
const out = path.resolve(values.out);
fs.mkdirSync(path.join(out, "screens"), { recursive: true });
const say = (line) => process.stdout.write(`[journey] ${line}\n`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- the throwaway machine ---------------------------------------------------------------------
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "obj-"));
const home = path.join(scratch, "home");
const downloads = path.join(home, "Downloads");
const stubBin = path.join(scratch, "bin");
const opened = path.join(scratch, "opened-url");
const crontabFile = path.join(scratch, "crontab");
fs.mkdirSync(downloads, { recursive: true });
fs.mkdirSync(stubBin, { recursive: true });
fs.copyFileSync(tarball, path.join(downloads, path.basename(tarball)));
const standIn = (name, body) => fs.writeFileSync(path.join(stubBin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
// The crontab of this run only (a file), with crontab(1)'s answers.
standIn("crontab", `f=${JSON.stringify(crontabFile)}\ncase "$1" in\n  -l) if [ -f "$f" ]; then cat "$f"; else echo "no crontab for $(id -un)" >&2; exit 1; fi ;;\n  -r) rm -f "$f" ;;\n  -) cat > "$f" ;;\n  *) exit 2 ;;\nesac`);
for (const name of ["sudo", "systemctl", "loginctl", "launchctl"]) standIn(name, `echo "${name}: not available in this run" >&2\nexit 1`);
// --service-default: a service manager of this run's own (fake-systemctl.mjs): it records every
// call, runs the unit's ExecStart on `start` and ends that one process on `stop`, as systemd would,
// and never restarts a unit that exits. Its state is files in <scratch>/manager.
const managerDir = path.join(scratch, "manager");
const managerCalls = path.join(managerDir, "calls.log");
if (values["service-default"]) {
  fs.mkdirSync(managerDir, { recursive: true });
  const record = (name) => `echo "${name} $*" >> ${JSON.stringify(managerCalls)}`;
  standIn("systemctl", `FAKE_SYSTEMD_DIR=${JSON.stringify(managerDir)} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(import.meta.dirname, "fake-systemctl.mjs"))} "$@"`);
  // Lingering is on already, as on a machine whose owner turned it on once: no sudo is needed.
  standIn("loginctl", [record("loginctl"), 'case "$1" in', "  show-user) echo Linger=yes ;;", "  enable-linger) ;;", '  *) echo "loginctl: $1 is not part of this run" >&2; exit 1 ;;', "esac"].join("\n"));
  standIn("launchctl", [record("launchctl"), 'echo "launchctl: not available in this run" >&2', "exit 1"].join("\n"));
  standIn("sudo", [record("sudo"), 'echo "sudo: not available in this run" >&2', "exit 1"].join("\n"));
}
// A desktop's "open this link": the link is kept for the headless browser instead.
standIn("xdg-open", `printf '%s' "$1" > ${JSON.stringify(opened)}`);
const withClaude = !["no-cli", "codex-only"].includes(scenario);
const signedIn = withClaude && scenario !== "signed-out";
if (scenario === "codex-only") standIn("codex", 'if [ "$1" = "--version" ]; then echo "codex-cli 0.175.0"; exit 0; fi\necho "codex: not signed in (a stand-in of this run)" >&2\nexit 1');
if (withClaude) {
  const native = findNativeClaude(values.claude);
  if (!native.path) throw new Error(`this scenario needs a native Claude Code binary: ${native.error}`);
  fs.symlinkSync(native.path, path.join(stubBin, "claude"));
  say(`Claude Code ${native.version} stands in for the newcomer's own (its model is a local stub)`);
}
if (values["seed-cache"]) {
  const real = cacheDir();
  const cache = path.join(home, ".cache", "openbots");
  fs.mkdirSync(cache, { recursive: true, mode: 0o700 });
  fs.chmodSync(path.join(home, ".cache"), 0o700);
  for (const dir of ["server", "debs", "patchelf", "executor"]) if (fs.existsSync(path.join(real, dir))) fs.cpSync(path.join(real, dir), path.join(cache, dir), { recursive: true });
}
const desktop = scenario !== "ssh";
const env = {
  HOME: home,
  USER: os.userInfo().username,
  LOGNAME: os.userInfo().username,
  SHELL: "/bin/bash",
  TERM: "xterm-256color",
  LANG: "C.UTF-8",
  PATH: [stubBin, path.join(home, ".local", "bin"), path.dirname(process.execPath), "/usr/bin", "/bin"].join(":"),
  ...(desktop ? { DISPLAY: ":0" } : { SSH_CONNECTION: "192.0.2.1 50000 192.0.2.2 22", SSH_TTY: "/dev/pts/0" }),
  OPEN_BOTS_SERVER_PORT: String(serverPort),
  OPEN_BOTS_WEB_PORT: String(webPort),
  OPEN_BOTS_CONTROL_PORT: String(controlPort),
  // Only with the fake manager above first on PATH (service.mjs defaultServiceRefusal).
  ...(values["service-default"] ? { OPEN_BOTS_SERVICE_DEFAULT: "on" } : {}),
  // The newcomer's Claude Code, pointed at the stub: every Bot session starts with these.
  ...(withClaude
    ? {
        OPEN_BOTS_PROVIDER_ENV: [
          // Signed out: no key and Anthropic's own address (a custom one counts as signed in to the
          // server's probe), so Claude Code says what it says to a person who never signed in.
          ...(signedIn ? [`ANTHROPIC_BASE_URL=http://127.0.0.1:${stubPort}`, "ANTHROPIC_API_KEY=sk-ant-first-run-journey-not-a-key"] : []),
          "CLAUDE_CODE_USE_BEDROCK=0",
          "CLAUDE_CODE_USE_VERTEX=0",
          "CLAUDE_CODE_MAX_RETRIES=0",
          "DISABLE_TELEMETRY=1",
          "DISABLE_AUTOUPDATER=1",
          "DISABLE_ERROR_REPORTING=1",
          "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1",
        ].join(","),
      }
    : {}),
};

// ---- the stub model ----------------------------------------------------------------------------
const REPLY = "Here's a first pass. Tell me what to change and I'll keep going.";
let modelRequests = 0;
const stub = http.createServer((req, res) => {
  req.on("data", () => {});
  req.on("end", () => {
    if (!(req.url ?? "").startsWith("/v1/messages") || (req.url ?? "").includes("count_tokens")) {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 10 }));
      return;
    }
    modelRequests += 1;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const usage = { input_tokens: 10, output_tokens: 12, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
    send("message_start", { type: "message_start", message: { id: `msg_journey_${modelRequests}`, type: "message", role: "assistant", model: "claude-stub", content: [], stop_reason: null, stop_sequence: null, usage } });
    send("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
    send("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: REPLY } });
    send("content_block_stop", { type: "content_block_stop", index: 0 });
    send("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 12 } });
    send("message_stop", { type: "message_stop" });
    res.end();
  });
});
await new Promise((resolve, reject) => stub.once("error", reject).listen(stubPort, "127.0.0.1", resolve));

// ---- the release site (--installer) ------------------------------------------------------------
// A copy of the GitHub release this tarball would be, and install.sh as raw.githubusercontent.com
// serves it, on 127.0.0.1. Stopped by its own pid at the end.
let releaseSite = null;
if (values.installer) {
  const crypto = await import("node:crypto");
  const version = /^openbots-(.+)\.tgz$/.exec(path.basename(tarball))?.[1];
  if (!version) throw new Error("--installer needs a tarball named openbots-<version>.tgz");
  const site = path.join(scratch, "site");
  const dir = path.join(site, "download", `v${version}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(tarball, path.join(dir, path.basename(tarball)));
  fs.writeFileSync(path.join(dir, "SHA256SUMS"), `${crypto.createHash("sha256").update(fs.readFileSync(tarball)).digest("hex")}  ${path.basename(tarball)}\n`);
  // install.sh rides as a release file too (the release attaches it): fetched from there here.
  fs.copyFileSync(path.join(import.meta.dirname, "..", "..", "install.sh"), path.join(dir, "install.sh"));
  fs.writeFileSync(path.join(site, "latest.json"), "{}\n"); // GitHub's answer while there is no stable release
  fs.writeFileSync(path.join(site, "releases.json"), `${JSON.stringify([{ url: "https://api.github.com/repos/hrishikeshmane/open-bots/releases/1", tag_name: `v${version}`, draft: false, prerelease: version.includes("-") }])}\n`);
  const child = spawn(process.execPath, [path.join(import.meta.dirname, "release-server.mjs"), "--dir", site, "--port", String(releasePort)], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((resolve, reject) => {
    child.stdout.once("data", resolve);
    child.once("exit", (code) => reject(new Error(`the release site exited ${code}`)));
  });
  releaseSite = { child, site, version, base: `http://127.0.0.1:${releasePort}` };
  env.OPEN_BOTS_RELEASE_TEST_BASE_URL = releaseSite.base;
  say(`release site on ${releaseSite.base} (v${version})`);
}

// ---- a terminal a person types into -------------------------------------------------------------
const strip = (text) => text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\x1b\][^\x07]*\x07/g, "");
/**
 * Runs `command` in a pseudo-terminal (so the launcher sees a person), answering every [Y/n] with
 * Enter (its default) unless `answers` has a pattern for it. `{ lines: [{ t, text }], questions,
 * status, seconds }`; `t` is seconds since the command was typed.
 */
function typeCommand(command, { cwd, answers = [] }) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn("script", ["-qfec", command, "/dev/null"], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    const lines = [];
    const questions = [];
    let partial = "";
    let answeredAt = -1;
    let seen = 0;
    const at = () => Math.round((Date.now() - t0) / 100) / 10;
    // The longest wait in which the terminal showed nothing new, and the last words before it.
    const quiet = { seconds: 0, after: "" };
    let spokeAt = t0;
    const hush = () => {
      const seconds = Math.round((Date.now() - spokeAt) / 100) / 10;
      if (seconds > quiet.seconds) Object.assign(quiet, { seconds, after: (partial.split("\r").pop().trim() || lines.findLast((line) => line.text.trim() !== "")?.text.trim()) ?? "(nothing yet)" });
      spokeAt = Date.now();
    };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      seen += chunk.length;
      hush();
      partial += strip(chunk).replaceAll("\r\n", "\n");
      // A progress line redrawn in place counts once: only what follows the last carriage return stays.
      const parts = partial.split("\n");
      partial = parts.pop();
      for (const part of parts) lines.push({ t: at(), text: part.split("\r").pop() });
      const waiting = partial.split("\r").pop();
      if (/\[(Y\/n|y\/N)\]\s*$/.test(waiting) && answeredAt !== lines.length) {
        answeredAt = lines.length;
        const before = [];
        for (let index = lines.length - 1; index >= 0 && lines[index].text.trim() !== "" && before.length < 3; index -= 1) before.unshift(lines[index].text.trim());
        const question = [...before.filter((text) => !/^[✓!-] /.test(text)), waiting.trim()].join(" ");
        const override = answers.find(([pattern]) => pattern.test(question));
        const answer = override ? override[1] : "";
        questions.push({ t: at(), question, answer: answer === "" ? "(Enter: the default)" : answer });
        child.stdin.write(`${answer}\n`);
      }
    });
    child.stderr.on("data", () => {});
    const timer = setTimeout(() => child.kill("SIGKILL"), 20 * 60_000);
    child.on("close", (status) => {
      clearTimeout(timer);
      hush();
      if (partial.trim() !== "") lines.push({ t: at(), text: partial.split("\r").pop() });
      resolve({ lines, questions, status, seconds: at(), rawBytes: seen, quiet });
    });
  });
}
const dirBytes = (dir) => {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) total += dirBytes(file);
      else if (entry.isFile()) total += fs.statSync(file).size;
    }
  } catch {
    // not there
  }
  return total;
};
const cacheBytes = () => Object.fromEntries(["server", "debs", "patchelf", "executor"].map((dir) => [dir, dirBytes(path.join(home, ".cache", "openbots", dir))]));

// ---- the app, walked -----------------------------------------------------------------------------
const STATE = `(() => {
  const has = (id) => !!document.querySelector('[data-testid=' + id + ']');
  const composer = document.querySelector('[data-testid=composer-input]');
  const screen = has('connect-browser') ? 'connect-browser' : has('setup-wizard') ? 'setup' : has('setup-checking') ? 'checking' : has('chat-feed') ? 'chat' : has('home') ? 'home' : location.pathname.startsWith('/pair') ? 'pairing' : has('app-shell') ? 'shell' : 'blank';
  return {
    screen,
    path: location.pathname,
    bubbles: [...document.querySelectorAll('[data-testid=first-run], [data-testid=first-run-bring-in]')].map((el) => el.dataset.bubble).join(','),
    field: !!document.querySelector('[data-testid=first-run-field]'),
    choices: document.querySelectorAll('[data-testid=first-run-job]').length,
    composer: !!composer && !composer.disabled,
    sent: document.querySelectorAll('[data-testid=user-message]').length,
    replies: document.querySelectorAll('[data-testid=assistant-message]').length,
    heading: (document.querySelector('h1, h2')?.innerText ?? '').slice(0, 80),
    // The one thing a setup screen offers (its primary button), or a command it tells the person to copy.
    action: (document.querySelector('[data-testid=connect-claude-start], [data-testid=connect-claude-retry], [data-testid=setup-fix] button, [data-testid=setup-fix]')?.innerText ?? '').split('\\n')[0].slice(0, 60),
    command: (document.querySelector('[data-testid=setup-wizard] code, [data-testid=setup-wizard] pre')?.innerText ?? '').slice(0, 80),
  };
})()`;
const VIEWS = [
  ["1440-light", 1440, 900, false],
  ["1440-dark", 1440, 900, true],
  ["390-light", 390, 844, false],
  ["390-dark", 390, 844, true],
].filter(([, width]) => !values.phone || width === PHONE.width);
async function walk(link, then = async () => {}) {
  // Root of its own namespace (--sealed): Chrome's sandbox can't start there, and the namespace is the bound.
  const chrome = await launchChrome(insideOfflineNamespace() ? { args: ["--no-sandbox"] } : {});
  const walked = { screens: [], questions: [], secondsToChat: null, secondsToComposer: null, secondsToReply: null, consoleErrors: [], end: null };
  try {
    const page = await chrome.newPage(values.phone ? PHONE : { width: 1440, height: 900 });
    const hand = values.phone ? await phoneHand(page) : null;
    if (hand) summary.phone = { taps: hand.taps, jumps: hand.jumps, screens: hand.screens };
    let paused = 0;
    const t0 = Date.now();
    const at = () => Math.round((Date.now() - t0 - paused) / 100) / 10;
    const view = async ([, width, height, dark]) => {
      await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: width < 768 ? 2 : 1, mobile: width < 768 });
      await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
    };
    /** Every view of the screen as it is now; the clock stops meanwhile. */
    const shoot = async (label) => {
      const began = Date.now();
      const index = String(walked.screens.length + 1).padStart(2, "0");
      for (const each of VIEWS) {
        await view(each);
        await sleep(450);
        await page.screenshot(path.join(out, "screens", `${index}-${label}-${each[0]}.png`));
      }
      await view(VIEWS[0]);
      await sleep(250);
      await hand?.look(label);
      paused += Date.now() - began;
    };
    const key = async (name) => {
      for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: name, code: name, ...(name === "Enter" ? { windowsVirtualKeyCode: 13, text: type === "keyDown" ? "\r" : undefined } : {}) });
    };
    const typeInto = async (selector, text) => {
      await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
      await page.send("Input.insertText", { text });
    };
    await page.goto(link, { wait: false });
    let last = "";
    let stableSince = Date.now();
    let acted = "";
    const deadline = Date.now() + 150_000;
    while (Date.now() < deadline) {
      let state;
      try {
        state = await page.evaluate(STATE);
      } catch {
        await sleep(200);
        continue;
      }
      const signature = `${state.screen}|${state.bubbles}|${state.field}|${state.choices}|${state.sent}|${state.replies}`;
      if (signature !== last) {
        last = signature;
        stableSince = Date.now();
        if (state.screen === "chat" && walked.secondsToChat === null) walked.secondsToChat = at();
        if (state.screen === "chat" && state.composer && walked.secondsToComposer === null) walked.secondsToComposer = at();
      }
      // A screen is recorded once it has stood still for a moment (motion settled).
      const label = `${state.screen}${state.bubbles ? `-${state.bubbles.split(",").at(-1)}` : ""}${state.sent ? "-sent" : ""}${state.replies ? "-reply" : ""}`;
      const settled = Date.now() - stableSince > 900;
      if (settled && walked.screens.at(-1)?.signature !== signature && !["blank", "pairing", "shell"].includes(state.screen)) {
        walked.screens.push({ t: at(), label, signature, ...state });
        await shoot(label);
        stableSince = Date.now() - 900;
      }
      if (state.replies > 0 && walked.secondsToReply === null) walked.secondsToReply = at();
      if (state.replies > 0 && walked.screens.at(-1)?.signature === signature) {
        walked.end = "reply";
        break;
      }
      // What a person does next, once the screen stands still: answer what is asked, else pick or type.
      if (settled && acted !== signature && state.screen === "chat" && state.sent === 0) {
        acted = signature;
        if (state.field) {
          // The question is the bubble that holds the field; a person gives their name, and keeps the Bot's.
          const asked = await page.evaluate(`document.querySelector('[data-testid=first-run-field]').closest('[data-testid=first-run]')?.innerText.split('\\n')[0] ?? ''`);
          walked.questions.push({ t: at(), question: asked });
          if (hand) await hand.type("[data-testid=first-run-field]", asked, /call you/.test(asked) ? "Sam" : "");
          else if (/call you/.test(asked)) await typeInto("[data-testid=first-run-field]", "Sam");
          else await page.evaluate(`document.querySelector('[data-testid=first-run-field]').focus()`);
          await key("Enter");
          await hand?.keyboardAway();
        } else if (state.choices > 0) {
          // One tap on a starter job that needs nothing connected first.
          const job = "[data-testid=first-run-job]:not([data-job=inbox]):not([data-job=today]):not([data-job=other])";
          if (hand) await hand.tap(job, "a starter job");
          else await page.click(job);
        } else if (state.composer && hand) {
          await hand.type("[data-testid=composer-input]", "the message box", "What can you help me with first?");
          await hand.tap("[data-testid=composer-send]", "Send");
          await hand.keyboardAway();
        } else if (state.composer) {
          await typeInto("[data-testid=composer-input]", "What can you help me with first?");
          await key("Enter");
        }
      }
      // A setup screen that stood still: what it offers is where this run stops (it never presses a
      // button that installs a program or signs in). No button at all is a dead end.
      if (Date.now() - stableSince > 12_000 && state.screen !== "chat") {
        walked.end = state.action ? `needs you: one button, "${state.action}"` : `dead end on ${state.screen}${state.heading ? ` ("${state.heading}")` : ""}${state.command ? `: a command to copy into a terminal (${state.command})` : ": nothing to press"}`;
        break;
      }
      if (Date.now() - stableSince > 60_000) {
        walked.end = `no reply within a minute on ${state.screen}`;
        break;
      }
      await sleep(150);
    }
    walked.end ??= "timed out";
    walked.screenText = (await page.evaluate("document.body.innerText").catch(() => "")).slice(0, 3000);
    walked.consoleErrors = page.consoleErrors.slice(0, 20);
    if (walked.end === "reply") await then({ page, shoot, typeInto, key, hand });
  } finally {
    await chrome.close();
  }
  return walked;
}

/** `openbots …` typed in the terminal after the first run; its transcript, its time and its longest silence. */
async function typedAfter(label, args, answers = []) {
  const typed = await typeCommand(`openbots ${args}`, { cwd: home, answers });
  const text = typed.lines.map((line) => `${String(line.t).padStart(6)}s  ${line.text}`).join("\n").replace(/(http\S+?\/pair)\S*/g, "$1…").replace(/(pairing code[^:]*: )\S+/g, "$1…");
  fs.writeFileSync(path.join(out, `transcript-${label}.txt`), `$ openbots ${args}\n${text}\n`);
  const row = { command: `openbots ${args}`, status: typed.status, seconds: typed.seconds, quiet: typed.quiet, questions: typed.questions, last: typed.lines.findLast((line) => line.text.trim() !== "")?.text.trim().replace(/(http\S+?\/pair)\S*/g, "$1…") ?? "" };
  say(`$ ${row.command}: exit ${row.status}, ${row.seconds} s, longest silence ${row.quiet.seconds} s`);
  return row;
}
/** The rest of a person's first day (--whole), in the page that has the first reply and the terminal. */
async function restOfTheDay({ page, shoot, typeInto }) {
  const whole = (summary.whole = {});
  const said = () => page.evaluate("document.body.innerText").catch(() => "");
  const timed = async (label, ready, seconds = 60) => {
    const t0 = Date.now();
    while (Date.now() - t0 < seconds * 1000) {
      if (await page.evaluate(ready).catch(() => false)) break;
      await sleep(50);
    }
    const row = { label, seconds: Math.round((Date.now() - t0) / 100) / 10, ready: Boolean(await page.evaluate(ready).catch(() => false)), says: (await said()).replace(/\s*\n\s*/g, " | ").slice(0, 1500) };
    await shoot(label);
    return row;
  };
  const composer = "(() => { const box = document.querySelector('[data-testid=composer-input]'); return !!box && !box.disabled; })()";
  // A Bot of their own: New Bot in the sidebar, Start blank, a name, Create.
  await page.click("[data-testid=toolbar-new-bot]");
  whole.newBot = await timed("new-bot", "!!document.querySelector('[data-testid=new-bot]')", 15);
  await page.click("[data-testid=template-blank]");
  await page.waitFor("[data-testid=bot-name]");
  await typeInto("[data-testid=bot-name]", "Scout");
  whole.newBotForm = await timed("new-bot-form", "true", 5);
  await page.evaluate("document.querySelector('[data-testid=new-bot-form]').requestSubmit(), 'noop'");
  whole.newBotChat = await timed("new-bot-chat", `!document.querySelector('[data-testid=new-bot-form]') && ${composer}`, 30);
  whole.status = await typedAfter("status", "status");
  whole.stop = await typedAfter("stop", "stop");
  whole.pageStopped = await timed("page-stopped", "/openbots start/.test(document.body.innerText)", 30);
  whole.statusStopped = await typedAfter("status-stopped", "status");
  // Stopped long enough that the open page's own retries have slowed down, as over a coffee.
  await sleep(Number(values["stopped-for"]) * 1000);
  // What the open page's setup row says from now on, each change with its time: a browser that was
  // connected before the stop must never be told to connect again.
  await page.evaluate("(() => { const t0 = Date.now(); let last = null; window.__rows = []; setInterval(() => { const said = document.querySelector('[data-testid=roster-readiness]')?.innerText ?? ''; if (said !== last) window.__rows.push([Date.now() - t0, (last = said)]); }, 50); return 'watching'; })()");
  whole.start = await typedAfter("start", "start");
  whole.pageBack = await timed("page-back", `!/openbots start/.test(document.body.innerText) && ${composer}`);
  await sleep(25_000);
  whole.setupRowAfterStart = await page.evaluate("window.__rows");
  whole.checks = { "the open page never says to set up again after a stop and a start": whole.setupRowAfterStart.every(([, said]) => said === "") };
  for (const [name, ok] of Object.entries(whole.checks)) {
    say(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${JSON.stringify(whole.setupRowAfterStart)}`}`);
    if (!ok) failed = true;
  }
  whole.uninstall = await typedAfter("uninstall", "uninstall", [[/./, "y"]]);
  whole.leftAfterUninstall = fs.existsSync(home) ? fs.readdirSync(home).filter((name) => fs.existsSync(path.join(home, name))) : [];
}
/** The rest of the phone's road (--phone), all by touch: a Bot, its first reply, a file, Settings, Tasks, back. */
async function restByThumb({ page, shoot, hand }) {
  const replies = () => page.evaluate("document.querySelectorAll('[data-testid=assistant-message]').length");
  const answered = async (before, label) => {
    const deadline = Date.now() + 60_000;
    while ((await replies()) <= before) {
      if (Date.now() > deadline) throw new Error(`no reply after ${label}`);
      await sleep(150);
    }
    await sleep(900);
    await shoot(label);
  };
  await hand.tap("[data-testid=chat-back]", "Back, from the first chat");
  await page.waitFor("[data-testid=home-bar]");
  await shoot("home");
  await hand.tap("[data-testid=toolbar-new-bot]", "New Bot");
  await page.waitFor("[data-testid=new-bot]");
  await shoot("new-bot");
  await hand.tap("[data-testid=template-blank]", "Start blank");
  await page.waitFor("[data-testid=bot-name]");
  await shoot("new-bot-form");
  await hand.type("[data-testid=bot-name]", "the Bot's name", "Scout");
  await hand.keyboardAway();
  await hand.tap("[data-testid=create-bot]", "Create");
  await page.waitFor("body:not(:has([data-testid=new-bot-form])) [data-testid=composer-input]:not(:disabled)");
  await sleep(1500);
  await shoot("new-bot-chat");
  let before = await replies();
  await hand.type("[data-testid=composer-input]", "the new Bot's message box", "Hello, what do you do?");
  await hand.tap("[data-testid=composer-send]", "Send, to the new Bot");
  await hand.keyboardAway();
  await answered(before, "new-bot-reply");
  // A file: the paperclip opens the phone's own picker, which hands the file back.
  const file = path.join(home, "shopping list.txt");
  fs.writeFileSync(file, "milk\nbread\n");
  await page.send("Page.setInterceptFileChooserDialog", { enabled: true });
  const picker = new Promise((resolve, reject) => {
    const off = page.on((message) => {
      if (message.method !== "Page.fileChooserOpened") return;
      off();
      resolve(message.params.backendNodeId);
    });
    setTimeout(() => reject(new Error("Attach opened no file picker")), 15_000).unref();
  });
  picker.catch(() => {});
  await hand.tap("[data-testid=composer-attach]", "Attach");
  await page.send("DOM.setFileInputFiles", { files: [file], backendNodeId: await picker });
  await page.waitFor("[data-testid=composer-attachments]");
  await sleep(900);
  await shoot("file-attached");
  before = await replies();
  await hand.type("[data-testid=composer-input]", "the message box, with a file", "Read this for me.");
  await hand.tap("[data-testid=composer-send]", "Send, with a file");
  await hand.keyboardAway();
  await answered(before, "file-reply");
  await hand.tap("[data-testid=chat-back]", "Back, from the new Bot");
  await page.waitFor("[data-testid=home-bar]");
  await hand.tap("[data-testid=account-sheet-button]", "Account");
  await page.waitFor("[data-testid=account-settings]");
  await shoot("account");
  await hand.tap("[data-testid=account-settings]", "Settings");
  await page.waitFor("[data-testid=settings-chips]");
  await sleep(700);
  await shoot("settings");
  for (const [index, name] of [[2, "the second Settings page"], ["last", "the last Settings page"]]) {
    await hand.tap(`[data-testid=settings-chips] :is(a,button):nth-${index === "last" ? "last-child(1)" : `child(${index})`}`, name);
    await sleep(500);
    await shoot(`settings-${index}`);
  }
  await hand.tap("[data-testid=app-modal-close]", "Close, on Settings");
  await page.waitFor("[data-testid=home-bar]");
  await sleep(500);
  if (await page.evaluate("document.querySelector('[data-testid=account-sheet-close]') !== null")) await hand.tap("[data-testid=account-sheet-close]", "Close, on Account");
  await hand.tap("[data-testid=tasks-nav]", "Tasks");
  await page.waitFor("[data-testid=tasks-page]");
  await sleep(700);
  await shoot("tasks");
  await hand.tap("[data-testid=tasks-page] [aria-label=Back]", "Back, from Tasks");
  await page.waitFor("[data-testid=home-bar]");
  await sleep(700);
  await shoot("home-again");
  const small = hand.taps.filter((tap) => !tap.wide || !tap.tall);
  // The audit knows controls only: around the message box the pill it sits in takes the press too, and
  // each press on the box below is judged with that.
  const known = ({ rule, what }) => rule === "target" && what.startsWith("textarea[composer-input]");
  const found = hand.screens.flatMap(({ label, found }) => found.filter((each) => !known(each)).map(({ rule, what }) => `${label}: ${rule} ${what}`));
  // A line of words that changes and centres itself again scores under this; a row that moves scores far over it.
  const jumps = hand.jumps.filter((jump) => jump.covered !== undefined || jump.value >= 0.001);
  for (const [name, wrong] of [["every press had a finger's room around it", small.map((tap) => `${tap.what} ${tap.width}x${tap.height}`)], ["nothing moved by itself", jumps.map((jump) => `after ${jump.after}: ${jump.covered ?? jump.moved.map((each) => each.what).join(", ")}`)], ["the phone audit finds nothing on any screen", found]]) {
    say(`${wrong.length === 0 ? "ok  " : "FAIL"} ${name}`);
    for (const each of wrong) say(`       ${each}`);
    if (wrong.length > 0) failed = true;
  }
  say(`presses: ${hand.taps.length}, screens looked at: ${hand.screens.length}`);
}

// ---- the run ----------------------------------------------------------------------------------
const summary = { scenario, tarball: path.basename(tarball), seededCache: values["seed-cache"], node: process.version, ports: { server: serverPort, web: webPort, control: controlPort, executor: executorPort } };
let blocker = null;
let failed = false;
const installed = path.join(home, ".local", "bin", "openbots");
try {
  if (scenario === "busy-port") {
    blocker = net.createServer();
    await new Promise((resolve, reject) => blocker.once("error", reject).listen(serverPort, "127.0.0.1", resolve));
  }
  // --no-service on every setup typed here, so no run leans on setup's own rule for a throwaway
  // HOME (service.mjs defaultServiceRefusal); only --service-default, with its fake manager, omits it.
  let extra = `--executor-port ${executorPort}${values["service-default"] ? "" : " --no-service"}`;
  if (scenario === "no-tools") {
    const broken = path.join(scratch, "broken-tools");
    fs.mkdirSync(broken);
    for (const name of ["bwrap", "socat"]) fs.writeFileSync(path.join(broken, name), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    extra += ` --tools-from ${broken}`;
  }
  // The README's line: the one-line installer (--installer), else the release file's own command
  // typed in the folder the file was saved to.
  const command = releaseSite
    ? `curl -fsSL ${releaseSite.base}/releases/download/v${releaseSite.version}/install.sh | sh -s -- -- ${extra}`
    : `npx --no-update-notifier --yes --package=./${path.basename(tarball)} openbots ${extra}`;
  say(`$ ${command}`);
  const before = cacheBytes();
  const setup = await typeCommand(command, { cwd: downloads });
  const after = cacheBytes();
  fs.writeFileSync(path.join(out, "transcript.txt"), `$ ${command}\n${setup.lines.map((line) => line.text).join("\n")}\n`);
  fs.writeFileSync(path.join(out, "transcript-timed.txt"), `$ ${command}\n${setup.lines.map((line) => `${String(line.t).padStart(6)}s  ${line.text}`).join("\n")}\n`);
  const printed = setup.lines.filter((line) => line.text.trim() !== "");
  summary.setup = {
    command,
    status: setup.status,
    seconds: setup.seconds,
    linesPrinted: printed.length,
    words: printed.reduce((total, line) => total + line.text.trim().split(/\s+/).length, 0),
    questions: setup.questions,
    downloadedBytes: Object.fromEntries(Object.keys(after).map((dir) => [dir, after[dir] - before[dir]])),
    firstLineAt: printed[0]?.t ?? null,
    lastLineAt: printed.at(-1)?.t ?? null,
    quiet: setup.quiet,
  };
  say(`setup: exit ${setup.status}, ${setup.seconds} s, ${printed.length} lines, ${setup.questions.length} question(s)`);

  // Where it ended: a link opened in "the browser" (the stand-in kept it), or one printed.
  const openedLink = fs.existsSync(opened) ? fs.readFileSync(opened, "utf8") : null;
  const printedLink = setup.lines.map((line) => /(?:open: |^\s+)(http\S+\/pair\S+)/.exec(line.text)?.[1]).find(Boolean) ?? null;
  summary.ending = openedLink ? "opened in the browser" : printedLink ? "a link printed to copy" : "no link";
  // A link is a credential: never written to the report.
  for (const file of ["transcript.txt", "transcript-timed.txt"]) fs.writeFileSync(path.join(out, file), fs.readFileSync(path.join(out, file), "utf8").replace(/(http\S+?\/pair)\S*/g, "$1…").replace(/(pairing code[^:]*: )\S+/g, "$1…"));
  const link = openedLink ?? printedLink;
  if (link) {
    summary.app = await walk(link, values.whole ? restOfTheDay : values.phone ? restByThumb : undefined);
    say(`app: ${summary.app.screens.length} screen(s), ended: ${summary.app.end}, first reply at ${summary.app.secondsToReply ?? "-"} s`);
  }
  summary.modelRequests = modelRequests;

  if (values["service-default"] && fs.existsSync(installed)) {
    // What the default installed, and that a stop then sticks: asked of the install's own command.
    const cli = (args) => spawnSync(installed, args, { env, encoding: "utf8", timeout: 180_000 });
    const calls = () => (fs.existsSync(managerCalls) ? fs.readFileSync(managerCalls, "utf8").trim().split("\n") : []);
    const unitDir = path.join(home, ".config", "systemd", "user");
    const units = fs.existsSync(unitDir) ? fs.readdirSync(unitDir).filter((name) => name.endsWith(".service")) : [];
    const unitText = units.length > 0 ? fs.readFileSync(path.join(unitDir, units[0]), "utf8") : "";
    const printed = setup.lines.map((line) => line.text).filter((text) => text.trim() !== "");
    const before = calls();
    const unitPid = () => {
      try {
        return Number(fs.readFileSync(path.join(managerDir, `pid-${units[0]}`), "utf8").trim());
      } catch {
        return null;
      }
    };
    const alive = (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    const serviceStatus = cli(["service", "status"]);
    const watcher = unitPid();
    const stop = cli(["stop"]);
    const afterStop = calls().slice(before.length);
    // "Stays stopped": nothing brings it back. Two looks, 12 s apart (Restart= is not modelled by the
    // stand-in, so what could bring it back here is the launcher's own doing).
    const look = () => {
      const status = cli(["status", "--json"]);
      try {
        return JSON.parse(status.stdout).running;
      } catch {
        return null;
      }
    };
    const runningAfterStop = look();
    await sleep(12_000);
    const runningLater = look();
    const service = {
      unit: units[0] ?? null,
      unitRunsThisInstall: unitText.includes(path.join(home, ".openbots")) && /^ExecStart=.* run$/m.test(unitText),
      restartAlways: /^Restart=always$/m.test(unitText),
      managerCalls: before,
      runningLine: printed.find((text) => /✓ Running/.test(text))?.trim() ?? null,
      lastLine: printed.at(-1)?.trim() ?? null,
      alwaysOnRows: printed.filter((text) => /Always on/.test(text)).map((text) => text.trim()),
      linesPrinted: printed.length,
      questions: setup.questions.length,
      serviceStatus: (serviceStatus.stdout ?? "").trim().split("\n")[0] ?? "",
      unitProcessWatched: watcher !== null,
      stop: { status: stop.status, last: `${stop.stdout ?? ""}${stop.stderr ?? ""}`.trim().split("\n").at(-1) ?? "", managerCalls: afterStop },
      runningAfterStop,
      runningLater,
      unitProcessAfterStop: watcher !== null && alive(watcher),
      enabledAfterStop: units.length > 0 && fs.existsSync(path.join(managerDir, `enabled-${units[0]}`)),
      // Nothing of the machine's own was asked: this run's crontab is a file, and it has no line.
      crontabOfThisRun: fs.existsSync(crontabFile) ? fs.readFileSync(crontabFile, "utf8").trim().split("\n").length : 0,
    };
    // What the default must do on a packaged install (each named, so a failure says which).
    service.checks = {
      "the service is installed and enabled": service.unit !== null && service.unitRunsThisInstall && service.restartAlways && before.some((line) => line === `systemctl --user enable ${service.unit}`),
      "setup asked nothing": service.questions === 0,
      "the manager runs the unit beside the OpenBots setup started (it watches it)": service.unitProcessWatched && /running/.test(service.serviceStatus),
      'the Running line ends ", and it starts by itself after a restart"': /, and it starts by itself after a restart$/.test(service.runningLine ?? ""),
      'the last line is "Next time: openbots open"': service.lastLine === "Next time: openbots open",
      "no Always on row on a healthy machine": service.alwaysOnRows.length === 0,
      "openbots stop exits 0, through the manager": stop.status === 0 && afterStop.some((line) => line === `systemctl --user stop ${service.unit}`),
      "it is stopped, and stays stopped": runningAfterStop === false && runningLater === false && !service.unitProcessAfterStop,
      "the service is still on for the next restart": service.enabledAfterStop,
      "no sudo, no launchctl, no crontab line": !before.concat(afterStop).some((line) => /^(sudo|launchctl) /.test(line)) && service.crontabOfThisRun === 0,
    };
    summary.service = service;
    for (const [name, ok] of Object.entries(service.checks)) {
      say(`${ok ? "ok  " : "FAIL"} ${name}`);
      if (!ok) failed = true;
    }
    say(`service: ${service.unit ?? "no unit"}, ${service.linesPrinted} lines, "${service.runningLine}", last line "${service.lastLine}"`);
  }
  if (values.rerun && !values["service-default"] && fs.existsSync(installed)) {
    fs.rmSync(opened, { force: true });
    say("$ openbots setup --no-service   (again, on the working install)");
    const again = await typeCommand(`${installed} setup --no-service`, { cwd: home });
    const text = again.lines.map((line) => line.text).join("\n").replace(/(http\S+?\/pair)\S*/g, "$1…").replace(/(pairing code[^:]*: )\S+/g, "$1…");
    fs.writeFileSync(path.join(out, "transcript-rerun.txt"), `$ openbots setup --no-service\n${text}\n`);
    const lines = again.lines.filter((line) => line.text.trim() !== "");
    summary.rerun = { status: again.status, seconds: again.seconds, linesPrinted: lines.length, questions: again.questions, openedABrowserAgain: fs.existsSync(opened) };
    say(`rerun: exit ${again.status}, ${again.seconds} s, ${lines.length} lines, ${again.questions.length} question(s)`);
  }
} catch (error) {
  failed = true;
  summary.error = String(error?.stack ?? error);
  say(`FAILED: ${error?.message ?? error}`);
} finally {
  blocker?.close();
  // Stop what this run started, through the install's own command (it knows its own pids).
  for (const launcher of [installed, path.join(home, ".openbots", "app", "current", "bin", "openbots.mjs")]) {
    if (!fs.existsSync(launcher)) continue;
    const stopped = launcher.endsWith(".mjs") ? spawnSync(process.execPath, [launcher, "stop"], { env, encoding: "utf8", timeout: 120_000 }) : spawnSync(launcher, ["stop"], { env, encoding: "utf8", timeout: 120_000 });
    summary.stopped = (stopped.stdout ?? "").trim().split("\n").at(-1) ?? "";
    break;
  }
  stub.close();
  if (releaseSite) {
    // What the installer fetched, in order (release-server.mjs logs every request).
    try {
      summary.installerRequests = fs.readFileSync(path.join(releaseSite.site, "requests.log"), "utf8").trim().split("\n");
    } catch {
      summary.installerRequests = [];
    }
    releaseSite.child.kill("SIGTERM");
  }
  fs.writeFileSync(path.join(out, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
  if (values.keep || failed) say(`scratch kept: ${scratch}`);
  else {
    spawnSync("chmod", ["-R", "u+w", scratch]);
    removeState(scratch);
  }
}
say(`report: ${path.join(out, "summary.json")}`);
process.exit(failed ? 1 : 0);
