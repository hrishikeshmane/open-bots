// Control API routes for the Bots' providers: claude-bots' settings (botsSettings.mjs) and their
// ensure, codex-bots' CODEX_HOME (codexBotsConfig.mjs) and its escalation gate's facts
// (codexRollout.mjs), and a Claude session's edit-grant check (editGrant.mjs). The table, and every
// check before a handler, are server.mjs's; the scopes are scopes.mjs's.
//
//   GET    /v1/bots-provider                           BotsProviderInfo
//   POST   /v1/bots-provider/ensure                    create the bots CLAUDE_CONFIG_DIR, (re)write settings.json;
//                                                     then untouched Bots' AGENTS.md brought up to date (personaRefresh.mjs)
//   PUT    /v1/bots-provider/ask-rules   {rules}       managed connector ask rules (user rules stay)
//   PUT    /v1/bots-provider/options     {sandbox?, userMcpServers?}  super-user opt-outs/opt-ins
//   GET    /v1/codex-bots                              CodexBotsInfo (docs/hld/codex-bots.md)
//   POST   /v1/codex-bots/ensure                       create CODEX_HOME, (re)write its config.toml (before the instance is registered);
//                                                     then the AGENTS.md refresh, as above; {retrySandbox:true} reruns the sandbox trial
//   GET    /v1/codex-bots/folder/:bot                  { botId, names }: what in the Bot folder Codex would load by itself
//   POST   /v1/bots/edit-check {folder,files}         may a Claude session's edit grant allow this file edit: { allowed, reason, paths }
//   POST   /v1/codex-bots/call-result {callId|callIds,folder}  what a Codex Bot's call(s) did, from the rollout: a patch's files,
//                                                     a command's exit code and output's end (codexRollout.mjs codexCallResult)
//   POST   /v1/codex-bots/approval-check {callId,kind,folder,prepare?} what a Codex approval would do: { verdict, reason, paths?, sessionAllowed }
//                                                     (prepare: an accept; an allowed file change's missing folders are made, RC4-01)
import * as fs from "node:fs";
import * as path from "node:path";

import { canonicalPath } from "../paths.mjs";
import * as Bots from "./bots.mjs";
import { botsProviderInfo, lastProbeFailed } from "./botsProviderInfo.mjs";
import { settingsSettled } from "./botsSettings.mjs";
import { codexBotsInfo, codexBotsVerify, codexEnsureSettled, ensureCodexBotsConfigAsync, scanCodexFolders } from "./codexBotsConfig.mjs";
import { codexApprovalCheck, codexCallResult, codexCallResults } from "./codexRollout.mjs";
import { editGrantCheck } from "./editGrant.mjs";
import { probeT3, readEndpoints } from "./endpoints.mjs";

/**
 * `ensure(options, { probe })`: server.mjs's bots-settings ensure (it checks T3's address first);
 * `refreshPersonas()`: untouched Bots' AGENTS.md brought up to date, their quiet sessions restarted;
 * `instanceWaits(id)`: whether the launcher holds that instance's update for its replies
 * (providerPickup.mjs `waits`), answered by both ensures: Set up then leaves it to the launcher.
 */
