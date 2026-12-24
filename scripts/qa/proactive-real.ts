#!/usr/bin/env node
// One REAL morning brief (docs/design/proactive.md §7): the primary Bot on the cheapest Claude model
// (Haiku on claude-bots), a second Bot on the fake agent with a card waiting and a routine later
// today, quiet hours that ended five minutes ago, the brief turned on, one look. Exactly one real
// turn (the brief). Prints the brief, its words and lines, and the tokens the run reported. On a
// PRIVATE server (this checkout's launcher, --with-claude, a scratch state under
// ~/opne-bots-dev/scratch, its own ports; never 4773/4779/5174 or 3773/3774). Push stays off.
//
//   node scripts/qa/proactive-real.ts [--t3-port 4993 --control-port 4994] [--dry-run] [--keep]
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { readHostEnv } from "../../apps/openbots/src/serviceEnv.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { OPEN_BOTS_RULES } from "../../packages/bot-kit/src/bots/persona.ts";
import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { botsProviderInstanceConfig, cheapestClaudeModel } from "../../packages/t3-adapter/src/botsInstance.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";
import { devRoot, realHome } from "../lib/ownHome.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({ options: { "t3-port": { type: "string", default: "4993" }, "control-port": { type: "string", default: "4994" }, "dry-run": { type: "boolean", default: false }, keep: { type: "boolean", default: false } } });
for (const port of [values["t3-port"], values["control-port"]]) if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's`);
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const OWNER_ZONE = "America/New_York";
const scratchRoot = path.join(devRoot(), "scratch");
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(scratchRoot, "proactive-real-")));
fs.chmodSync(scratch, 0o700);
const devTools = path.join(devRoot(), "tools");
if (fs.existsSync(path.join(devTools, "sandbox-tools.json"))) fs.cpSync(devTools, path.join(scratch, "tools"), { recursive: true });
const host = readHostEnv(resolveLayout({ dev: true, home: realHome() }));
const env: Record<string, string | undefined> = { ...process.env, ...host, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]!, OPEN_BOTS_DEV_PROACTIVE_INTERVAL_MS: "600000" };
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_T3_PORT", "OPEN_BOTS_HOME", "CODEX_HOME"]) delete env[name];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
const t3 = () => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...["orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write"].flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
const wall = (ms: number) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: OWNER_ZONE }).format(ms);

