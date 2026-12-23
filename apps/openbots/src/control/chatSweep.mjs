// The launcher's sweep of chats deleted on the server directly (side chats): a phone's server
// session may delete a chat itself (`orchestration:operate`), which skips
// DELETE /v1/bots/:bot/chats/:thread and its narrowed sweep (chatsApi.mjs), so without this the
// chat's Claude transcripts, Codex rollouts and the server's log of it would stay until the Bot's delete.
//
// Once soon after start and then every hour, with the launcher's own session (behind the server
// guard), for each Bot with a stored state and its folder:
//   1. the server's list of the Bot's project, active and archived; either failing decides
//      nothing for that Bot;
//   2. every listed chat but the home chat and the earlier ones: the server's record of it (its
//      project, folder and native session ids), kept in <state>/control/chat-sweep.json, so its
//      sessions are known once it is gone;
//   3. a kept chat the server no longer lists, and a side chat bot-web recorded (BotState
//      `chatThreadIds`) that it doesn't list, is gone only by the server's own deleted record of it
//      in the Bot's project (a delete keeps the record, with `deletedAt`; one never seen here needs
//      the Bot folder too). The server never hard-deletes a thread, so "no such thread" for a home,
//      listed or kept chat means another database (a reset or restored home, a migration, a wrong
//      home): then nothing of the Bot's is removed, logs included. Nor is anything while its
//      current home chat doesn't read as present in its project. A deleted chat's sessions (kept,
//      and those its deleted record names) and its log go
//      through transcripts.mjs `removeChatTranscripts`, as a chat's delete removes them: only in
//      the Bot's own Claude project dir, each session only when it ran in the Bot folder (or,
//      named by the chat's own session, records no folder at all: a closing session's rewrite),
//      Codex rollouts likewise, the server's log by its exact name, nothing through a symlink. A
//      gone chat is swept at every sweep for a day (late writes), then left as done.
// Never: the home chat or an earlier one (the stored state's), a chat the server lists, a chat
// whose record can't be read, a session the home chats or any listed chat use (and none at all
// while one of their records, or ids, can't be read), any Bot's when the server can't be reached (`connect`
// fails: nothing is removed, nothing is recorded). A chat made and deleted between two sweeps that
// bot-web didn't record was never seen, so what it left stays until the Bot's delete.
import * as Bots from "./bots.mjs";
import { readManaged, writeManaged } from "./fsguard.mjs";
import { removeChatTranscripts, storedThreadIds } from "./transcripts.mjs";
import { canonicalPath } from "../paths.mjs";

export const CHAT_SWEEP_INTERVAL_MS = 3_600_000;
/** The first sweep after the launcher starts (the server is up by then), and the next try after a failed one. */
const FIRST_SWEEP_MS = 60_000;
const RETRY_SWEEP_MS = 5 * 60_000;
/** How long a gone chat's sessions and log are swept again (a session closing late writes them back). */
export const GONE_SWEPT_FOR_MS = 24 * 3_600_000;
const RECORD_FILE = "chat-sweep.json";
const MAX_RECORD_BYTES = 8 * 1024 * 1024;
const MAX_CHATS = 5_000;
const MAX_SESSIONS = 64;
const MAX_PROTECTED = 1_000;
const THREAD_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SESSION_ID = /^[A-Za-z0-9-]{8,80}$/;

const sessionIds = (ids) => (Array.isArray(ids) ? ids.filter((id) => typeof id === "string" && SESSION_ID.test(id)) : []);
const threadIds = (ids) => (Array.isArray(ids) ? ids.filter((id) => typeof id === "string" && THREAD_ID.test(id)) : []);
const isoOrNull = (value) => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null);

