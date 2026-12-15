// What a person sees from `openbots`, byte for byte: every help text, the typo suggestions, and each
// command's refusal on an install that never started (stdout, stderr and the exit code). Each case
// runs the real CLI as a child process on a fresh scratch state folder and is compared with its file
// in test/fixtures/cli-output/. Only what varies from run to run is replaced: the scratch home and
// state folder, and the release's version. Nothing is started, nothing listens, and no case reads a
// port: an install that never started refuses before it would connect anywhere.
//
// A change to a help text or a refusal is a change people see: rewrite the files on purpose with
// `node --import ./test/standInPath.mjs test/cliOutput.test.mjs --update` and commit them with it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { PACKAGED } from "../src/kit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(HERE, "..", "bin", "openbots.mjs");
/** Makes the CLI a Mac's (asMac.mjs): the `mac` cases run on every computer. */
const AS_MAC = path.join(HERE, "asMac.mjs");
const FIXTURES = path.join(HERE, "fixtures", "cli-output");
const VERSION = JSON.parse(fs.readFileSync(path.join(HERE, "..", "package.json"), "utf8")).version;
const UPDATE = process.argv.includes("--update");

const COMMANDS = ["start", "stop", "restart", "status", "pair", "open", "logs", "sessions", "token", "executor", "tools", "reset", "remote", "url", "devices", "run", "service", "setup", "update", "uninstall", "sign", "answer", "routines", "receipts", "skills"];

/**
 * Each case: a file name, the arguments, the layout (`prod`: OPEN_BOTS_HOME, `dev`: OPEN_BOTS_DEV_DIR
 * and --dev), and when it can't be compared here: `linux` (the sandbox and the service manager it
 * names are this platform's), `checkout` (a packed launcher answers it another way, or over the network); a list for both.
 * `optionalSandbox`: the owner made the sandbox optional (bots-options.json), so `status` doesn't
 * report this host's own sandbox tools; `tools status` is left out for the same reason.
 * `mac`: the CLI runs as on a Mac (asMac.mjs), with launchd for the service manager, on any computer.
 */
