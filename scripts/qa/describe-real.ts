#!/usr/bin/env node
// ONE real Claude turn for "Describe a Bot" (research 23): the launcher's POST /v1/drafts on the chat
// titles' model (the claude-bots instance on Haiku, as a --with-claude launcher pins it), then bot-kit
// parseDescribeReply → parseImport on the reply, from a description-only paste. On a PRIVATE server
// (this checkout's launcher, --with-claude, a scratch state under ~/opne-bots-dev/scratch, its own
// ports; never 4773/4779/5174 or 3773/3774). Prints the draft (name, role, rules, routines, apps,
// notes, lint) so a person can judge it; passes when the draft parses, asks only for known apps
// (read, optional), keeps MEMORY.md out of its rules and leaves no draft project or folder behind.
// Not ready (no login for claude-bots): exit 2 before any model call.
//
//   node scripts/qa/describe-real.ts [--t3-port 4995 --control-port 4996] [--keep]
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { readHostEnv } from "../../apps/openbots/src/serviceEnv.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { KNOWN_APP_SLUGS } from "../../packages/bot-kit/src/bots/apps.ts";
import { parseDescribeReply } from "../../packages/bot-kit/src/bots/describe.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { botsProviderInstanceConfig } from "../../packages/t3-adapter/src/botsInstance.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";
import { devRoot, realHome } from "../lib/ownHome.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({ options: { "t3-port": { type: "string", default: "4995" }, "control-port": { type: "string", default: "4996" }, keep: { type: "boolean", default: false } } });
const RESERVED = ["3773", "3774", "4773", "4779", "5174", "4883", "4889", "5284", "4983", "4989", "5384", "5083", "5089", "5484", "4412"];
for (const port of [values["t3-port"], values["control-port"]]) if (RESERVED.includes(port!)) throw new Error(`port ${port} is not this run's`);
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  say(`${ok ? "PASS" : "FAIL"}  ${name}${detail === undefined ? "" : `  ${JSON.stringify(detail).slice(0, 600)}`}`);
};
const DESCRIPTION =
  "I run a small bakery and keep forgetting supplier orders. I'd like an assistant that every Monday and Thursday morning looks at what I wrote down about stock, reminds me what to reorder from which supplier, and drafts the order emails for me to check. It should read my email for supplier replies and price changes. It must never place an order itself.";