/** The Bots to sweep: a stored state with a project, and the Bot folder there. */
export async function botsToSweep(paths) {
  const { bots } = await Bots.listBotsInTurns(paths);
  return bots
    .filter((bot) => bot.folder === true && bot.state && typeof bot.state.projectId === "string")
    .map((bot) => ({
      botId: bot.botId,
      projectId: bot.state.projectId,
      home: typeof bot.state.homeThreadId === "string" ? bot.state.homeThreadId : null,
      homes: storedThreadIds(bot.state),
      chats: threadIds(bot.state.chatThreadIds),
      identity: Bots.botIdentityOf(bot.state),
    }));
}

/** The kept record: `{ version: 1, bots: { [botId]: { identity, projectId, protected: [session], chats: { [thread]: { sessions, seenAt, goneAt?, done? } } } } }`. */
export function readSweepRecord(paths) {
  try {
    const raw = readManaged(paths.controlDir, [RECORD_FILE], { maxBytes: MAX_RECORD_BYTES });
    const value = raw === null ? null : JSON.parse(raw.toString("utf8"));
    if (value?.version === 1 && value.bots !== null && typeof value.bots === "object" && !Array.isArray(value.bots)) return value;
  } catch {
    // damaged or unreadable: start over (forgetting chats only means fewer sweeps)
  }
  return { version: 1, bots: {} };
}

function writeSweepRecord(paths, record) {
  writeManaged(paths.controlDir, [RECORD_FILE], `${JSON.stringify(record)}\n`);
}

/** The Bot's entry, or a fresh one when it was kept for another Bot on the slug (or another project). */
function entryFor(record, bot) {
  const kept = record.bots[bot.botId];
  if (kept && kept.identity === bot.identity && kept.projectId === bot.projectId && kept.chats !== null && typeof kept.chats === "object" && !Array.isArray(kept.chats)) {
    return { identity: bot.identity, projectId: bot.projectId, protected: sessionIds(kept.protected), chats: { ...kept.chats } };
  }
  return { identity: bot.identity, projectId: bot.projectId, protected: [], chats: {} };
}

/**
 * What the server says of one chat now: `here` (its record), `deleted` (its record, deleted),
 * `missing` (no such thread), or `unknown` (the read failed). The server never hard-deletes a
 * thread (a delete sets `deletedAt`), so `missing` for a chat it had means it answers from another
 * database (a reset or restored home, a migration, a wrong home): never "gone".
 */
async function chatNow(session, threadId) {
  let record;
  try {
    record = await session.chatRecord(threadId);
  } catch {
    return { state: "unknown" };
  }
  if (record === null) return { state: "missing", record: null };
  if (typeof record.deletedAt === "string" && record.deletedAt !== "") return { state: "deleted", record };
  return { state: "here", record };
}

/**
 * One look at one Bot: records its listed chats' sessions and sweeps the chats the server says are
 * deleted. Returns the Bot's new entry and what was removed; throws (nothing decided) when the
 * server's list or the Bot folder can't be read. Nothing at all is removed (logs included) unless
 * the current home chat reads as present in the Bot's project and no home, listed or kept chat
 * reads as missing.
 */
