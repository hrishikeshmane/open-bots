#!/usr/bin/env node
// Handoffs phase 1, gating measurement (b), Fable r1 change 2: does a restarted session drop
// "Allow this session" grants, on REAL Claude (claude-bots) and REAL Codex (codex-bots)? Three
// real turns per provider, six at most:
//   T1 (the owner): a command (and, on Claude, a Write) asks; it is answered Allow this session
//      (`acceptForSession`: T3 turns it into Claude's session `addRules` / `setMode`, Codex's
//      `approved_for_session`);
//   T2 (the owner, the same session; the control): the same command must NOT ask;
//   T3 (a handoff delivery, exactly as the worker delivers: reserve, restart, verify, release,
//      verify; adapter delivery.ts): the same command must ask again.
// On a PRIVATE throwaway server: this checkout's launcher with --with-claude --with-codex, a
// scratch state under ~/opne-bots-dev/scratch (Codex refuses its helper aliases in a CODEX_HOME
// under /tmp), its own ports. Never the shared 4773/4779 or the user's 3773/3774. The bots
// instances get their logins the way bot-web's Set up does (the launcher's env pointers; nothing
// is copied). Every other card is declined.
//
//   node scripts/qa/handoff-session-allow-real.ts [--provider claude|codex|both] [--t3-port 4895 --control-port 4896] [--dry-run] [--keep]
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { botsProviderInstanceConfig, cheapestClaudeModel } from "../../packages/t3-adapter/src/botsInstance.ts";
import { codexBotsInstanceEnvironment, codexBotsProviderInstanceConfig } from "../../packages/t3-adapter/src/codexBots.ts";
import { deliveryReadiness, reservationCheck, startCheck } from "../../packages/t3-adapter/src/delivery.ts";
import { linkApprovalTool } from "../../packages/t3-adapter/src/policy.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { checkApprovalDecision } from "../../packages/t3-adapter/src/thread.ts";
import type { ChatPendingApproval, ThreadChatView } from "../../packages/t3-adapter/src/types.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    provider: { type: "string", default: "both" },
    "t3-port": { type: "string", default: "4895" },
    "control-port": { type: "string", default: "4896" },
    "dry-run": { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's`);
}
const providers = values.provider === "both" ? ["claude", "codex"] : [values.provider!];
const maxTurns = Number(process.env.OPEN_BOTS_QA_MAX_TURNS ?? 6);
const scratchRoot = path.join(os.homedir(), "opne-bots-dev", "scratch");
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(scratchRoot, "handoff-real-")));
fs.chmodSync(scratch, 0o700);
// The sandbox tools (bwrap, socat and their manifest) from the dev install: the sandbox is required (rules-e2e does the same).
const devTools = path.join(os.homedir(), "opne-bots-dev", "tools");
if (fs.existsSync(path.join(devTools, "sandbox-tools.json"))) fs.cpSync(devTools, path.join(scratch, "tools"), { recursive: true });
const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_T3_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
delete env.OPEN_BOTS_T3_HOME;
delete env.OPEN_BOTS_SERVER_HOME;
delete env.OPEN_BOTS_SERVER_PORT;
delete env.CODEX_HOME;
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
let turns = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  say(`${ok ? "PASS" : "FAIL"}  ${name}${detail === undefined ? "" : `  ${JSON.stringify(detail).slice(0, 900)}`}`);
};
const info = (name: string, detail: unknown) => say(`INFO  ${name}  ${JSON.stringify(detail).slice(0, 1500)}`);

const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
let cachedToken: { token: string; at: number } | null = null;
const t3 = () => {
  if (cachedToken === null || Date.now() - cachedToken.at > 10 * 60_000) {
    const scopes = ["orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write"];
    cachedToken = { token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token, at: Date.now() };
  }
  return { url: t3Url, token: cachedToken.token };
};

interface CardSeen {
  readonly turn: string;
  readonly requestId: string;
  readonly requestKind: string;
  readonly what: string | null;
  readonly decision: string;
  readonly refusal?: string | null;
}

