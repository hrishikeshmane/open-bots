#!/usr/bin/env node
// Changelog wave 1 on REAL Claude (research 25 §6.2 Tidy up, §6.5 @everyone), the fake-model
// e2es' (fresh-start-e2e.ts, rooms-e2e.ts) two owner actions with the fewest model calls, on Haiku:
//   1. Tidy up: a Bot's home chat gets one short turn ("Reply with just OK."), then T3's own
//      `/compact` the way bot-web's Tidy up sends it (TIDY_UP_COMMAND, a `start` send of its own).
//      Checks: a completed compaction item (and the session transcript's compact boundary), the
//      run completed with no error, and the token counts before/after as T3 reports them.  2 calls.
//   2. One `@everyone` in a room of two Claude Bots, posted through the launcher's rooms API as the
//      web app does. Checks: both answered (the lead never passes: after @everyone it always answers), the lead last, the lead's envelope carried the other's
//      reply (its digest; a `<since>` only when the room said something before), per-turn tokens
//      and about how many the catch-up added.                                                    2 calls.
// On a PRIVATE throwaway server, as rooms-isolation-real.ts: this checkout's launcher with
// --with-claude, a scratch state under ~/opne-bots-dev/scratch, its own ports; this host's settings
// (the dev root's host.env, read only) applied; every card declined. No retries with more calls: an
// inconclusive step is reported. Exit: 0 pass, 1 fail, 2 not ready (or --dry-run: no model call).
//
// `--room-only`: step 2 alone (2 calls), each reply printed whole, the lead's envelope checked for its line.
//
//   node scripts/qa/changelog-wave1-real.ts [--t3-port 4761 --control-port 4762] [--dry-run] [--keep] [--room-only]
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { listTranscripts } from "../../apps/openbots/src/control/mcpPolicy.mjs";
import { readHostEnv } from "../../apps/openbots/src/serviceEnv.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { LEAD_AFTER_OTHERS_LINE } from "../../packages/bot-kit/src/rooms/envelope.ts";
import { TIDY_UP_COMMAND } from "../../packages/bot-kit/src/chat/maintenance.ts";
import { makeControlClient, type RoomLine } from "../../packages/bot-kit/src/control/index.ts";
import { botsProviderInstanceConfig, cheapestClaudeModel } from "../../packages/t3-adapter/src/botsInstance.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";
import { devRoot, realHome } from "../lib/ownHome.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4761" },
    "control-port": { type: "string", default: "4762" },
    "dry-run": { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
    "room-only": { type: "boolean", default: false },
  },
});
const RESERVED = ["3773", "3774", "4773", "4779", "5174", "4883", "4889", "5284", "4983", "4989", "5384", "5083", "5089", "5484", "4412"];
for (const port of [values["t3-port"], values["control-port"]]) {
  if (RESERVED.includes(port!)) throw new Error(`port ${port} is not this run's`);
}
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  say(`${ok ? "PASS" : "FAIL"}  ${name}${detail === undefined ? "" : `  ${JSON.stringify(detail).slice(0, 1200)}`}`);
};

