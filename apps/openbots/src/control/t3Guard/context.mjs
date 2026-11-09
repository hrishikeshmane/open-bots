// Who is calling, for the T3 guard: the Bot, its thread, the live run, the run's origin, the
// thread's lineage and the Bot's level. Anything this can't establish is a refusal, never a guess.
//
// The calling thread is found by Claude's `session_id` (the hook's stdin): T3 picks that id itself
// and passes it as `--session-id` on a thread's first turn and `--resume` after
// (ClaudeAdapterV2.ts makeClaudeQueryOptions), and stores it as the provider thread's
// `nativeThreadRef.nativeId`. Measured on Claude 2.1.302 and 2.1.319: the hook's `session_id`
// equals the `--session-id` given, before and after a `--resume`. The model can't change it. The
// hook's `cwd` must agree: the Bot folder, typed as T3 names it or resolved, never a link from
// elsewhere, a room seat or a worktree.
import * as fs from "node:fs";
import * as path from "node:path";

import { canonicalPath } from "../../paths.mjs";
import { channelChatEntries } from "../../channels/config.mjs";
import { botFolderPaths } from "../bots.mjs";
import { BOTS_INSTANCE_ID } from "../config.mjs";
import { ledgerAttribution } from "../handoffs.mjs";
import { botLevel } from "../permissions.mjs";
import { underRoomsRoot } from "../roomSeats.mjs";

/** Claude's session ids are UUIDs (T3 makes them with crypto.randomUUID). */
export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CACHED_SESSIONS = 500;

const unique = (values) => [...new Set(values)];

/**
 * Whether the run was sent by a routine nobody but a Bot made: its scheduled task is
 * `createdBy: "agent"`, or no longer listed (security review F2). Such a run is no owner's.
 */
async function botRoutineRun(view, threadId, runId) {
  const chat = await view.lookups.threadChat(threadId);
  const run = (chat?.runs ?? []).find((candidate) => candidate.id === runId);
  const message = (chat?.items ?? []).find((item) => item.kind === "user" && item.messageId === run?.userMessageId);
  const taskId = run?.scheduledTaskId || message?.scheduledTaskId;
  if (typeof taskId !== "string" || taskId === "") return false;
  const task = (await view.lookups.routines()).find((candidate) => candidate.id === taskId);
  return task?.createdBy !== "user";
}
const within = (child, parent) => child === parent || child.startsWith(`${parent}${path.sep}`);

/**
 * The Bot whose folder `cwd` is: `{ botId, folder }` (folder canonical), or null. `cwd` must be
 * one of the folder's own spellings (the projects dir as configured, resolved, or through a
 * `$HOME` alias), so a link elsewhere that points into a Bot folder is no Bot.
 */
export function botOfCwd(paths, cwd) {
  if (typeof cwd !== "string" || !path.isAbsolute(cwd) || typeof paths.projectsDir !== "string") return null;
  const typed = path.resolve(cwd);
  if (underRoomsRoot(paths, typed)) return null;
  let real;
  try {
    real = fs.realpathSync(typed);
  } catch {
    return null;
  }
  const folder = botFolderPaths(paths)
    .map(canonicalPath)
    .find((candidate) => candidate === real);
  if (folder === undefined) return null;
  const botId = path.basename(folder);
  const bases = [path.resolve(paths.projectsDir), canonicalPath(paths.projectsDir)];
  for (const home of paths.homes ?? []) {
    const realHome = canonicalPath(home);
    if (within(bases[1], realHome)) bases.push(path.join(home, path.relative(realHome, bases[1])));
  }
  return unique(bases).some((base) => path.join(base, botId) === typed) ? { botId, folder } : null;
}

/**
 * `resolve(call)` → `{ ok: true, ctx }` (index.mjs documents the GuardContext) or `{ ok: false,
 * reason }`. `shell()` is the launcher's live view of T3 (rulesAnswerer `shell`): `{ projects,
 * threads, lookups }` (Maps of the shell's summaries, and its open session's reads), or null while
 * it is not connected.
 */
