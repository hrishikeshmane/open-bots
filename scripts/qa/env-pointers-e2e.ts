#!/usr/bin/env node
// bot-web's Set up registers the SAME Bots instances a launcher start writes (review-codex-qa §2,
// "the pointer gap"): every name and value of the launcher's `providerEnvironment` (the home
// pointers of `$OPEN_BOTS_HOME_POINTERS`, `$OPEN_BOTS_PROVIDER_ENV`, PATH, TMPDIR) is in T3's
// codex-bots and claude-bots entries right after Set up, before any launcher restart. No model:
// a private dev launcher WITHOUT --with-codex / --with-claude (Set up registers both off, so
// nothing is probed), a scratch state dir under ~/opne-bots-dev/scratch, its own ports (never
// 3773/3774 or the shared 4773/4779/5174). The pointer and switch names are this run's own, so
// T3 can't have inherited them; the script checks T3's process environment too.
//
// Nothing here depends on what the caller's shell exports or has running (D138): the launcher gets
// hostFreeEnv (none of the caller's OPEN_BOTS_* settings, CLIs, home, NODE_OPTIONS or NODE_PATH;
// only its deny lists) plus this run's own ports and state; a caller with proxy settings gets the
// script run once more without them (callerProxy.mjs: its own reads of T3 and the launcher are on
// this machine); and bot-web on --web-port is this checkout's build, started by the script when
// nothing serves it (webPreview.mjs) and refused when something else does. Left to the caller on
// purpose: the browser helper's QA switches (OPEN_BOTS_CHROME, OPEN_BOTS_QA_*), which e2e-all sets.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/env-pointers-e2e.ts --web-port 5261 [--t3-port 4861 --control-port 4862] [--keep]
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { BOTS_PROVIDER_INSTANCE_ID } from "../../packages/t3-adapter/src/botsInstance.ts";
import { CODEX_BOTS_INSTANCE_ID, codexBotsInstanceProblem } from "../../packages/t3-adapter/src/codexBots.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
// @ts-ignore: plain JS helpers
import { rerunWithoutCallerProxy } from "../lib/callerProxy.mjs";
// @ts-ignore: plain JS helpers
import { hostFreeEnv } from "../lib/privateStack.mjs";
// @ts-ignore: plain JS helpers
import { ensureWebPreview } from "../lib/webPreview.mjs";

const rerun = rerunWithoutCallerProxy();
if (rerun !== null) process.exit(rerun);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5261" },
    "t3-port": { type: "string", default: "4861" },
    "control-port": { type: "string", default: "4862" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174", "5284", "5384", "5484"].includes(port!)) throw new Error(`port ${port} is not this run's`);
}
const web = `http://127.0.0.1:${values["web-port"]}`;
const scratchRoot = path.join(os.homedir(), "opne-bots-dev", "scratch");
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(scratchRoot, "env-pointers-")));
fs.chmodSync(scratch, 0o700);
// Beside the state dir: a pointer's target must exist (sandbox.mjs homePointers).
const target = `${scratch}-pointer-target`;
fs.mkdirSync(target, { recursive: true });
const POINTER = "OPENBOTS_QA_POINTER";
const SWITCH = "OPENBOTS_QA_SWITCH";
// The launcher sees a computer with Claude Code installed (a stand-in that runs nothing) and none of
// this host's own CLIs or home: on a CI runner, which has no Claude Code, Set up had nothing to set up.
const isolated = hostFreeEnv(scratch, process.env, { claude: true });
const env: Record<string, string | undefined> = {
  ...isolated.env,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_SERVER_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
  OPEN_BOTS_WEB_PORT: values["web-port"]!,
  OPEN_BOTS_DEDICATED_HOME: "1",
  OPEN_BOTS_HOME_POINTERS: `${POINTER}=${target}`,
  OPEN_BOTS_PROVIDER_ENV: `${SWITCH}=1`,
};
for (const name of [POINTER, SWITCH]) delete env[name];
const openbots = (...args: Array<string>) =>
  execFileSync("nice", ["-n", "10", process.execPath, path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
let passes = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (ok) passes += 1;
  else failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : JSON.stringify(detail);
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 800)})` : ""}`);
};