const scratchRoot = path.join(devRoot(), "scratch");
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(scratchRoot, "describe-real-")));
fs.chmodSync(scratch, 0o700);
const devTools = path.join(devRoot(), "tools");
if (fs.existsSync(path.join(devTools, "sandbox-tools.json"))) fs.cpSync(devTools, path.join(scratch, "tools"), { recursive: true });
const host = readHostEnv(resolveLayout({ dev: true, home: realHome() }));
const env: Record<string, string | undefined> = { ...process.env, ...host, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_T3_PORT", "OPEN_BOTS_HOME", "CODEX_HOME"]) delete env[name];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
const t3 = () => {
  const scopes = ["orchestration:read", "orchestration:operate", "providers:manage"];
  return { url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token };
};

let exit = 1;
let turns = 0;
try {
  say(`private server :${values["t3-port"]} (control :${values["control-port"]}), state ${scratch}`);
  openbots("start", "--no-web", "--with-claude", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const provider = await control.ensureBotsProvider();
  if (!provider.ok) throw new Error(`bots provider: ${provider.error}`);
  await withT3Script(t3(), (client) => client.upsertProviderInstance("claude-bots", botsProviderInstanceConfig(provider.value.configDir, provider.value.providerEnvironment, true)));
  await withT3Script(t3(), (client) => client.refreshProvider("claude-bots"));
  const deadline = Date.now() + 480_000;
  for (;;) {
    const list = await withT3Script(t3(), (client) => client.providers);
    const claude = list.find((entry) => entry.instanceId === "claude-bots");
    if (claude?.authStatus === "authenticated") break;
    if (Date.now() > deadline) {
      exit = 2;
      throw new Error(`not ready: claude-bots ${claude?.authStatus ?? "missing"}; no model call was made`);
    }
    await sleep(15_000);
  }
  const settings = JSON.parse(fs.readFileSync(path.join(scratch, "t3home", "userdata", "settings.json"), "utf8")) as { textGenerationModelSelection?: { instanceId?: string; model?: string } };
  const selection = settings.textGenerationModelSelection;
  check("the chat titles' model is claude-bots on a Haiku", selection?.instanceId === "claude-bots" && /haiku/i.test(selection.model ?? ""), selection);
  if (selection?.instanceId !== "claude-bots" || !/haiku/i.test(selection.model ?? "")) throw new Error("refusing to draft on anything but claude-bots Haiku");

  const started = Date.now();
  turns += 1;
  const written = await control.drafts.write(DESCRIPTION);
  const ms = Date.now() - started;
  check("POST /v1/drafts answered", written.ok, written.ok ? { model: written.value.model, ms, chars: written.value.reply.length } : written);
  if (!written.ok) throw new Error(written.error);
  const draft = parseDescribeReply(written.value.reply, { text: DESCRIPTION, now: new Date().toISOString(), createdWith: "OpenBots@describe-real" });
  check("the reply parses into a draft through parseImport", draft._tag === "Success", draft._tag === "Failure" ? { failure: draft.failure, reply: written.value.reply.slice(0, 800) } : undefined);
  if (draft._tag === "Success") {
    const { spec, lint } = draft.success.parsed;
    say(`\n--- the draft (${ms} ms) ---\nname: ${spec.name} · role: ${spec.label ?? "-"}\ndescription: ${spec.description}\nsoul:\n${spec.persona.soul}\nrules:\n${spec.persona.rules}\nUSER.md:\n${spec.persona.userTemplate ?? "-"}`);
    say(`routines: ${JSON.stringify(spec.starterRoutines.map((routine) => ({ title: routine.title, schedule: routine.schedule, quiet: routine.quietToken ?? null })))}`);
    say(`apps: ${JSON.stringify(spec.requiredConnectors)}\nnotes: ${JSON.stringify(draft.success.notes)}\nlint: ${JSON.stringify(lint.map((finding) => `${finding.severity} ${finding.code} ${finding.path}`))}\n---\n`);
    check("only known apps, read and optional", spec.requiredConnectors.every((connector) => KNOWN_APP_SLUGS.includes(connector.app) && connector.classes.join() === "read" && connector.optional === true), spec.requiredConnectors);
    check("asks for Gmail (the text reads email)", spec.requiredConnectors.some((connector) => connector.app === "gmail"), spec.requiredConnectors);
    check("no MEMORY.md in its rules", !/MEMORY\.md|memory\//i.test(spec.persona.rules));
    check("a Monday/Thursday routine", spec.starterRoutines.some((routine) => routine.schedule.type === "fixed_time" && JSON.stringify(routine.schedule.weekdays) === "[1,4]"), spec.starterRoutines.map((routine) => routine.schedule));
    check("no dangerous lint finding", lint.every((finding) => finding.severity !== "danger"), lint);
  }
  const projects = (await withT3Script(t3(), (client) => client.listProjects)) as ReadonlyArray<{ workspaceRoot: string }>;
  check("no draft project left on the server", !projects.some((project) => project.workspaceRoot.includes(`${path.sep}drafts${path.sep}`)), projects.map((project) => project.workspaceRoot));
  const left = fs.existsSync(path.join(scratch, "drafts")) ? fs.readdirSync(path.join(scratch, "drafts")) : [];
  check("no draft folder left", left.length === 0, left);
  exit = failures === 0 ? 0 : 1;
} catch (error) {
  say(`ERROR ${String((error as Error)?.message ?? error)}`);
} finally {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (values.keep) say(`kept ${scratch}`);
  else removeState(scratch);
}
say(JSON.stringify({ realTurns: turns, failures, exit }));
process.exit(exit);