let exit = 1;
try {
  openbots("start", "--no-web", "--with-claude", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  await withT3Script(t3(), (client) => client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }));
  const provider = await control.ensureBotsProvider();
  if (!provider.ok) throw new Error(`bots provider: ${provider.error}`);
  await withT3Script(t3(), (client) => client.upsertProviderInstance("claude-bots", botsProviderInstanceConfig(provider.value.configDir, provider.value.providerEnvironment, true)));
  await withT3Script(t3(), (client) => client.refreshProvider("claude-bots"));
  let haiku: string | null = null;
  for (const deadline = Date.now() + 480_000; ; ) {
    const claude = (await withT3Script(t3(), (client) => client.providers)).find((entry) => entry.instanceId === "claude-bots");
    if (claude?.authStatus === "authenticated") {
      const info = await control.botsProvider();
      const allowed = info.ok && info.value.models?.restricted ? info.value.models.available : null;
      haiku = (info.ok ? info.value.models?.hostHaiku : null) ?? cheapestClaudeModel(claude.models.filter((candidate) => allowed === null || allowed.includes(candidate.slug)));
      break;
    }
    if (Date.now() > deadline) throw new Error(`not ready: claude-bots ${claude?.authStatus ?? "missing"}`);
    await sleep(15_000);
    await withT3Script(t3(), (client) => client.refreshProvider("claude-bots"));
  }
  if (haiku === null) throw new Error("no Haiku on claude-bots");
  say(`model: ${haiku}`);
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(listing.error);
  const zone = await control.setRoutineZone(OWNER_ZONE);
  if (!zone.ok) throw new Error(`routine clock: ${zone.error}`);
  const makeBot = async (slug: string, name: string, model: { instanceId: string; model: string }, primary: boolean) => {
    const folder = path.join(listing.value.root, slug);
    if (!(await control.createBotFolder(slug)).ok) throw new Error(`folder ${slug}`);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: "Keeps the week in order.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa proactive-real" } };
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: name }));
    await withT3Script(t3(), (client) => client.writeFile(folder, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
    await withT3Script(t3(), (client) => client.writeFile(folder, "CLAUDE.md", "@AGENTS.md\n"));
    await withT3Script(t3(), (client) => client.writeFile(folder, "AGENTS.md", `# ${name}\n\nYou keep the owner's week in order. Be brief and plain.\n\n${OPEN_BOTS_RULES}\n`));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, spec: spec as never, model, now: new Date().toISOString() })) as Record<string, unknown>), primary };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`state ${slug}: ${saved.error}`);
    return { threadId, projectId };
  };
  const chief = await makeBot("chief", "Chief of Staff", { instanceId: "claude-bots", model: haiku }, true);
  const scout = await makeBot("scout", "Scout", { instanceId: "fake", model: "default" }, false);
  // Scout: a card waiting (a command it wants to run) and a routine at 17:30 today.
  await withT3Script(t3(), (client) => client.send(scout.threadId, "/approve npm publish"));
  const later = new Date(Date.now() + 3 * 3_600_000);
  await withT3Script(t3(), (client) => client.upsertRoutine({ title: "Weekly report", prompt: "Write the weekly report.", enabled: true, schedule: { type: "daily", timeOfDay: `${String(later.getHours()).padStart(2, "0")}:${String(later.getMinutes()).padStart(2, "0")}` }, projectId: scout.projectId, threadId: scout.threadId, model: { instanceId: "fake", model: "default" } } as never));
  const now = Date.now();
  const saved = await control.saveNotifications({ quietHours: { enabled: true, start: wall(now - 10 * 3_600_000), end: wall(now - 5 * 60_000), timeZone: OWNER_ZONE } } as never);
  if (!saved.ok) throw new Error(`quiet hours: ${saved.error}`);
  await sleep(4_000);
  if (values["dry-run"]) {
    exit = 2;
    throw new Error("dry run: no model call made");
  }
  const on = await control.putProactive({ brief: true });
  if (!on.ok) throw new Error(`proactive: ${on.error}`);
  const briefId = on.value.routines.brief?.id ?? null;
  const looked = (await (await fetch(`http://127.0.0.1:${values["control-port"]}/v1/proactive/look`, { method: "POST", headers: { authorization: `Bearer ${fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim()}`, "content-type": "application/json" }, body: "{}" })).json()) as { sent: string | null; wait: string | null };
  say(`look: ${JSON.stringify(looked)}`);
  if (looked.sent !== "brief") throw new Error("no brief sent");
  let reply: string | null = null;
  for (const deadline = Date.now() + 240_000; reply === null && Date.now() < deadline; ) {
    await sleep(5_000);
    const thread = await withT3Script(t3(), (client) => client.thread(chief.threadId));
    for (const request of thread.requests) if (request.status === "pending") await withT3Script(t3(), (client) => client.respond(chief.threadId, request.id, "decline")).catch(() => undefined);
    const settled = thread.runStatus !== null && !["preparing", "queued", "starting", "running"].includes(thread.runStatus);
    const last = thread.messages.filter((message) => message.role === "assistant").at(-1);
    if (settled && last !== undefined) reply = last.text;
  }
  if (reply === null) throw new Error("no reply in 4 minutes");
  say("\n--- the brief ---\n" + reply + "\n-----------------");
  say(`words: ${reply.split(/\s+/).filter(Boolean).length}, lines: ${reply.split("\n").filter((line) => line.trim() !== "").length}`);
  // The limits worker settles the run's tokens within a look or two.
  for (let tries = 0; tries < 12; tries += 1) {
    const limits = await control.botLimits("chief");
    const cost = limits.ok && briefId !== null ? ((limits.value as unknown as { routineCosts?: Record<string, unknown> }).routineCosts?.[briefId] ?? null) : null;
    if (cost !== null) {
      say(`cost: ${JSON.stringify(cost)}`);
      break;
    }
    await sleep(10_000);
  }
  exit = 0;
} catch (error) {
  say(`stopped: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  try {
    openbots("stop");
  } catch {}
  if (!values.keep) {
    // The copied sandbox tools and the launcher's zdotdir are read-only: writable first, then gone.
    execFileSync("chmod", ["-R", "u+w", scratch]);
    removeState(scratch);
  }
  process.exit(exit);
}