export function createGuardContext({ paths, shell, attribution = ledgerAttribution(paths), levelOf = (botId) => botLevel(paths, botId), channelChats = () => channelChatEntries(paths) }) {
  /** session id → { threadId, folder, subagent, parentThreadId }: a provider thread's native id never changes. */
  const known = new Map();

  async function findThread(view, projectId, sessionId, folder) {
    const cached = known.get(sessionId);
    if (cached !== undefined && cached.folder === folder) {
      const summary = view.threads.get(cached.threadId);
      return summary?.projectId === projectId ? { ...cached, summary } : null;
    }
    const matches = [];
    for (const summary of view.threads.values()) {
      if (summary.projectId !== projectId || typeof summary.activeRunId !== "string" || summary.activeRunId === "") continue;
      const projection = await view.lookups.projection(summary.id);
      const ours = (projection?.providerThreads ?? []).some((thread) => thread?.providerInstanceId === BOTS_INSTANCE_ID && thread?.nativeThreadRef?.nativeId === sessionId);
      if (!ours) continue;
      const appThread = projection.thread ?? {};
      const lineage = appThread.lineage ?? {};
      // Claude's own subagents show as provider-made child threads on the same native session: the call is the parent's.
      if (lineage.relationshipToParent === "subagent" && appThread.creationSource === "provider") continue;
      matches.push({ threadId: summary.id, folder, subagent: lineage.relationshipToParent === "subagent", parentThreadId: typeof lineage.parentThreadId === "string" ? lineage.parentThreadId : null, summary });
    }
    if (matches.length !== 1) return null;
    const { summary, ...entry } = matches[0];
    if (known.size >= MAX_CACHED_SESSIONS) known.delete(known.keys().next().value);
    known.set(sessionId, entry);
    return matches[0];
  }

  async function resolve(call) {
    const no = (reason) => ({ ok: false, reason });
    if (!SESSION_ID.test(call.sessionId)) return no("OpenBots can't tell which chat this is");
    const bot = botOfCwd(paths, call.cwd);
    if (bot === null) return no("this session isn't in a Bot's own folder");
    const view = shell();
    if (view === null || view.lookups === null || view.lookups === undefined) return no("OpenBots isn't connected to the server yet");
    const projects = [...view.projects.values()].filter((project) => typeof project.workspaceRoot === "string" && canonicalPath(project.workspaceRoot) === bot.folder);
    if (projects.length !== 1) return no("OpenBots can't tell which Bot this is");
    const projectId = projects[0].id;
    const found = await findThread(view, projectId, call.sessionId, bot.folder);
    if (found === null) return no("no live chat of this Bot runs this session");
    const runId = found.summary.activeRunId;
    if (typeof runId !== "string" || runId === "") return no("this chat has no live run");
    const threadId = found.threadId;
    let origin;
    if (channelChats().some((entry) => entry.threadId === threadId)) origin = "channel";
    else {
      const chat = await view.lookups.threadChat(threadId);
      origin = (await attribution(chat, runId, threadId, (id) => view.lookups.threadChat(id))).origin;
    }
    if (origin !== "handoff" && (await botRoutineRun(view, threadId, runId))) origin = "bot-routine";
    const level = await levelOf(bot.botId);
    const projectThreads = () => [...view.threads.values()].filter((summary) => summary.projectId === projectId);
    return {
      ok: true,
      ctx: Object.freeze({
        botId: bot.botId,
        folder: bot.folder,
        projectId,
        threadId,
        runId,
        origin: typeof origin === "string" ? origin : "unknown",
        subagent: found.subagent,
        parentThreadId: found.parentThreadId,
        nativeAgent: typeof call.agentId === "string" && call.agentId !== "",
        level,
        botFolders: botFolderPaths(paths).map(canonicalPath),
        paths,
        t3: Object.freeze({
          routines: () => view.lookups.routines(),
          threadChat: (id) => view.lookups.threadChat(id),
          projection: (id) => view.lookups.projection(id),
          projectThreads,
        }),
      }),
    };
  }

  return { resolve, forget: () => known.clear() };
}
