// Side chats of a Bot (docs/hld/side-chats.md), the part only the launcher can do: deleting one,
// with what its conversation left outside the Bot folder, and listing every chat of a Bot before
// the Bot is deleted.
//
//   DELETE /v1/bots/:bot/chats/:thread
//     The launcher reads the thread from T3 itself (its own session, `orchestration:operate`): it
//     must be a thread of this Bot's project (the stored state's project id, and that project's
//     folder is the Bot folder), and never its home chat or an earlier one (the stored state's).
//     It collects the native session ids of the thread's runs from T3's record, deletes the thread
//     in T3, then removes those sessions' Claude transcripts and per-session files (each only when
//     it ran in the Bot folder), their Codex rollouts and T3's provider log of the thread
//     (transcripts.mjs planChatTranscripts). Nothing named in the request is trusted beyond the
//     thread id it checks. T3 writes the closing lines of the deleted thread's session later, and
//     a run cut off mid-turn can still append to its transcript: the same sessions and log are
//     swept again at `resweepMs`. A session closing writes its deleted transcript back with no
//     working folder in it (QA-2 B2); named by the chat's own session id from the server's record,
//     in the Bot's own project dir, it goes too (transcripts.mjs `knownSessions`).
//     → { deleted: true, transcripts: { sessions, removed, providerLogs, codexSessions, bytes, kept } }
//
//   POST /v1/bots/:bot/chats/capture   {}
//     Right before a Bot's delete (bot-web, ahead of removing its project): the launcher lists
//     every thread of the stored state's project from T3 (active and archived: side chats and a
//     routine's fresh-chat runs too) and keeps the list in the Bot's state dir (bots.mjs
//     captureBotThreads), so the folder delete sweeps their logs as well. It first records that
//     the delete started (bots.mjs markBotDeleting). → { threads }
//
// 404: no such Bot, state or thread; 409: the home chat, or a thread of another project; 503: the
// launcher isn't connected to the server (a sidecar, or T3 not up), or the server didn't answer.
import * as Bots from "./bots.mjs";
import { GuardError } from "./fsguard.mjs";
import { removeChatTranscripts } from "./transcripts.mjs";
import { canonicalPath } from "../paths.mjs";

const SAFE_ID = /^[A-Za-z0-9:_.%-]{1,1024}$/;

/**
 * The phone's scopes for these routes (phase C, control/scopes.mjs: spread into ROUTE_SCOPES): a
 * chat's delete and the pre-delete listing stay on the computer. A BotState write that changes
 * `chatThreadIds` is admin too (`chatThreadIdsChanged`, for the state route's scope check).
 */
/**
 * QA only (a dev launcher with OPEN_BOTS_DEV_FAKE_COMPACT=1): bot-web offers Tidy up on the fake
 * agent too, so a browser check can press it and see `/compact` go out. T3 can't compact on an
 * ACP-registry agent (adapter providers.ts `supportsCompact`), so that turn fails in the server;
 * only the send is under test. Empty in prod.
 */
export function devCompactInstances({ dev, env = process.env } = {}) {
  return dev === true && env.OPEN_BOTS_DEV_FAKE_COMPACT === "1" ? ["fake"] : [];
}

export const CHAT_ROUTE_SCOPES = Object.freeze({
  "DELETE /v1/bots/:bot/chats/:thread": "admin",
  "POST /v1/bots/:bot/chats/capture": "admin",
});

/** Whether a BotState write changes the recorded side chats (an admin-scoped change: CHAT_ROUTE_SCOPES). */
export function chatThreadIdsChanged(stored, next) {
  const ids = (state) => (Array.isArray(state?.chatThreadIds) ? state.chatThreadIds : []);
  const before = ids(stored);
  const after = ids(next);
  return before.length !== after.length || before.some((id, index) => id !== after[index]);
}

/** A call on the launcher's T3 session; what fails on the way (T3 down, a refused command) is a 503 that says so. */
async function onServer(connect, run, what) {
  try {
    return await connect(run);
  } catch (error) {
    if (error instanceof GuardError) throw error;
    const reason = String(error?.message ?? error).replace(/\s+/g, " ").slice(0, 200);
    throw new GuardError(503, `the server didn't ${what}: ${reason}`);
  }
}
/**
 * When a deleted chat's sessions and log are swept again: its Claude session, which T3 closes
 * just after the delete, writes the deleted transcript back within a second (its last prompt and
 * cost, QA-2 B2: about 0.1 s here), so at 3 s; then for late writes at 15 s and 2 min.
 */
export const CHAT_RESWEEP_MS = Object.freeze([3_000, 15_000, 120_000]);