type Step = Record<string, unknown>;
const probe = (name: string, expression: string): Step => ({ eval: `(async () => JSON.stringify({ name: ${JSON.stringify(name)}, value: await (${expression}) }))()` });
const until = (name: string, expression: string, ms = 25_000): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v; try { v = (${expression}); } catch { v = false; } if (v || Date.now() - t0 > ${ms}) resolve(JSON.stringify({ name: ${JSON.stringify(name)}, value: v || false })); else setTimeout(tick, 200); }; tick(); })`,
});
const rowAction = (row: string, button: string) =>
  `(async () => { const r = document.querySelector('[data-testid=check-${row}]'); if (!r) return 'no row'; let b = r.querySelector('[data-testid=${button}]'); if (!b) { r.querySelector('[data-check-toggle]')?.click(); await new Promise((s) => setTimeout(s, 400)); b = r.querySelector('[data-testid=${button}]'); } if (!b) return 'no button (' + r.dataset.status + ')'; b.click(); return 'clicked'; })()`;
const rowStatus = (row: string) => `document.querySelector('[data-testid=check-${row}]')?.dataset.status`;

function browse(label: string, steps: ReadonlyArray<Step>, timeoutMs: number): Map<string, unknown> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-pointers-steps-"));
  try {
    const file = path.join(dir, "steps.json");
    fs.writeFileSync(file, JSON.stringify(steps), { mode: 0o600 });
    let report: { evals: ReadonlyArray<unknown>; pageErrors: ReadonlyArray<unknown>; error?: string };
    try {
      report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--url", "about:blank", "--steps", file, "--timeout", String(timeoutMs)], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
    } catch (error) {
      const stdout = (error as { stdout?: string }).stdout;
      report = stdout ? JSON.parse(stdout) : { evals: [], pageErrors: [], error: String(error) };
    }
    const seen = new Map<string, unknown>();
    for (const value of report.evals) {
      if (typeof value !== "string" || !value.startsWith('{"name"')) continue;
      const parsed = JSON.parse(value) as { name: string; value: unknown };
      seen.set(parsed.name, parsed.value);
    }
    check(`${label}: browser run finished`, report.error === undefined, report.error);
    check(`${label}: no page errors`, report.pageErrors.length === 0, report.pageErrors);
    return seen;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

type Entry = { readonly name: string; readonly value?: string };
/** Every launcher entry is in the instance with the same value. */
const missing = (instance: ReadonlyArray<Entry>, launcher: ReadonlyArray<Entry>) =>
  launcher.filter((entry) => !instance.some((own) => own.name === entry.name && own.value === entry.value)).map((entry) => entry.name);

let preview: { stop: () => void } | null = null;
try {
  const served = await ensureWebPreview({ repo, webPort: values["web-port"], t3Url: `http://127.0.0.1:${values["t3-port"]}`, controlPort: values["control-port"], logFile: `${scratch}-preview.log` });
  if (!served.ok) throw new Error(served.reason);
  preview = served;
  say(`bot-web (this checkout's build) on ${web}${served.started ? ", started by this run" : ", already served"}`);
  say(`private T3 on :${values["t3-port"]}, control API :${values["control-port"]} (state ${scratch})`);
  openbots("start", "--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const t3 = { url: `http://127.0.0.1:${values["t3-port"]}`, token: (JSON.parse(openbots("token", "--json")) as { token: string }).token };
  const status = openbots("status");
  const t3Pid = /server[^\n]*?pid (\d+)/i.exec(status)?.[1] ?? /pid[^\d]*(\d+)/i.exec(status)?.[1] ?? null;
  if (t3Pid !== null) {
    let names: Array<string> = [];
    try {
      names = fs.readFileSync(`/proc/${t3Pid}/environ`, "latin1").split("\0").map((entry) => entry.slice(0, entry.indexOf("=")));
    } catch {
      // not ours to read
    }
    check("T3's own environment has neither of this run's names (nothing to inherit)", names.length > 0 && !names.includes(POINTER) && !names.includes(SWITCH), { pid: t3Pid, read: names.length });
  }
  // One script session per read (the script client hands out Effects; no Effect import here).
  const instance = (instanceId: string) => withT3Script(t3, (client) => client.providerInstanceSettings(instanceId));
  const before = { codex: await instance(CODEX_BOTS_INSTANCE_ID), claude: await instance(BOTS_PROVIDER_INSTANCE_ID) };
  // The launcher's provider pickup registers a Bots instance by itself once that CLI is on this host
  // (docs/dev/provider-instances.md "Picked up while running"; off on a dev launcher without
  // --with-claude/--with-codex), so where `claude` or `codex` is installed T3 has it before Set up,
  // written by the launcher with the same providerEnvironment. Either way, before Set up an instance
  // is absent or the launcher's own, off; after it, both carry every name and value (checked below).
  const pickedUp = (entry: (typeof before)["codex"]) => entry !== null && (entry as { enabled?: boolean }).enabled === false;
  check("before Set up: each Bots instance is absent, or the launcher's own pickup entry, off", [before.codex, before.claude].every((entry) => entry === null || pickedUp(entry)), before);
  say(`INFO  before Set up: codex-bots ${before.codex === null ? "absent (Set up registers it)" : "registered by the launcher's pickup"}, claude-bots ${before.claude === null ? "absent (Set up registers it)" : "registered by the launcher's pickup"}`);

  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const seen = browse(
    "Set up",
    [
      { goto: link },
      { waitFor: "[data-testid=app-shell]" },
      { sleep: 2500 },
      { viewport: [1440, 900] },
      // Each provider's checks are under its own fold in Settings › Models and usage: a link that names it opens it.
      { goto: `${web}/settings#claude` },
      { waitFor: "[data-testid=provider-claude-checks]" },
      { sleep: 2000 },
      probe("botsSetup", rowAction("bots-instance", "readiness-setup-bots")),
      // A dev launcher without --with-claude / --with-codex: Set up registers both off ("off", not an error).
      until("botsInstance", `['ok', 'off'].includes(${rowStatus("bots-instance")})`, 30_000),
      // A full load (a hash change alone may not reach the router).
      { goto: "about:blank" },
      { goto: `${web}/settings#codex` },
      { waitFor: "[data-testid=provider-codex-checks]" },
      { sleep: 2000 },
      probe("codexSetup", rowAction("codex-bots-instance", "readiness-setup-codex-bots")),
      until("codexInstance", `['ok', 'off'].includes(${rowStatus("codex-bots-instance")})`, 45_000),
      // Readiness compares T3's entry with the launcher's (codexBotsInstanceProblem): Set up's entry is the managed one.
      { sleep: 1500 },
      probe("codexRow", `(() => { const r = document.querySelector('[data-testid=check-codex-bots-instance]'); return r ? r.dataset.status + ': ' + r.textContent.slice(0, 200) : null; })()`),
    ],
    120_000,
  );
  check("Set up claude-bots in bot-web's readiness", seen.get("botsInstance") === true, String(seen.get("botsSetup")));
  check("Set up codex-bots in bot-web's readiness, and the row shows no drift", seen.get("codexInstance") === true && /^(ok|off)/.test(String(seen.get("codexRow"))) && !/managed environment|not the launcher/.test(String(seen.get("codexRow"))), `${String(seen.get("codexSetup"))} -> ${String(seen.get("codexRow"))}`);

  // No launcher restart in between: what T3 holds is what Set up registered.
  const codexInfo = await control.codexBots();
  const botsInfo = await control.botsProvider();
  if (!codexInfo.ok || !botsInfo.ok) throw new Error(`launcher: ${!codexInfo.ok ? codexInfo.error : ""} ${!botsInfo.ok ? botsInfo.error : ""}`);
  const codexList = codexInfo.value.providerEnvironment;
  const botsList = botsInfo.value.providerEnvironment;
  for (const [label, list] of [["GET /v1/codex-bots", codexList], ["GET /v1/bots-provider", botsList]] as const) {
    const names = list.map((entry) => entry.name);
    check(`${label} providerEnvironment sends the pointer, the switch, PATH and TMPDIR`, [POINTER, SWITCH, "PATH", "TMPDIR"].every((name) => names.includes(name)), names);
    check(`${label} pointer value is the target`, list.find((entry) => entry.name === POINTER)?.value === target, list.find((entry) => entry.name === POINTER));
  }
  const after = {
    codex: await instance(CODEX_BOTS_INSTANCE_ID),
    claude: await instance(BOTS_PROVIDER_INSTANCE_ID),
    providers: (await withT3Script(t3, (client) => client.providers)).map((provider) => provider.instanceId),
  };
  const codexEnv = (after.codex?.environment ?? []) as ReadonlyArray<Entry>;
  const claudeEnv = (after.claude?.environment ?? []) as ReadonlyArray<Entry>;
  check("T3's provider list has both Bots instances", after.providers.includes(CODEX_BOTS_INSTANCE_ID) && after.providers.includes(BOTS_PROVIDER_INSTANCE_ID), after.providers);
  check("T3's codex-bots carries every providerEnvironment name and value", codexEnv.length > 0 && missing(codexEnv, codexList).length === 0, { missing: missing(codexEnv, codexList), names: codexEnv.map((entry) => entry.name) });
  check("T3's claude-bots carries every providerEnvironment name and value", claudeEnv.length > 0 && missing(claudeEnv, botsList).length === 0, { missing: missing(claudeEnv, botsList), names: claudeEnv.map((entry) => entry.name) });
  check(
    "the drift check takes Set up's codex-bots as the managed entry",
    codexBotsInstanceProblem(after.codex ? { ...after.codex, environment: codexEnv } : null, codexInfo.value.codexHome, codexList, { enabled: codexInfo.value.devWithCodex !== false }) === null,
  );
  check("no loader or home name in either instance", ![...codexEnv, ...claudeEnv].some((entry) => /^(LD_|DYLD_)|^(NODE_OPTIONS|BASH_ENV|ENV|HOME|CODEX_HOME|CLAUDE_CONFIG_DIR|ZDOTDIR)$/.test(entry.name)));
} catch (error) {
  // A step that threw is a failed run, said with its reason (never "ALL PASS" over a crash).
  check("the run reached its last check", false, error instanceof Error ? error.message : String(error));
} finally {
  preview?.stop();
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  await sleep(500);
  if (!values.keep) {
    fs.rmSync(scratch, { recursive: true, force: true });
    fs.rmSync(target, { recursive: true, force: true });
    fs.rmSync(isolated.home, { recursive: true, force: true });
    fs.rmSync(isolated.bin, { recursive: true, force: true });
    fs.rmSync(`${scratch}-preview.log`, { force: true });
  }
  say(`${failures === 0 ? "ALL PASS" : `${failures} FAILED`}: ${passes} passed, ${failures} failed${values.keep ? ` (kept ${scratch})` : ""}`);
}
process.exit(failures === 0 ? 0 : 1);