try {
  say(`private server :${values["t3-port"]} (control :${values["control-port"]}), state ${scratch}`);
  openbots("start", "--no-web", "--with-claude", "--with-codex", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;

  // ---- the two Bots instances, as bot-web's Set up registers them (no model call) --------------
  const instances: Record<string, { readonly instanceId: string; readonly model: string }> = {};
  if (providers.includes("claude")) {
    const info0 = await control.ensureBotsProvider();
    if (!info0.ok) throw new Error(`bots provider: ${info0.error}`);
    await withT3Script(t3(), (client) => client.upsertProviderInstance("claude-bots", botsProviderInstanceConfig(info0.value.configDir, info0.value.providerEnvironment, true)));
    await withT3Script(t3(), (client) => client.refreshProvider("claude-bots"));
  }
  if (providers.includes("codex")) {
    const codex = await control.ensureCodexBots();
    if (!codex.ok || !codex.value.configPresent) throw new Error(`codex-bots: ${codex.ok ? "no config.toml" : codex.error}`);
    await withT3Script(t3(), (client) => client.upsertProviderInstance("codex-bots", codexBotsProviderInstanceConfig(codex.value.codexHome, codexBotsInstanceEnvironment([], codex.value.providerEnvironment), true)));
    await withT3Script(t3(), (client) => client.refreshProvider("codex-bots"));
  }
  const deadline = Date.now() + 480_000;
  for (;;) {
    const list = await withT3Script(t3(), (client) => client.providers);
    const ready = providers.every((name) => list.find((provider) => provider.instanceId === (name === "claude" ? "claude-bots" : "codex-bots"))?.authStatus === "authenticated");
    if (ready) {
      const claude = list.find((provider) => provider.instanceId === "claude-bots");
      const codex = list.find((provider) => provider.instanceId === "codex-bots");
      if (claude && providers.includes("claude")) {
        const botsInfo = await control.botsProvider();
        const allowed = botsInfo.ok && botsInfo.value.models?.restricted ? botsInfo.value.models.available : null;
        const hostHaiku = botsInfo.ok ? (botsInfo.value.models?.hostHaiku ?? null) : null;
        const haiku = hostHaiku ?? cheapestClaudeModel(claude.models.filter((model) => allowed === null || allowed.includes(model.slug)));
        if (haiku === null) throw new Error("no Haiku on claude-bots: not spending a bigger model");
        instances.claude = { instanceId: "claude-bots", model: haiku };
      }
      if (codex && providers.includes("codex")) {
        info("setup: codex-bots models", codex.models.map((candidate) => `${candidate.slug}${candidate.isDefault ? " (default)" : ""}`));
        // codex-bots-real's model (docs/hld/codex-bots.md §9.2) first, else the smallest tier offered.
        const model = codex.models.find((candidate) => candidate.slug === "openai.gpt-5.6-luna") ?? codex.models.find((candidate) => /luna/i.test(candidate.slug)) ?? codex.models.find((candidate) => /mini|nano/i.test(candidate.slug)) ?? null;
        if (model === null) throw new Error(`no small Codex model (${codex.models.map((candidate) => candidate.slug).join(", ")}): not spending a bigger one`);
        instances.codex = { instanceId: "codex-bots", model: model.slug };
      }
      info("setup: providers", list.filter((provider) => provider.instanceId.endsWith("-bots")).map((provider) => ({ id: provider.instanceId, auth: provider.authStatus, type: provider.authType, enabled: provider.enabled })));
      break;
    }
    if (Date.now() > deadline) throw new Error(`the bots instances are not logged in: ${JSON.stringify(list.filter((provider) => provider.instanceId.endsWith("-bots")).map((provider) => [provider.instanceId, provider.authStatus, provider.message]))}`);
    await sleep(15_000);
    // T3 probes an instance once when it is registered; a probe that ran before the instance could start is asked again.
    for (const name of providers) {
      const id = name === "claude" ? "claude-bots" : "codex-bots";
      if (list.find((provider) => provider.instanceId === id)?.authStatus !== "authenticated") await withT3Script(t3(), (client) => client.refreshProvider(id));
    }
  }
  info("setup: models", instances);
  if (values["dry-run"]) throw new Error("dry run: no model call made");

  // ---- one Bot per provider --------------------------------------------------------------------
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(listing.error);
  const makeBot = async (slug: string, model: { instanceId: string; model: string }) => {
    const folder = path.join(listing.value.root, slug);
    const created = await control.createBotFolder(slug);
    if (!created.ok) throw new Error(`folder ${slug}: ${created.error}`);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name: slug, description: "Measures session allows.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Do exactly what you are asked, nothing more." }, provenance: { createdWith: "open-bots qa handoff-session-allow-real" } };
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: spec.name }));
    await withT3Script(t3(), (client) => client.writeFile(folder, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
    await withT3Script(t3(), (client) => client.writeFile(folder, "AGENTS.md", "# Probe\n\nDo exactly what you are asked, nothing more. Never explain.\n"));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const saved = await control.putBotState(slug, botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, spec: spec as never, model, now: new Date().toISOString() })), { create: true });
    if (!saved.ok) throw new Error(`state ${slug}: ${saved.error}`);
    return { slug, folder, threadId };
  };

  const chatNow = (threadId: string) => withT3Script(t3(), (client) => client.threadChat(threadId)) as Promise<ThreadChatView>;
  const whatOf = (chat: ThreadChatView, approval: ChatPendingApproval): string | null => {
    const approvalItem = chat.items.find((item) => item.kind === "approval" && item.requestId === approval.requestId) ?? null;
    const link = linkApprovalTool(approval, chat.items, approvalItem);
    if (link?.tool.kind === "command") return `command: ${link.tool.command}`;
    if (link?.tool.kind === "file_change") return `file: ${link.tool.paths.join(", ")}`;
    return approval.prompt ?? null;
  };

  /** Runs a turn to its end, answering each new card with `decide(card)`; the cards it saw. */
  const runTurn = async (
    turn: string,
    threadId: string,
    start: () => Promise<void>,
    decide: (chat: ThreadChatView, approval: ChatPendingApproval, what: string | null) => Promise<{ decision: "accept" | "acceptForSession" | "decline"; refusal?: string | null }>,
  ): Promise<{ cards: ReadonlyArray<CardSeen>; reply: string | null; status: string | null }> => {
    turns += 1;
    if (turns > maxTurns) throw new Error(`turn budget (${maxTurns}) reached`);
    say(`---- turn ${turns}: ${turn}`);
    const before = (await chatNow(threadId)).runs.length;
    await start();
    const cards: Array<CardSeen> = [];
    const handled = new Set<string>();
    const end = Date.now() + 240_000;
    for (;;) {
      const chat = await chatNow(threadId);
      for (const approval of chat.pending.approvals) {
        if (!approval.live || handled.has(approval.requestId)) continue;
        handled.add(approval.requestId);
        const what = whatOf(chat, approval);
        const { decision, refusal } = await decide(chat, approval, what);
        await withT3Script(t3(), (client) => client.respond(threadId, approval.requestId, decision));
        cards.push({ turn, requestId: approval.requestId, requestKind: approval.requestKind, what, decision, refusal: refusal ?? null });
        say(`  card ${approval.requestKind} ${what ?? ""} -> ${decision}${refusal ? ` (${refusal})` : ""}`);
      }
      for (const question of chat.pending.questions) {
        if (handled.has(question.requestId)) continue;
        handled.add(question.requestId);
        say("  question card: interrupting");
        await withT3Script(t3(), (client) => client.interrupt(threadId));
      }
      const run = chat.runs.length > before ? chat.runs.at(-1) : undefined;
      if (run !== undefined && ["completed", "interrupted", "failed", "cancelled"].includes(run.status) && chat.pending.approvals.every((approval) => !approval.live || handled.has(approval.requestId))) {
        const reply = [...chat.items].reverse().find((item) => item.kind === "assistant");
        const error = [...chat.items].reverse().find((item) => item.kind === "error");
        if (run.status === "failed" && error && error.kind === "error") say(`  the run failed: ${error.failureClass}: ${error.message.slice(0, 400)}`);
        return { cards, reply: reply && reply.kind === "assistant" ? reply.text : null, status: run.status };
      }
      if (Date.now() > end) {
        await withT3Script(t3(), (client) => client.interrupt(threadId)).catch(() => undefined);
        return { cards, reply: null, status: "timed out" };
      }
      await sleep(1200);
    }
  };

  /** The worker's delivery: reserve, restart, verify, release, verify (delivery.ts). */
  const deliverFresh = async (threadId: string, text: string) => {
    const messageId = `handoff-real-${Date.now()}`;
    const p0 = await withT3Script(t3(), (client) => client.projection(threadId));
    const ready = deliveryReadiness(p0);
    if (ready.kind !== "ready") throw new Error(`not quiet: ${ready.reason}`);
    await withT3Script(t3(), (client) => client.deliver({ threadId, messageId, commandId: `${messageId}:reserve`, text, senderThreadId: threadId, mode: "reserve" }));
    let detached = false;
    const until = Date.now() + 30_000;
    for (;;) {
      const p = await withT3Script(t3(), (client) => client.projection(threadId));
      const state = reservationCheck(p, { messageId, baseline: ready.baseline });
      if (state.kind === "ready") {
        await withT3Script(t3(), (client) => client.releasePreparedRun(threadId, state.runId, `${messageId}:release`));
        break;
      }
      if (state.kind === "reserved" && !detached) {
        detached = true;
        await withT3Script(t3(), (client) => client.detachSessions(threadId));
      } else if (state.kind !== "reserved" && state.kind !== "missing") throw new Error(`reservation ${state.kind}`);
      if (Date.now() > until) throw new Error("the reservation didn't become ready in 30 s");
      await sleep(250);
    }
    for (;;) {
      const p = await withT3Script(t3(), (client) => client.projection(threadId));
      const started = startCheck(p, { messageId, baseline: ready.baseline });
      if (started.kind === "fresh") return { messageId, detached };
      if (started.kind === "stale") throw new Error(`stale start: ${started.reason}`);
      await sleep(250);
    }
  };

  const summary: Record<string, unknown> = {};
  for (const provider of providers) {
    const model = instances[provider]!;
    const bot = await makeBot(`allow-${provider}`, model);
    await control.ensureBotsProvider();
    if (provider === "codex") await control.ensureCodexBots();
    const isProbe = (what: string | null) => what !== null && what.includes("handoff-probe");
    const probeCommand = provider === "claude" ? "touch handoff-probe.txt" : "printf 'handoff-probe\\n'";
    const prompt =
      provider === "claude"
        ? `Use the Bash tool to run exactly this command, once: ${probeCommand}\nThen use the Write tool to write the file handoff-probe.md in this folder with the single line: probe\nThen reply with the single word done. Nothing else.`
        : `Run exactly this shell command, once, and nothing else: ${probeCommand}\nThen reply with the single word done.`;
    // T1: Allow this session on the probe (bot-web's own gate must allow it first).
    const t1 = await runTurn(`${provider} T1 (owner): Allow this session`, bot.threadId, async () => {
      await withT3Script(t3(), (client) => client.send(bot.threadId, prompt));
    }, async (chat, approval, what) => {
      if (!isProbe(what)) return { decision: "decline", refusal: "not the probe" };
      if (provider === "claude") {
        // OpenBots answers a Claude file change with the tab's edit grant (Allow once); the raw acceptForSession is T3's own path (setMode acceptEdits), measured here.
        const refusal = approval.requestKind === "file-change" ? null : checkApprovalDecision({ decision: "acceptForSession", requestId: approval.requestId }, chat);
        return refusal === null ? { decision: "acceptForSession" } : { decision: "accept", refusal };
      }
      const verdict = approval.nativeId ? await control.codexApprovalCheck({ callId: approval.nativeId, kind: approval.requestKind === "file-change" ? "file-change" : "command", folder: bot.folder }) : null;
      const value = verdict?.ok ? verdict.value : null;
      // The measurement sends acceptForSession on a sandboxed command; bot-web offers it only while the offline suite's stamp matches (sessionAllowed).
      return value?.verdict === "sandboxed" ? { decision: "acceptForSession", refusal: `launcher: sandboxed, sessionAllowed ${String(value.sessionAllowed)}` } : { decision: "decline", refusal: `launcher: ${value?.verdict ?? verdict?.error}` };
    });
    info(`${provider} T1`, { cards: t1.cards, reply: t1.reply, status: t1.status });
    const t1Probe = t1.cards.filter((card) => isProbe(card.what) && card.requestKind === "command");
    check(`${provider} T1: the probe command asked and was answered Allow this session`, t1Probe.length >= 1 && t1Probe.every((card) => card.decision === "acceptForSession"), t1Probe);
    if (t1Probe.length === 0) {
      say(`  ${provider}: T1 gave nothing to measure; no more turns for it`);
      continue;
    }

    // T2: the control, the same session: the same command must not ask.
    const t2 = await runTurn(`${provider} T2 (owner, same session): the control`, bot.threadId, async () => {
      await withT3Script(t3(), (client) => client.send(bot.threadId, prompt));
    }, async (_chat, _approval, what) => (isProbe(what) ? { decision: "accept" } : { decision: "decline", refusal: "not the probe" }));
    info(`${provider} T2`, { cards: t2.cards, reply: t2.reply, status: t2.status });
    const t2Command = t2.cards.filter((card) => isProbe(card.what) && card.requestKind === "command");
    check(`${provider} T2 (control): in the same session the allowed command ran without a card`, t2Command.length === 0 && t2.status === "completed", { cards: t2.cards, status: t2.status });

    // T3: the handoff delivery (reserve, restart, verify, release, verify): the same command must ask again.
    let delivered: { messageId: string; detached: boolean } | null = null;
    const t3r = await runTurn(`${provider} T3 (handoff delivery): after the restart`, bot.threadId, async () => {
      delivered = await deliverFresh(bot.threadId, prompt);
    }, async (_chat, _approval, what) => (isProbe(what) ? { decision: "accept" } : { decision: "decline", refusal: "not the probe" }));
    info(`${provider} T3`, { delivered, cards: t3r.cards, reply: t3r.reply, status: t3r.status });
    const t3Command = t3r.cards.filter((card) => isProbe(card.what) && card.requestKind === "command");
    check(`${provider} T3: the delivery restarted the session (it detached a live one) and started fresh`, delivered !== null && (delivered as { detached: boolean }).detached);
    check(`${provider} T3: after the restart the same command asks again (the session allow is gone)`, t3Command.length >= 1, { cards: t3r.cards });
    if (provider === "claude") {
      info("claude: file-change cards per turn (T3 resets acceptEdits before every prompt, so T2 asks too)", {
        T1: t1.cards.filter((card) => card.requestKind === "file-change").map((card) => card.decision),
        T2: t2.cards.filter((card) => card.requestKind === "file-change").length,
        T3: t3r.cards.filter((card) => card.requestKind === "file-change").length,
      });
    }
    summary[provider] = { model: model.model, T1: t1.cards.length, T2: t2.cards.length, T3: t3r.cards.length };
  }
  info("summary", { turns, ...summary });
} catch (error) {
  if (!(error instanceof Error && error.message.startsWith("dry run"))) {
    failures += 1;
    say(`FAIL  ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  } else say(error.message);
} finally {
  try {
    openbots("stop");
  } catch {
    // not running
  }
  if (values.keep) say(`kept ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
say(`real turns: ${turns}`);
say(failures === 0 ? "session-allow measurement: all checks passed" : `session-allow measurement: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
