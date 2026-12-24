#!/usr/bin/env node
// CP-01 end to end through REAL T3 with a STUB model (no model call, no credentials, no browser):
// a Codex Bot gets the Computer while the launcher, T3 and codex-bots' one app-server keep running.
// A private throwaway T3 (this checkout's launcher, a scratch state dir under the dev root, T3 on
// --t3-port, its control API on --control-port; never 3773/3774 or the shared 4773/4779) runs
// codex-bots on the native Codex binary with `model_provider` at a loopback Responses stub.
//   1. a turn in the Bot's home chat with the Computer off: no computer tools, no
//      [mcp_servers.computer] in config.toml;
//   2. PUT /v1/bots/:bot/computer {enabled: true} (bot-web's switch): config.toml gets the server,
//      and the next turn in the same chat is offered the computer's tools (the launcher restarted
//      the chat's quiet session; T3's resume reads config.toml again);
//   3. a new chat of the Bot gets them too;
//   4. off: the table goes, and the home chat's next turn has no computer tools.
// verify:computer-offline h-late measures the Codex half (a loaded thread keeps its old set).
//
//   node scripts/qa/codex-computer-e2e.ts [--t3-port 4891 --control-port 4892] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { CODEX_BOTS_INSTANCE_ID, codexBotsProviderInstanceConfig } from "../../packages/t3-adapter/src/codexBots.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
import { devRoot } from "../lib/ownHome.mjs";
import { findNativeCodex, freePort, oldCodexGap, requestTools, startResponsesStub } from "../lib/codexOffline.mjs";
import { ownFolder, reapOwnProcesses } from "../lib/ownProcesses.mjs";
import { recordCarriedTools } from "../lib/privateStack.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4891" },
    "control-port": { type: "string", default: "4892" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779 the shared server)`);
}
const native = findNativeCodex({}) as { bin: string; version: string } | null;
if (native === null) {
  console.log("no native Codex here: nothing to check");
  process.exit(2);
}
// Not under /tmp: Codex refuses its helper aliases in a CODEX_HOME there (verify:codex-bots-offline).
const scratchRoot = path.join(devRoot(), "scratch");
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = ownFolder(path.join(scratchRoot, "codex-computer-e2e-"));
fs.chmodSync(scratch, 0o700);
// OpenBots' own bwrap, as on an install: Codex Bots are stopped on Codex's bundled one.
recordCarriedTools(path.join(scratch, "tools"));
const env: Record<string, string | undefined> = {
  ...process.env,
  PATH: `${path.dirname(native.bin)}${path.delimiter}${process.env.PATH ?? ""}`,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_SERVER_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
};
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_T3_PORT", "CODEX_HOME"]) delete env[name];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
// Set when the run failed because this host's Codex is too old to run codex-bots (oldCodexGap): exit 2.
let hostGap: string | null = null;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : JSON.stringify(detail);
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 700)})` : ""}`);
};

const stubPort = await freePort();
const stub = await startResponsesStub({ port: stubPort, turns: Array.from({ length: 50 }, () => [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "ok" }] }]) });
let t3Token = "";
let t3Admin = "";
const t3 = (admin = false) => ({ url: `http://127.0.0.1:${values["t3-port"]}`, token: admin ? t3Admin : t3Token });
const codexHome = path.join(scratch, "codex-bots");
const toml = () => fs.readFileSync(path.join(codexHome, "config.toml"), "utf8");
const hasTable = () => /^\[mcp_servers\.computer\]$/m.test(toml());