const CASES = [
  // Help, every way it is asked.
  { name: "help", args: ["--help"] },
  { name: "help-short", args: ["-h"] },
  { name: "help-word", args: ["help"] },
  { name: "no-command-help", args: ["help", "help"] },
  ...COMMANDS.map((command) => ({ name: `help-${command}`, args: [command, "--help"] })),
  { name: "help-word-start", args: ["help", "start"] },
  { name: "help-after-start", args: ["start", "help"] },
  { name: "help-executor-setup", args: ["executor", "setup", "--help"] },
  { name: "help-connect", args: ["connect", "--help"] },
  { name: "help-dev-connect", args: ["--dev", "connect", "--help"] },
  { name: "version", args: ["--version"] },
  { name: "version-word", args: ["version"] },
  // Mistakes: the suggestion, and what is wrong in its own words.
  { name: "unknown-command", args: ["frobnicate"] },
  { name: "typo-strat", args: ["strat"] },
  { name: "typo-statsu", args: ["statsu"] },
  { name: "help-unknown", args: ["help", "frobnicate"] },
  { name: "unknown-option", args: ["--bogus"] },
  { name: "typo-option", args: ["status", "--prot", "4773"] },
  { name: "dash-number", args: ["logs", "-5"] },
  { name: "option-needs-value", args: ["status", "--port"] },
  { name: "option-takes-no-value", args: ["status", "--json=yes"] },
  { name: "bad-port", args: ["status", "--port", "99999"] },
  { name: "reserved-port", args: ["status", "--port", "3773"] },
  { name: "extra-word", args: ["stop", "now"] },
  { name: "extra-words-routines", args: ["routines", "run", "r1", "r2"] },
  { name: "logs-not-a-count", args: ["logs", "many"] },
  { name: "connect-no-host", args: ["connect"] },
  // Each command on an install that never started.
  { name: "status", args: ["status"], only: "linux", optionalSandbox: true },
  { name: "status-json-fields", args: ["status", "--json"], only: "linux", json: true, optionalSandbox: true },
  // A packed launcher with nothing set up and no terminal says how to set it up instead (bareCommand; firstRunRoads.test.mjs).
  { name: "bare", args: [], only: ["linux", "checkout"], optionalSandbox: true },
  { name: "status-bots", args: ["status", "--bots"] },
  { name: "stop", args: ["stop"] },
  { name: "restart", args: ["restart"] },
  { name: "logs", args: ["logs"] },
  { name: "logs-service", args: ["logs", "--service"] },
  { name: "pair", args: ["pair"] },
  { name: "pair-json", args: ["pair", "--json"] },
  { name: "pair-phone", args: ["pair", "--phone"] },
  { name: "pair-forget-origin", args: ["pair", "--forget-origin", "5187"] },
  { name: "open", args: ["open", "--print"] },
  // No desktop here: the refusal comes alone, never after "open this link" (qa-4 words).
  { name: "open-no-desktop", args: ["open"], only: "linux", env: { DISPLAY: "", WAYLAND_DISPLAY: "", SSH_CONNECTION: "", SSH_TTY: "", WSL_DISTRO_NAME: "" } },
  { name: "url", args: ["url"] },
  { name: "url-plain", args: ["url", "--plain"] },
  { name: "url-status", args: ["url", "status"] },
  { name: "url-bad", args: ["url", "on"] },
  { name: "remote", args: ["remote"] },
  { name: "remote-bad", args: ["remote", "go"] },
  { name: "devices", args: ["devices"] },
  { name: "sessions", args: ["sessions"] },
  { name: "sessions-revoke", args: ["sessions", "--revoke", "s1"] },
  { name: "token", args: ["token"] },
  { name: "token-bad-ttl", args: ["token", "--ttl", "forever"] },
  { name: "token-revoke", args: ["token", "--revoke", "s1"] },
  { name: "token-prune", args: ["token", "--prune"] },
  { name: "answer", args: ["answer"] },
  { name: "answer-card", args: ["answer", "c1", "--decision", "decline"] },
  { name: "routines", args: ["routines"] },
  { name: "receipts", args: ["receipts"] },
  { name: "receipts-bot", args: ["receipts", "--bot", "chief"] },
  { name: "skills", args: ["skills"] },
  { name: "sign", args: ["sign"] },
  { name: "executor-status", args: ["executor", "status"] },
  { name: "executor-bad", args: ["executor", "go"] },
  { name: "tools-bad", args: ["tools", "go"] },
  { name: "service-status", args: ["service", "status"], only: "linux" },
  { name: "service-bad", args: ["service", "go"] },
  { name: "reset", args: ["reset"] },
  { name: "reset-wrong", args: ["reset", "--confirm", "/nowhere"] },
  { name: "update-checkout", args: ["update"], only: "checkout" },
  { name: "uninstall", args: ["uninstall"], only: "checkout" },
  // The dev stack spells its commands `npm run openbots -- …`, and refuses what is an install's.
  { name: "dev-status", args: ["status"], layout: "dev", only: "linux", optionalSandbox: true },
  { name: "dev-pair", args: ["pair"], layout: "dev" },
  { name: "dev-stop", args: ["stop"], layout: "dev" },
  { name: "dev-run", args: ["run"], layout: "dev" },
  { name: "dev-setup", args: ["setup"], layout: "dev" },
  { name: "dev-update", args: ["update"], layout: "dev" },
  { name: "dev-uninstall", args: ["uninstall"], layout: "dev" },
  { name: "dev-service", args: ["service"], layout: "dev" },
  { name: "dev-typo", args: ["strat"], layout: "dev" },
  // The Linux-only cases above, as a Mac prints them (mac-2: a Mac's words were never compared).
  { name: "mac-status", args: ["status"], mac: true, optionalSandbox: true },
  { name: "mac-status-json-fields", args: ["status", "--json"], mac: true, json: true, optionalSandbox: true },
  { name: "mac-bare", args: [], mac: true, only: "checkout", optionalSandbox: true },
  { name: "mac-open-no-desktop", args: ["open"], mac: true, env: { DISPLAY: "", WAYLAND_DISPLAY: "", SSH_CONNECTION: "", SSH_TTY: "", WSL_DISTRO_NAME: "" } },
  { name: "mac-service-status", args: ["service", "status"], mac: true },
  { name: "mac-dev-status", args: ["status"], layout: "dev", mac: true, optionalSandbox: true },
];

/**
 * The test process's environment without the shell's OPEN_BOTS_ settings (the stand-ins' own stay) or
 * a provider sign-in it carries (status's sign-in line reads them), as package-e2e's runs clean it.
 */