export async function sweepBot({ paths, session, bot, entry, nowMs, log = () => {} }) {
  const folder = canonicalPath(Bots.botFolder(paths, bot.botId).folder);
  const homes = new Set(bot.homes);
  const listed = new Set([...(await session.projectThreadIds(bot.projectId)), ...(await session.archivedThreadIds(bot.projectId))]);
  /** The server's record says the chat is this Bot's: its project, in its folder (as a chat's delete checks). */
  const ofBot = (record) => record !== null && record.projectId === bot.projectId && typeof record.workspaceRoot === "string" && canonicalPath(record.workspaceRoot) === folder;
  const nowIso = new Date(nowMs).toISOString();
  const chats = { ...entry.chats };
  const protectedNow = new Set(entry.protected);
  // Every session a home chat or a listed chat uses now: never a deleted chat's to remove.
  const inUse = new Set();
  // `complete`: every home and listed chat's sessions are known, so a deleted chat's may go.
  let complete = true;
  // Why nothing may be removed for this Bot now (logs included), or null.
  let blocked = null;
  const home = typeof bot.home === "string" ? bot.home : null;
  for (const threadId of homes) {
    const now = await chatNow(session, threadId);
    if (now.state === "unknown") complete = false;
    if (now.state === "missing") blocked ??= `the server has no record of its home chat ${threadId}`;
    if (threadId === home && (now.state !== "here" || now.record.projectId !== bot.projectId)) blocked ??= `its home chat doesn't read as present in its project (${now.state})`;
    if (now.state !== "here") continue;
    for (const id of sessionIds(now.record.nativeIds)) {
      inUse.add(id);
      protectedNow.add(id);
    }
  }
  if (home === null) blocked ??= "its stored state names no home chat";
  for (const threadId of listed) {
    if (homes.has(threadId)) continue;
    if (typeof threadId !== "string" || !THREAD_ID.test(threadId)) {
      // Its sessions can't be read, so they can't be known not to be a deleted chat's.
      complete = false;
      continue;
    }
    const now = await chatNow(session, threadId);
    if (now.state === "unknown") complete = false;
    if (now.state === "missing") blocked ??= `the server listed chat ${threadId} but has no record of it`;
    if (now.state !== "here") continue;
    const ids = sessionIds(now.record.nativeIds);
    for (const id of ids) inUse.add(id);
    if (!ofBot(now.record)) continue;
    chats[threadId] = { sessions: [...new Set([...sessionIds(chats[threadId]?.sessions), ...ids])].slice(-MAX_SESSIONS), seenAt: nowIso };
  }
  // The kept chats the server no longer lists, and the recorded side chats it doesn't list: read
  // all first, since one kept chat the server has no record of means nothing goes.
  const recorded = new Set(bot.chats ?? []);
  const candidates = [...new Set([...Object.keys(chats).filter((id) => chats[id]?.done !== true), ...[...recorded].filter((id) => chats[id] === undefined)])].filter((id) => !listed.has(id) && !homes.has(id));
  const deleted = [];
  for (const threadId of candidates) {
    const now = await chatNow(session, threadId);
    const kept = chats[threadId];
    // A side chat bot-web recorded that the server never had (its create failed) is simply not a chat.
    if (now.state === "missing" && kept !== undefined) blocked ??= `the server has no record of chat ${threadId}, which it had before`;
    if (now.state !== "deleted") continue;
    // Gone only by the server's own deleted record in this Bot's project; one never seen here, in its folder too.
    if (now.record.projectId !== bot.projectId || (kept === undefined && !ofBot(now.record))) continue;
    deleted.push({ threadId, kept, record: now.record });
  }
  if (blocked !== null) {
    // What was kept stays as it was: nothing this server says now is recorded either.
    log(`chat sweep: ${bot.botId}: nothing removed: ${blocked} (a reset or restored server home, or another database?)`);
    return { entry, removed: [] };
  }
  const removed = [];
  for (const { threadId, kept, record } of deleted) {
    const goneAt = isoOrNull(kept?.goneAt) ?? nowIso;
    const known = [...new Set([...sessionIds(kept?.sessions), ...(ofBot(record) ? sessionIds(record.nativeIds) : [])])].slice(-MAX_SESSIONS);
    // Without every listed and home chat's sessions known, a session could be one of theirs: only the log goes.
    const sessions = complete ? known.filter((id) => !inUse.has(id) && !protectedNow.has(id)) : [];
    const result = removeChatTranscripts(paths, bot.botId, { threadId, sessionIds: sessions, projectId: bot.projectId });
    if (result.removed + result.providerLogs + result.codexSessions > 0) removed.push({ threadId, ...result });
    if (result.kept.length > 0) log(`chat sweep: a deleted chat's files (${bot.botId}/${threadId}): ${result.kept.slice(0, 3).join("; ")}`);
    chats[threadId] = nowMs - Date.parse(goneAt) >= GONE_SWEPT_FOR_MS ? { goneAt, done: true } : { sessions: known, seenAt: kept?.seenAt ?? null, goneAt };
  }
  // A done chat is kept only while bot-web's record still names it (so it isn't looked up again).
  for (const [threadId, chat] of Object.entries(chats)) if (chat?.done === true && !recorded.has(threadId)) delete chats[threadId];
  // Bounded: the chats seen longest ago go first.
  const ids = Object.keys(chats);
  if (ids.length > MAX_CHATS) {
    const oldest = ids.sort((a, b) => String(chats[a]?.seenAt ?? chats[a]?.goneAt ?? "").localeCompare(String(chats[b]?.seenAt ?? chats[b]?.goneAt ?? "")));
    for (const id of oldest.slice(0, ids.length - MAX_CHATS)) delete chats[id];
  }
  return { entry: { ...entry, protected: [...protectedNow].slice(-MAX_PROTECTED), chats }, removed };
}