try {
  say(`private T3 on :${values["t3-port"]}, control API :${values["control-port"]}, stub model :${stubPort}, Codex ${native.version} (${native.bin}); state ${scratch}`);
  fs.mkdirSync(codexHome, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(codexHome, "config.toml"), `model = "stub-model"\nmodel_provider = "stub"\n\n[model_providers.stub]\nname = "stub"\nbase_url = "http://127.0.0.1:${stubPort}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n`, { mode: 0o600 });
  openbots("start", "--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--with-codex");
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  t3Token = (JSON.parse(openbots("token", "--json")) as { token: string }).token;
  t3Admin = (JSON.parse(openbots("token", "--json", "--scope", "providers:manage", "--scope", "orchestration:operate", "--scope", "orchestration:read")) as { token: string }).token;
  // Set up codex-bots as bot-web's Set up does: the launcher's ensure, then the instance, then a refresh.
  const ensured = await control.ensureCodexBots();
  if (!ensured.ok) throw new Error(`ensure: ${ensured.error}`);
  await withT3Script(t3(true), (client) => client.upsertProviderInstance(CODEX_BOTS_INSTANCE_ID, codexBotsProviderInstanceConfig(ensured.value.codexHome, ensured.value.providerEnvironment, true)));
  await withT3Script(t3(true), (client) => client.refreshProvider(CODEX_BOTS_INSTANCE_ID));

  const slug = "computer-qa";
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const folder = path.join(listing.value.root, slug);
  await control.createBotFolder(slug);
  const MODEL = { instanceId: CODEX_BOTS_INSTANCE_ID, model: "stub-model" };
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Computer QA", description: "QA Bot for the Computer on Codex.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa codex-computer-e2e" } };
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: spec.name }));
  await withT3Script(t3(), (client) => client.writeFile(folder, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
  await withT3Script(t3(), (client) => client.writeFile(folder, "AGENTS.md", "# Computer QA\n\nBe brief.\n"));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: MODEL, runtimeMode: "approval-required" }));
  const environmentId = ((await (await fetch(`http://127.0.0.1:${values["t3-port"]}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const saved = await control.putBotState(slug, botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, spec: spec as never, model: MODEL, now: new Date().toISOString() })), { create: true });
  check("setup: a Bot on codex-bots", saved.ok, saved.ok ? undefined : saved.error);
  await control.ensureCodexBots();

  const chatOf = (thread: string) => withT3Script(t3(), (client) => client.threadChat(thread)) as Promise<ThreadChatView>;
  /** One turn in `thread`: the computer tools of the model requests it made. */
  const turn = async (thread: string, text: string) => {
    const before = (await chatOf(thread)).runs.length;
    const asked = stub.modelRequests().length;
    await withT3Script(t3(), (client) => client.send(thread, text));
    const deadline = Date.now() + 90_000;
    for (;;) {
      const chat = await chatOf(thread);
      const run = chat.runs.at(-1);
      if (chat.runs.length > before && run && ["completed", "failed", "interrupted", "cancelled"].includes(run.status) && !chat.activity.working) {
        const tools = stub.modelRequests().slice(asked).flatMap((_: unknown, index: number) => (requestTools(stub, asked + index) as Array<string>).filter((name) => name.startsWith("mcp__computer/")));
        return { status: run.status, requests: stub.modelRequests().length - asked, tools: [...new Set(tools)] };
      }
      if (Date.now() > deadline) throw new Error(`no end for "${text}"`);
      await sleep(400);
    }
  };

  const off = await turn(threadId, "hello");
  check("1: with the Computer off, a turn has no computer tools and config.toml no [mcp_servers.computer]", off.status === "completed" && off.requests > 0 && off.tools.length === 0 && !hasTable(), off);

  const on = await control.computer.setEnabled(slug, true);
  check("2: the switch turns the Computer on", on.ok && on.value.enabled === true, on.ok ? { enabled: on.value.enabled } : on.error);
  check("2: config.toml has [mcp_servers.computer] at once (the route ensures codex-bots too)", hasTable(), toml().split("\n").filter((line) => line.includes("computer")).slice(0, 4));
  // The restart is asked right after the switch answers (the chat is quiet): give it a moment.
  await sleep(1500);
  const same = await turn(threadId, "use your browser");
  check("2: the same chat's next turn is offered the computer's tools (no launcher restart)", same.status === "completed" && same.tools.includes("mcp__computer/preview_status") && same.tools.includes("mcp__computer/preview_confirm"), same);

  const sideId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: "Side chat", model: MODEL, runtimeMode: "approval-required" }));
  const side = await turn(sideId, "a new chat");
  check("3: a new chat of the Bot is offered them too", side.status === "completed" && side.tools.includes("mcp__computer/preview_status"), side);

  const offAgain = await control.computer.setEnabled(slug, false);
  check("4: the switch turns it off, and config.toml drops the table", offAgain.ok && offAgain.value.enabled === false && !hasTable(), offAgain.ok ? { enabled: offAgain.value.enabled } : offAgain.error);
  await sleep(1500);
  const after = await turn(threadId, "and now");
  check("4: the home chat's next turn has no computer tools", after.status === "completed" && after.tools.length === 0, after);
  say(`stub model requests: ${stub.modelRequests().length} (no model was called)`);
} catch (error) {
  failures += 1;
  say(`FAIL  ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
} finally {
  try {
    openbots("stop");
  } catch {
    // not running
  }
  hostGap = failures > 0 ? oldCodexGap(native, scratch) : null;
  await stub.close();
  const reaped = reapOwnProcesses(scratch);
  if (reaped.length > 0) say(`stopped ${reaped.length} leftover process(es) of this run`);
  if (values.keep) say(`kept ${scratch}`);
  else removeState(scratch);
}
if (hostGap !== null) {
  // This host's Codex can't run codex-bots at all: the checks above say nothing about OpenBots.
  say(`SKIP  ${hostGap}`);
  process.exit(2);
}
say(failures === 0 ? "codex computer e2e: all checks passed" : `codex computer e2e: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