function baseEnv() {
  const keep = /^OPEN_BOTS_(TEST_|CLAUDE_SETTINGS$|SHORT_TMP_DIR$)/;
  const drop = (name) => (name.startsWith("OPEN_BOTS_") && !keep.test(name)) || /^(CLAUDE_|ANTHROPIC_|AWS_|CLOUD_ML_)/.test(name);
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !drop(name)));
}

/** The JSON status's keys and the fields that don't name a path, a pid or a platform's tool. */
const statusShape = (text) => {
  const status = JSON.parse(text);
  return `${JSON.stringify({ keys: Object.keys(status), running: status.running, supervisorPid: status.supervisorPid, ports: status.ports, hostSettings: status.hostSettings, channels: status.channels, state: status.state, environment: status.environment }, null, 2)}\n`;
};

/** One case's output as its file holds it: the command, its exit code, then stdout and stderr as written. */
function runCase(testCase) {
  const home = process.env.HOME;
  const state = path.join(home, "openbots-state");
  fs.rmSync(state, { recursive: true, force: true });
  if (testCase.optionalSandbox) {
    fs.mkdirSync(path.join(state, "control"), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(state, "control", "bots-options.json"), `${JSON.stringify({ version: 1, sandbox: "optional" })}\n`, { mode: 0o600 });
  }
  const dev = testCase.layout === "dev";
  const env = { ...baseEnv(), ...(dev ? { OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_DEV: "1" } : { OPEN_BOTS_HOME: state }), ...testCase.env };
  const result = spawnSync(process.execPath, [...(testCase.mac ? ["--import", AS_MAC] : []), BIN, ...testCase.args], { encoding: "utf8", env, input: "", timeout: 60_000 });
  fs.rmSync(state, { recursive: true, force: true });
  if (result.error) return `could not run ${testCase.args.join(" ")}: ${result.error.message}\n`;
  const real = fs.realpathSync(home);
  const clean = (text) => [[state, "<state>"], [path.join(real, "openbots-state"), "<state>"], [home, "<home>"], [real, "<home>"], [VERSION, "<version>"]].reduce((out, [from, to]) => out.replaceAll(from, to), text);
  const stdout = testCase.json && result.status !== null ? statusShape(result.stdout) : result.stdout;
  return `${testCase.mac ? "(as on a Mac)\n" : ""}$ ${dev ? "OPEN_BOTS_DEV=1 " : ""}openbots ${testCase.args.join(" ")}\nexit ${result.status}\n--- stdout\n${clean(stdout)}--- stderr\n${clean(result.stderr)}`;
}

describe("what `openbots` prints, byte for byte (help, typos, refusals before a first start)", () => {
  if (UPDATE) fs.mkdirSync(FIXTURES, { recursive: true });

  for (const testCase of CASES) {
    const only = [testCase.only].flat();
    const skip = only.includes("linux") && process.platform !== "linux" ? "names this platform's sandbox and service manager: Linux only" : only.includes("checkout") && PACKAGED ? "a packed launcher answers it another way" : false;
    it(`openbots ${testCase.layout === "dev" ? "--dev " : ""}${testCase.args.join(" ")}${testCase.mac ? " (as on a Mac)" : ""}`, { skip }, () => {
      const file = path.join(FIXTURES, `${testCase.name}.txt`);
      const actual = runCase(testCase);
      if (UPDATE) fs.writeFileSync(file, actual);
      assert.equal(actual, fs.readFileSync(file, "utf8"), `${testCase.name}: the output changed (test/fixtures/cli-output/${testCase.name}.txt)`);
    });
  }

  it("runs the `mac` cases as a Mac (or the Mac's words would be this computer's)", () => {
    const result = spawnSync(process.execPath, ["--import", AS_MAC, "-p", "process.platform"], { encoding: "utf8" });
    assert.equal(result.stdout.trim(), "darwin", result.stderr);
  });

  it("has one file per case and no file for a case that is gone", () => {
    const names = CASES.map((testCase) => testCase.name);
    assert.equal(new Set(names).size, names.length, "case names are unique");
    if (UPDATE) {
      for (const file of fs.readdirSync(FIXTURES)) if (!names.includes(file.replace(/\.txt$/, ""))) fs.rmSync(path.join(FIXTURES, file));
    }
    const files = fs.readdirSync(FIXTURES).map((file) => file.replace(/\.txt$/, ""));
    assert.deepEqual(files.filter((name) => !names.includes(name)), [], "files with no case");
    assert.deepEqual(names.filter((name) => !files.includes(name)), [], "cases with no file (rewrite them with --update)");
  });
});
