#!/usr/bin/env node
// A server restart in the middle of a streamed reply (qa-fresh Q-05): a Bot, a long reply, then
// `openbots restart` once its first words are on screen, then what the chat holds afterwards.
// Fake agent by default (`/slow …`). `--real`: claude-bots on its Haiku, one owner message (the
// launcher must be running with --with-claude; the restart keeps it). Prints one JSON line: the
// runs, every message (role, who made it, its first words) and the checks; `--thread-out <file>`
// writes the messages in full. Exit 1 when a check fails.
//
//   node scripts/qa/restart-mid-reply-e2e.ts --root /tmp/qa-restart [--port 4773] [--after-ms 5000] [--wait-ms 40000] [--real]
//
// Never points anywhere but this install's own server: the tokens come from `openbots --dev token`
// and this install's control dir.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { botsProviderInstanceConfig, cheapestClaudeModel } from "../../packages/t3-adapter/src/botsInstance.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const launcher = path.join(repo, "apps/openbots/bin/openbots.mjs");
const { values } = parseArgs({
  options: {
    root: { type: "string" },
    port: { type: "string", default: process.env.OPEN_BOTS_SERVER_PORT ?? "4773" },
    "control-port": { type: "string", default: process.env.OPEN_BOTS_CONTROL_PORT ?? "4779" },
    "after-ms": { type: "string", default: "5000" },
    "wait-ms": { type: "string", default: "40000" },
    "thread-out": { type: "string" },
    real: { type: "boolean", default: false },
  },
});
if (["3773", "3774"].includes(values.port)) throw new Error("ports 3773/3774 belong to the user's live T3");
if (!values.root) throw new Error("--root <scratch dir> is required (never ~/.t3)");

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const SCOPES = ["orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write"];
let cached: { token: string; at: number } | null = null;
const t3 = () => {
  if (cached === null || Date.now() - cached.at > 10 * 60_000) {
    const out = execFileSync(process.execPath, [launcher, "--dev", "token", "--json", ...SCOPES.flatMap((scope) => ["--scope", scope])], { encoding: "utf8" });
    cached = { token: (JSON.parse(out) as { token: string }).token, at: Date.now() };
  }
  return { url: `http://127.0.0.1:${values.port}`, token: cached.token };
};

/** claude-bots on and signed in, on its Haiku (never a bigger model). */
async function claudeHaiku(): Promise<{ instanceId: string; model: string }> {
  const dir = process.env.OPEN_BOTS_DEV_DIR ?? path.join(process.env.HOME ?? "", "opne-bots-dev");
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(dir, "control", "token"), "utf8").trim() });
  const provider = await control.ensureBotsProvider();
  if (!provider.ok) throw new Error(`bots provider: ${provider.error}`);
  await withT3Script(t3(), (client) => client.upsertProviderInstance("claude-bots", botsProviderInstanceConfig(provider.value.configDir, provider.value.providerEnvironment, true)));
  const deadline = Date.now() + 300_000;
  for (;;) {
    await withT3Script(t3(), (client) => client.refreshProvider("claude-bots"));
    const claude = (await withT3Script(t3(), (client) => client.providers)).find((entry) => entry.instanceId === "claude-bots");
    // "unknown": the account check failed on this host (a Bedrock profile has no account), which
    // doesn't stop a turn; a turn that can't run costs nothing.
    if (claude?.authStatus === "authenticated" || (claude?.installed === true && claude.authStatus === "unknown" && claude.models.length > 0)) {
      const info = await control.botsProvider();
      const allowed = info.ok && info.value.models?.restricted ? info.value.models.available : null;
      const haiku = (info.ok ? (info.value.models?.hostHaiku ?? null) : null) ?? cheapestClaudeModel(claude.models.filter((model) => allowed === null || allowed.includes(model.slug)));
      if (haiku === null || !/haiku/i.test(haiku)) throw new Error(`no Haiku on claude-bots (${haiku ?? "none"}): not spending a bigger model`);
      return { instanceId: "claude-bots", model: haiku };
    }
    if (Date.now() > deadline) throw new Error(`claude-bots isn't signed in (${claude?.authStatus ?? "missing"}); no model call was made`);
    await sleep(10_000);
  }
}

const model = values.real ? await claudeHaiku() : { instanceId: "fake", model: "default" };
const slug = `restart-${Date.now().toString(36)}`;
const workspaceRoot = path.join(path.resolve(values.root), slug);
const bot = { specVersion: 1, id: slug, version: "1.0.0", name: "Restart Check", description: "A restart in the middle of a reply.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa" } };
const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: bot.name }));
await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", `${JSON.stringify(bot, null, 2)}\n`));
const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: bot.name, model, runtimeMode: "approval-required" }));
await withT3Script(t3(), (client) => client.pinThread(threadId));

const prompt = values.real
  ? "Write 500 words on the history of the umbrella. Plain paragraphs. No tools."
  : `/slow ${Array.from({ length: 60 }, (_, index) => `word${index + 1}`).join(" ")}`;
await withT3Script(t3(), (client) => client.send(threadId, prompt));
// "5 s into the reply" counts from the send, and the restart also waits for the first words on
// screen (a loaded host can take longer than that to start the turn).
const sentAt = Date.now();
const streamedText = async () =>
  (await withT3Script(t3(), (client) => client.threadChat(threadId))).items.map((item) => (item.kind === "assistant" ? item.text : "")).join("");
let streamed = "";
while (Date.now() - sentAt < 120_000) {
  streamed = await streamedText();
  if (streamed.length > 0 && Date.now() - sentAt >= Number(values["after-ms"])) break;
  await sleep(250);
}
const restartAt = new Date().toISOString();
execFileSync(process.execPath, [launcher, "--dev", "restart", "--quiet", ...(values.real ? ["--with-claude"] : [])], { stdio: "ignore" });
cached = null;
await sleep(Number(values["wait-ms"]));

const raw = (await withT3Script(t3(), (client) => client.threadProjectionJson(threadId))) as { runs: ReadonlyArray<{ id: string; status: string }>; messages: ReadonlyArray<Record<string, unknown>> };
const messages = raw.messages.map((message) => ({ role: String(message.role), createdBy: message.createdBy ?? null, creationSource: message.creationSource ?? null, text: String(message.text ?? "") }));
if (values["thread-out"]) fs.writeFileSync(values["thread-out"], messages.map((message) => `${message.role} ${message.createdBy}/${message.creationSource} ${JSON.stringify(message.text)}`).join("\n") + "\n");
const runs = raw.runs.map((run) => ({ id: run.id, status: run.status }));
const assistant = messages.filter((message) => message.role === "assistant");
const checks = {
  textOnScreenAtRestart: streamed.length > 0,
  // One run: the owner's. A second is a turn the server started by itself.
  noTurnNobodyAsked: runs.length === 1,
  noDeliveryClaim: !assistant.some((message) => /deliver|in full|finished/i.test(message.text)),
  cutReplyKept: assistant.length === 1 && assistant[0]!.text.length >= streamed.length,
};
process.stdout.write(
  `${JSON.stringify({ threadId, projectId, model, restartAt, streamedChars: streamed.length, runs, messages: messages.map((message) => ({ ...message, text: message.text.slice(0, 140), length: message.text.length })), checks })}\n`,
);
process.exit(Object.values(checks).every(Boolean) ? 0 : 1);