export function botsProviderRoutes({ paths, readJson, ensure, refreshPersonas, folderTurns = null, instanceWaits = async () => false }) {
  /** codex-bots approval lookups since start: how many found the model's call, the last that did not. */
  const codexChecks = { read: 0, unread: 0, lastReadAt: null, lastUnread: null };
  return [
    // After any ensure under way: it writes the settings, then the record this answer is read from.
    ["GET", ["v1", "bots-provider"], async () => {
      const due = () => lastProbeFailed(paths) && fs.existsSync(paths.claudeBotsDir);
      const info = await settingsSettled(paths, () => (due() ? null : botsProviderInfo(paths)));
      if (info !== null) return info;
      // A failed check of T3's address is looked at again (readiness' Re-check): once T3 answers,
      // an ensure records it and the problem goes; while it still fails, nothing is rewritten.
      const probe = await probeT3(readEndpoints(paths).t3);
      if (probe.ok) return ensure({}, { probe });
      return settingsSettled(paths, () => botsProviderInfo(paths));
    }],
    ["POST", ["v1", "bots-provider", "ensure"], async (request) => {
      await readJson(request);
      const info = await ensure();
      await refreshPersonas();
      return { ...info, instanceWaits: await instanceWaits("claude-bots") };
    }],
    ["PUT", ["v1", "bots-provider", "ask-rules"], async (request) => {
      const body = await readJson(request);
      return ensure({ askRules: body?.rules });
    }],
    ["PUT", ["v1", "bots-provider", "options"], async (request) => ensure({ options: await readJson(request) })],
    // codex-bots (codexBotsConfig.mjs, codexRollout.mjs): its CODEX_HOME, and the escalation gate's facts.
    // After any ensure under way: its config.toml is answered for only once its sandbox trial has run.
    ["GET", ["v1", "codex-bots"], async () => {
      await codexEnsureSettled(paths);
      return { ...codexBotsInfo(paths), approvalChecks: { ...codexChecks } };
    }],
    ["POST", ["v1", "codex-bots", "ensure"], async (request) => {
      // `retrySandbox` (Re-check, RC3-04): run the sandbox trial again even if one just failed.
      const body = await readJson(request);
      const info = await ensureCodexBotsConfigAsync(paths, { freshTrial: body?.retrySandbox === true });
      await refreshPersonas();
      return { ...info, instanceWaits: await instanceWaits("codex-bots") };
    }],
    // Before a send to a Codex Bot (Fable round 1 should-fix): does its folder hold what Codex would
    // load by itself? One lstat per name, never a read.
    ["GET", ["v1", "codex-bots", "folder", ":bot"], (_request, params) => {
      Bots.assertBotId(params.bot);
      const folder = path.join(path.resolve(paths.projectsDir), params.bot);
      const found = scanCodexFolders([folder]);
      return { botId: params.bot, names: found[0]?.names ?? [] };
    }],
    // May the thread's Claude session grant allow this file edit (RC3-08, editGrant.mjs)? Resolved inside a
    // known Bot folder, never a persona or protected path. Fails closed.
    ["POST", ["v1", "bots", "edit-check"], async (request) => {
      const body = await readJson(request);
      const check = () => editGrantCheck({ folder: body?.folder, files: body?.files }, { botFolders: Bots.botFolderPaths(paths).map(canonicalPath) });
      const first = check();
      if (!first.allowed) return first;
      // A command running in the folder could move the file between this answer and the write
      // (folderTurns.mjs): the folder's turn first, then the check that counts.
      const turn = folderTurns === null ? null : await folderTurns.noteEdit(canonicalPath(body.folder), body.files);
      if (turn === null) return { allowed: false, reason: "a command is running in the Bot's folder", paths: [] };
      const verdict = check();
      if (!verdict.allowed) turn.drop();
      return verdict;
    }],
    ["POST", ["v1", "codex-bots", "approval-check"], async (request) => {
      const body = await readJson(request);
      const result = codexApprovalCheck(paths, { callId: body?.callId, kind: body?.kind, folder: body?.folder, prepare: body?.prepare === true }, { botFolders: Bots.botFolderPaths(paths).map(canonicalPath) });
      // Lookups that could not read the model's call (Fable round 1 item 4: refused AND surfaced):
      // a Codex whose rollout format changed would leave Codex Bots able only to deny.
      const now = new Date().toISOString();
      if (result.verdict === "unknown" && /no such call|could not be read|carries no patch|session's folder is not known/.test(result.reason)) {
        codexChecks.unread += 1;
        codexChecks.lastUnread = { at: now, kind: String(body?.kind ?? ""), reason: result.reason };
      } else {
        codexChecks.read += 1;
        codexChecks.lastReadAt = now;
      }
      // "Allow this session" on a command only while the installed Codex is the one the offline
      // suite last passed on (e2: its session cache keeps the escalation bit). Fable round 2, change 2.
      // The Codex an ensure under way records is the one judged.
      if (result.verdict === "sandboxed") await codexEnsureSettled(paths);
      return { ...result, sessionAllowed: result.verdict === "sandboxed" ? codexBotsVerify(paths).state === "verified" : result.verdict === "allowed" };
    }],
    // What a Codex Bot's call did, for the chat's rows T3 leaves short (every file of a patch, a
    // refused command's exit code): read from the rollout, bound to the asking folder.
    ["POST", ["v1", "codex-bots", "call-result"], async (request) => {
      const body = await readJson(request);
      const botFolders = Bots.botFolderPaths(paths).map(canonicalPath);
      // `callIds`: a batch on one scan budget (bot-web's); `callId`: one call.
      if (Array.isArray(body?.callIds)) return codexCallResults(paths, { callIds: body.callIds, folder: body?.folder }, { botFolders });
      return codexCallResult(paths, { callId: body?.callId, folder: body?.folder }, { botFolders });
    }],
  ];
}