/**
 * Deletes side chat `threadId` of Bot `botId` (the route's plan, and the handoff worker's prune of
 * closed handoffs' chats): it must be a thread of the Bot's project in the Bot folder, never its
 * home chat or an earlier one; T3 deletes it, then its transcripts, per-session files and T3's log
 * go, and again at `resweepMs`. Throws a GuardError (404, 409, 503).
 */
export async function deleteBotChat({ paths, connect, botId, threadId, resweepMs = CHAT_RESWEEP_MS, schedule = (run, ms) => void setTimeout(run, ms).unref?.(), log = () => {} }) {
  Bots.assertBotId(botId);
  if (typeof threadId !== "string" || !SAFE_ID.test(threadId)) throw new GuardError(400, "not a chat id");
  const state = Bots.storedBotState(paths, botId);
  if (state === null) throw new GuardError(404, `no stored state for Bot "${botId}"`);
  if (state.homeThreadId === threadId || (state.previousThreadIds ?? []).includes(threadId)) throw new GuardError(409, "the Bot's home chat can't be deleted here");
  const { folder } = Bots.botFolder(paths, botId);
  if (connect === null) throw new GuardError(503, "the launcher isn't connected to the server");
  const record = await onServer(connect, (session) => session.chatRecord(threadId), "answer");
  if (record === null) throw new GuardError(404, "no such chat");
  // The Bot's own project, and that project in the Bot folder: a folder alone could be another project's.
  if (record.projectId !== state.projectId || record.workspaceRoot === null || canonicalPath(record.workspaceRoot) !== canonicalPath(folder)) {
    throw new GuardError(409, "not a chat of this Bot");
  }
  await onServer(connect, (session) => session.deleteThread(threadId), "delete the chat");
  const sessionIds = record.nativeIds;
  const transcripts = removeChatTranscripts(paths, botId, { threadId, sessionIds, projectId: state.projectId });
  // T3 closes the deleted thread's session after the delete, and a run cut off mid-turn can
  // still write: the same sessions (those that ran in the Bot folder, or that record no folder
  // at all: what a closing session writes back) and log, later.
  for (const delay of resweepMs) {
    schedule(() => {
      const again = removeChatTranscripts(paths, botId, { threadId, sessionIds, projectId: state.projectId });
      if (again.kept.length > 0) log(`a deleted chat's log (${botId}/${threadId}): ${again.kept.join("; ")}`);
    }, delay);
  }
  return { deleted: true, transcripts };
}

/**
 * `connect(body)`: the launcher's T3 session (limits/t3.mjs t3Connector), or null (no T3 here).
 * `inUse(botId, threadId)`: whether an open handoff record's delivery names the chat (the worker's).
 */
export function chatsRoutes({ paths, connect = null, inUse = null, resweepMs = CHAT_RESWEEP_MS, schedule = (run, ms) => void setTimeout(run, ms).unref?.(), log = () => {} }) {
  const storedState = (botId) => {
    Bots.assertBotId(botId);
    const state = Bots.storedBotState(paths, botId);
    if (state === null) throw new GuardError(404, `no stored state for Bot "${botId}"`);
    return state;
  };
  return [
    [
      "DELETE",
      ["v1", "bots", ":bot", "chats", ":thread"],
      async (_request, params) => {
        Bots.assertBotId(params.bot);
        const threadId = params.thread;
        if (typeof threadId !== "string" || !SAFE_ID.test(threadId)) throw new GuardError(400, "not a chat id");
        // A chat an open handoff delivers into (its run, or the answer's) can't go mid-delivery (Fable side chats change 5).
        if (inUse !== null && (await inUse(params.bot, threadId))) throw new GuardError(409, "a handoff is still using this chat; stop it first, or wait for it to finish");
        return deleteBotChat({ paths, connect, botId: params.bot, threadId, resweepMs, schedule, log });
      },
    ],
    [
      "POST",
      ["v1", "bots", ":bot", "chats", "capture"],
      async (_request, params) => {
        const state = storedState(params.bot);
        if (typeof state.projectId !== "string") throw new GuardError(409, "the Bot's stored state names no project");
        // The delete's first step: from here it only moves forward (bots.mjs markBotDeleting).
        Bots.markBotDeleting(paths, params.bot);
        if (connect === null) throw new GuardError(503, "the launcher isn't connected to the server");
        const threadIds = await onServer(
          connect,
          async (session) => [...new Set([...(await session.projectThreadIds(state.projectId)), ...(await session.archivedThreadIds(state.projectId))])],
          "list the Bot's chats",
        );
        Bots.captureBotThreads(paths, params.bot, { projectId: state.projectId, threadIds });
        return { threads: threadIds.length };
      },
    ],
  ];
}