const scratchRoot = path.join(devRoot(), "scratch");
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(scratchRoot, "cw1-real-")));
fs.chmodSync(scratch, 0o700);
const devTools = path.join(devRoot(), "tools");
if (fs.existsSync(path.join(devTools, "sandbox-tools.json"))) fs.cpSync(devTools, path.join(scratch, "tools"), { recursive: true });
const host = readHostEnv(resolveLayout({ dev: true, home: realHome() }));
const env: Record<string, string | undefined> = { ...process.env, ...host, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_T3_PORT", "OPEN_BOTS_HOME", "CODEX_HOME", "OPEN_BOTS_DEV_FAKE_COMPACT"]) delete env[name];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
let cached: { token: string; at: number } | null = null;
const t3 = () => {
  if (cached === null || Date.now() - cached.at > 10 * 60_000) {
    const scopes = ["orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write"];
    cached = { token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token, at: Date.now() };
  }
  return { url: t3Url, token: cached.token };
};

type Usage = { input: number | undefined; cached: number | undefined; cacheCreation: number | undefined; output: number | undefined; used: number | undefined; max: number | null };
type Projection = {
  runs: Array<{ id: string; status: string }>;
  messages: Array<{ role: string; text: string; creationSource?: string }>;
  providerTurns: Array<{ status: string; completedAt: string | null; tokenUsage?: { usedTokens: number; maxTokens?: number | null; inputTokens?: number; cachedInputTokens?: number; outputTokens?: number }; turnTokenUsage?: { inputTokens?: number; outputTokens?: number; cachedInputTokens?: number; cacheCreationTokens?: number } }>;
  turnItems: Array<{ type: string; status?: string; beforeTokenCount?: number; afterTokenCount?: number; summary?: string; failure?: unknown }>;
};
const usageOf = (turn: Projection["providerTurns"][number] | undefined): Usage | null =>
  turn === undefined
    ? null
    : { input: turn.turnTokenUsage?.inputTokens, cached: turn.turnTokenUsage?.cachedInputTokens, cacheCreation: turn.turnTokenUsage?.cacheCreationTokens, output: turn.turnTokenUsage?.outputTokens, used: turn.tokenUsage?.usedTokens, max: turn.tokenUsage?.maxTokens ?? null };
/** Everything a turn read: T3's `inputTokens` already counts the cache reads and writes in it. */
const totalIn = (usage: Usage | null) => (usage === null ? null : (usage.input ?? null));

let exit = 1;
let realCalls = 0;
const tokens: Record<string, unknown> = {};
try {
  say(`private server :${values["t3-port"]} (control :${values["control-port"]}), state ${scratch}; host settings: ${Object.keys(host).join(", ") || "none"}`);
  openbots("start", "--no-web", "--with-claude", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const provider = await control.ensureBotsProvider();
  if (!provider.ok) throw new Error(`bots provider: ${provider.error}`);
  await withT3Script(t3(), (client) => client.upsertProviderInstance("claude-bots", botsProviderInstanceConfig(provider.value.configDir, provider.value.providerEnvironment, true)));
  await withT3Script(t3(), (client) => client.refreshProvider("claude-bots"));
  let model: { instanceId: string; model: string } | null = null;
  let supportsCompact: boolean | null = null;
  const deadline = Date.now() + 480_000;
  for (;;) {
    const list = await withT3Script(t3(), (client) => client.providers);
    const claude = list.find((entry) => entry.instanceId === "claude-bots");
    if (claude?.authStatus === "authenticated") {
      const info = await control.botsProvider();
      const allowed = info.ok && info.value.models?.restricted ? info.value.models.available : null;
      const hostHaiku = info.ok ? (info.value.models?.hostHaiku ?? null) : null;
      const haiku = hostHaiku ?? cheapestClaudeModel(claude.models.filter((candidate) => allowed === null || allowed.includes(candidate.slug)));
      if (haiku === null) throw new Error("no Haiku on claude-bots: not spending a bigger model");
      model = { instanceId: "claude-bots", model: haiku };
      supportsCompact = (claude as { supportsCompact?: boolean }).supportsCompact ?? null;
      break;
    }
    if (Date.now() > deadline) {
      say(`not ready: claude-bots isn't logged in (${claude?.authStatus ?? "missing"} ${claude?.message ?? ""}); no model call was made`);
      exit = 2;
      throw new Error("not ready");
    }
    await sleep(15_000);
    await withT3Script(t3(), (client) => client.refreshProvider("claude-bots"));
  }
  say(`model: ${model.model}`);
  check("bot-web offers Tidy up on this model (the provider says it supports compact)", supportsCompact === true, { supportsCompact });

  // ---- three Claude Bots: one for Tidy up, two for the room ----------------------------------------
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(listing.error);
  const makeBot = async (slug: string, name: string) => {
    const folder = path.join(listing.value.root, slug);
    const created = await control.createBotFolder(slug);
    if (!created.ok) throw new Error(`folder ${slug}: ${created.error}`);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: "Checks changelog wave 1 on a real model.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Answer in one short sentence." }, provenance: { createdWith: "open-bots qa changelog-wave1-real" } };
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: name }));
    await withT3Script(t3(), (client) => client.writeFile(folder, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
    await withT3Script(t3(), (client) => client.writeFile(folder, "AGENTS.md", `# ${name}\n\nAnswer in one short sentence. Use no tools. Never explain.\n`));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model: model!, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const saved = await control.putBotState(slug, botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, spec: spec as never, model: model!, now: new Date().toISOString() })), { create: true });
    if (!saved.ok) throw new Error(`state ${slug}: ${saved.error}`);
    return { folder, threadId };
  };
  const tidy = await makeBot("tidy", "Tidy");
  await makeBot("chief", "Chief");
  await makeBot("writer", "Writer");
  await control.ensureBotsProvider();
  await sleep(1500);
  const made = await control.rooms.create({ name: "Pair", bots: ["chief", "writer"], lead: "chief", budget: 400_000 });
  if (!made.ok) throw new Error(`room: ${made.error}`);
  const room = made.value;
  check("the room has two Bots, Chief the lead, each with a seat", room.members.length === 2 && room.members.find((member) => member.role === "lead")?.slug === "chief" && room.members.every((member) => member.threadId !== null), room.members);
  if (values["dry-run"]) {
    exit = 2;
    throw new Error("dry run: no model call made");
  }

  const cards: Array<string> = [];
  const declineCards = async (threadId: string) => {
    const chat = await withT3Script(t3(), (client) => client.threadChat(threadId));
    for (const approval of chat.pending.approvals) {
      if (!approval.live || cards.includes(approval.requestId)) continue;
      cards.push(approval.requestId);
      say(`  card ${approval.requestKind} -> decline`);
      await withT3Script(t3(), (client) => client.respond(threadId, approval.requestId, "decline"));
    }
    return chat;
  };
  const projection = async (threadId: string) => (await withT3Script(t3(), (client) => client.threadProjectionJson(threadId))) as Projection;
  /** Waits for the chat's runs to settle (cards declined meanwhile); the newest run's status, or null on a timeout. */
  const settle = async (threadId: string, runsBefore: number, ms = 300_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const chat = await declineCards(threadId);
      const view = await projection(threadId);
      const newest = view.runs.at(-1);
      if (!chat.activity.working && view.runs.length > runsBefore && newest && ["completed", "failed", "interrupted", "cancelled", "rolled_back"].includes(newest.status)) return { chat, view, status: newest.status };
      if (Date.now() > end) return { chat, view, status: null };
      await sleep(2000);
    }
  };

  if (!values["room-only"]) {
    // ---- 1. Tidy up ---------------------------------------------------------------------------------
    say("---- 1. Tidy up: one short turn, then /compact");
    realCalls += 1;
    await withT3Script(t3(), (client) => client.send(tidy.threadId, "Reply with just OK."));
    const first = await settle(tidy.threadId, 0);
    const okReply = first.chat.items.filter((item) => item.kind === "assistant").map((item) => (item as { text?: string }).text ?? "").join(" ");
    const before = { turn: usageOf(first.view.providerTurns.at(-1)), context: first.chat.context ? { used: first.chat.context.usedTokens, max: first.chat.context.maxTokens } : null };
    say(`  reply: ${okReply.slice(0, 200)}  usage: ${JSON.stringify(before)}`);
    check("1: the short turn completed with a reply", first.status === "completed" && okReply.trim().length > 0, { status: first.status, okReply: okReply.slice(0, 120) });
    // bot-web's Tidy up: `send(TIDY_UP_COMMAND, { dispatchMode: "start" })`, a turn of its own (lib/bots/tidyUp.ts tidyUpChat).
    realCalls += 1;
    const runsBefore = first.view.runs.length;
    await withT3Script(t3(), (client) => client.send(tidy.threadId, TIDY_UP_COMMAND, { mode: "start" }));
    const compacted = await settle(tidy.threadId, runsBefore);
    const compactions = compacted.view.turnItems.filter((item) => item.type === "compaction");
    const done = compactions.filter((item) => item.status === "completed");
    const errors = compacted.view.turnItems.filter((item) => item.type === "error");
    const compactTurn = compacted.view.providerTurns.at(-1);
    const after = { turn: usageOf(compactTurn), context: compacted.chat.context ? { used: compacted.chat.context.usedTokens, max: compacted.chat.context.maxTokens, compactions: compacted.chat.context.compactions } : null, item: done.at(-1) ? { before: done.at(-1)!.beforeTokenCount ?? null, after: done.at(-1)!.afterTokenCount ?? null } : null };
    say(`  compaction items: ${JSON.stringify(compactions.map((item) => ({ status: item.status, before: item.beforeTokenCount, after: item.afterTokenCount, summary: (item.summary ?? "").slice(0, 120) })))}`);
    say(`  usage after: ${JSON.stringify(after)}`);
    const transcripts = listTranscripts(provider.value.configDir, { cwds: [tidy.folder, fs.realpathSync(tidy.folder)] });
    const boundary = transcripts.some(({ file }) => fs.readFileSync(file, "utf8").split("\n").some((line) => line.includes('"compact_boundary"') || /"isCompactSummary"\s*:\s*true/.test(line)));
    check("1: the /compact run completed (T3 took it as a compaction, not a message)", compacted.status === "completed", { status: compacted.status, runs: compacted.view.runs.map((run) => run.status) });
    check("1: T3 recorded a completed compaction", done.length > 0, compactions);
    check("1: the session's transcript has a compact boundary", boundary, { transcripts: transcripts.length });
    check("1: the chat isn't broken: no error item, no error on the chat", errors.length === 0 && !compacted.chat.activity.lastError && compacted.chat.sync.error === null, { errors, lastError: compacted.chat.activity.lastError, sync: compacted.chat.sync });
    check("1: no /compact bubble from the model (it never answered the text as a message)", !compacted.view.messages.some((message) => message.role === "assistant" && /\/compact/.test(message.text)));
    tokens.tidyUp = { okTurn: before, compact: after };
  }

  // ---- 2. @everyone in a room of two --------------------------------------------------------------
  say("---- 2. @everyone in a room of two");
  const id = `rm_${Date.now().toString(32).toUpperCase().padStart(10, "0").replace(/[ILOU]/g, "0")}${"1".padStart(16, "0")}`;
  const text = "@everyone in one short sentence, what is one thing a launch post needs?";
  const posted = await control.rooms.post(room.slug, { id, text });
  if (!posted.ok) throw new Error(`post: ${posted.error}`);
  const postedAt = Date.now();
  const end = postedAt + 480_000;
  let replies: Array<RoomLine> = [];
  let events: Array<RoomLine> = [];
  for (;;) {
    const viewNow = await control.rooms.get(room.slug);
    if (viewNow.ok) for (const member of viewNow.value.members) if (member.threadId) await declineCards(member.threadId);
    const log = await control.rooms.log(room.slug);
    const exchange = log.ok ? log.value.filter((line) => line.rootId === id) : [];
    replies = exchange.filter((line) => line.kind === "reply");
    events = exchange.filter((line) => line.kind === "event");
    const idle = viewNow.ok && viewNow.value.working === null && viewNow.value.pending.length === 0 && viewNow.value.queued.length === 0;
    if ((replies.length >= 2 && idle) || (idle && events.length > 0 && Date.now() - postedAt > 30_000)) break;
    if (Date.now() > end) break;
    await sleep(2000);
  }
  const order = replies.map((line) => (line.author.kind === "bot" ? line.author.slug : "?"));
  say(`  replies: ${JSON.stringify(replies.map((line) => [line.author.kind === "bot" ? line.author.slug : "?", line.text.slice(0, 160)]))}`);
  if (events.length > 0) say(`  events: ${JSON.stringify(events.map((line) => [line.event?.code, line.text.slice(0, 160)]))}`);
  for (const line of replies) say(`  ${line.author.kind === "bot" ? line.author.slug : "?"} said, whole:\n${line.text}`);
  // After @everyone the lead always answers the owner (a silent lead reads as ignoring them): a pass is a failure here.
  const passed = events.filter((line) => line.event?.code === "passed").map((line) => line.text);
  check("2: both Bots answered, the lead never passed (NO_REPLY) after @everyone", new Set(order).size === 2 && passed.length === 0, { order, passed });
  check("2: the lead answered last, after Writer", order.length === 2 && order[0] === "writer" && order[1] === "chief", order);
  const roomAfter = await control.rooms.get(room.slug);
  const seat = (slug: string) => (roomAfter.ok ? roomAfter.value.members.find((member) => member.slug === slug)?.threadId : null) ?? room.members.find((member) => member.slug === slug)!.threadId!;
  const chiefView = await projection(seat("chief"));
  const writerView = await projection(seat("writer"));
  // The model calls this message made: every seat run since the post.
  realCalls += chiefView.runs.length + writerView.runs.length;
  const chiefEnvelope = chiefView.messages.filter((message) => message.role === "user").at(-1)?.text ?? "";
  const writerEnvelope = writerView.messages.filter((message) => message.role === "user").at(-1)?.text ?? "";
  const digest = /<digest-[0-9a-f]{8}[^>]*>([\s\S]*?)<\/digest-/.exec(chiefEnvelope)?.[1] ?? "";
  const since = /<since-[0-9a-f]{8}[^>]*>([\s\S]*?)<\/since-/.exec(chiefEnvelope)?.[1] ?? "";
  const writerReply = replies.find((line) => line.author.kind === "bot" && line.author.slug === "writer")?.text ?? "";
  const carried = writerReply.trim().length > 0 && (digest + since).includes(writerReply.trim().slice(0, 40));
  say(`  lead's envelope (${chiefEnvelope.length} chars): digest ${digest.length} chars, since ${since.length} chars`);
  check("2: the lead's envelope carried Writer's reply (its digest or <since>)", /<from-[0-9a-f]{8} kind="bot"/.test(digest + since) && carried, chiefEnvelope.slice(0, 900));
  check("2: the lead's envelope tells it to always answer, add what's missing, never restate", chiefEnvelope.includes(LEAD_AFTER_OTHERS_LINE));
  const chiefUsage = usageOf(chiefView.providerTurns.at(-1));
  const writerUsage = usageOf(writerView.providerTurns.at(-1));
  const chiefIn = totalIn(chiefUsage);
  const writerIn = totalIn(writerUsage);
  tokens.room = {
    writer: writerUsage,
    chief: chiefUsage,
    envelopeChars: { writer: writerEnvelope.length, chief: chiefEnvelope.length },
    catchUpChars: digest.length + since.length,
    catchUpTokensEstimate: Math.round((digest.length + since.length) / 4),
    leadInputMinusMember: chiefIn !== null && writerIn !== null ? chiefIn - writerIn : null,
    budget: roomAfter.ok ? roomAfter.value.budget : null,
  };
  say(`  tokens: ${JSON.stringify(tokens.room)}`);
  check("2: T3 reported both seats' tokens", chiefIn !== null && chiefIn > 0 && writerIn !== null && writerIn > 0, { chiefUsage, writerUsage });
  check("2: no card was raised (every card is declined)", cards.length === 0, cards);
  exit = failures === 0 ? 0 : 1;
} catch (error) {
  if (exit !== 2) {
    exit = 1;
    check("the run", false, String((error as Error)?.stack ?? error));
  } else say(String((error as Error)?.message ?? error));
} finally {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (values.keep) say(`kept ${scratch}`);
  else removeState(scratch);
}
say(`summary: ${JSON.stringify({ realCalls, failures, exit, tokens })}`);
process.exit(exit);