/**
 * The sweeper. `connect(body)`: the launcher's server session (limits/t3.mjs t3Connector, behind
 * the guard), null when this process has none. `listBots`, `now` are for tests.
 */
export function createChatSweeper({ paths, connect = null, listBots = () => botsToSweep(paths), now = () => Date.now(), intervalMs = CHAT_SWEEP_INTERVAL_MS, firstMs = FIRST_SWEEP_MS, retryMs = RETRY_SWEEP_MS, log = () => {} }) {
  let timer = null;
  let running = null;
  let lastError = null;

  /** One sweep of every Bot: `{ ok, removed }`; nothing at all when the server can't be reached. */
  async function sweep() {
    if (connect === null) return { ok: false, removed: [], error: "no connection to the server" };
    const nowMs = now();
    const record = readSweepRecord(paths);
    const bots = await listBots();
    const next = { version: 1, bots: {} };
    const removed = [];
    try {
      await connect(async (session) => {
        for (const bot of bots) {
          const entry = entryFor(record, bot);
          try {
            const result = await sweepBot({ paths, session, bot, entry, nowMs, log });
            next.bots[bot.botId] = result.entry;
            removed.push(...result.removed.map((item) => ({ botId: bot.botId, ...item })));
          } catch (error) {
            // This Bot's list (or folder) failed: what was kept stays, nothing of it is removed.
            next.bots[bot.botId] = entry;
            log(`chat sweep: ${bot.botId}: ${String(error?.message ?? error).slice(0, 200)}`);
          }
        }
      });
    } catch (error) {
      // The server can't be reached (or isn't this install's): nothing removed, nothing recorded.
      return { ok: false, removed, error: String(error?.message ?? error).slice(0, 300) };
    }
    writeSweepRecord(paths, next);
    for (const item of removed) log(`chat sweep: removed what a chat deleted on the server left (${item.botId}/${item.threadId}: ${item.removed} transcript file(s), ${item.providerLogs} log(s), ${item.codexSessions} Codex session(s))`);
    return { ok: true, removed };
  }

  /** Runs one sweep unless one runs already. */
  function sweepOnce() {
    running ??= sweep().finally(() => {
      running = null;
    });
    return running;
  }

  function schedule(delay) {
    if (timer === null) return;
    timer = setTimeout(async () => {
      let result;
      try {
        result = await sweepOnce();
      } catch (error) {
        result = { ok: false, error: String(error?.message ?? error) };
      }
      if (!result.ok) {
        // Once per distinct failure (a server restarting would otherwise log at every try).
        if (result.error !== lastError) log(`chat sweep: not swept: ${result.error}`);
        lastError = result.error;
      } else lastError = null;
      schedule(result.ok ? intervalMs : retryMs);
    }, delay);
    timer.unref?.();
  }

  return {
    sweep: sweepOnce,
    /** Starts the loop: a first sweep soon after start, then every `intervalMs`. */
    start() {
      if (timer !== null) return;
      timer = 0;
      schedule(firstMs);
    },
    stop() {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
