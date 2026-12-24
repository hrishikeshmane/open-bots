// The status and waiting digest (research 28 §5 item 1; bot-kit status `buildDigest`):
// GET /v1/status/bots, read through the launcher's own server session (the adapter's script client:
// the shell's snapshot, the projects, the routines, a chat's newest message, a card's detail and
// target: the command, files or app action an allow would say yes to, for this computer only) and
// the launcher's own state (the limits worker's counts, the handoff ledger, the channel hosts'
// held messages, the notifier's `stale-request` entries). Never a database. `openbots status --bots` prints it.
import * as Bots from "./bots.mjs";
import { GuardError, readManaged } from "./fsguard.mjs";
import { loadHandoffsKit, readLedger } from "./handoffs.mjs";
import { heldChannelMessages } from "../channels/held.mjs";
import { importKit } from "../kit.mjs";
import { loadScriptClient } from "../limits/kit.mjs";
import { readClock } from "../limits/clock.mjs";
import { LOG_FILE } from "../notify/config.mjs";

export { heldChannelMessages };

export const STATUS_ROUTE_SCOPES = Object.freeze({
  "GET /v1/status/bots": "read",
});

const MAX_BOT_JSON = 256 * 1024;
/** A Bot's chats whose newest message is read (the newest by activity): enough for a hand-back. */
const MESSAGE_READS_PER_BOT = 4;

const loadKits = async () => ({
  status: await importKit("bot-kit/status"),
  directory: await importKit("bot-kit/bots/directory"),
  script: await loadScriptClient(),
});

/**
 * A chat's shell row as the digest reads it: a Codex run the launcher stopped for a failure T3
 * couldn't read (codexTurnFailures.mjs; the row says interrupted) or one the Bots' gate stopped
 * (botsGate.mjs; completed) is that failure. Its chat view, when read, says what failed.
 */
export function digestChatRow(thread, view, script) {
  return script.withRunFailure(thread, view !== null && Array.isArray(view?.runs) ? script.runFailureOfChat(view) : null);
}

/** bot.json's text per Bot (its name), as the notifier reads it. */
function readSpecs(listing) {
  const specs = new Map();
  for (const entry of listing.bots) {
    if (!entry.folder) continue;
    try {
      const raw = readManaged(listing.root, [entry.botId, "bot.json"], { maxBytes: MAX_BOT_JSON, singleLink: true });
      specs.set(entry.botId, raw === null ? null : raw.toString("utf8"));
    } catch {
      specs.set(entry.botId, null);
    }
  }
  return specs;
}

/**
 * Cards that stopped waiting unanswered in the last day, per Bot: the notifier's `stale-request`
 * entries (<state>/notifications/push-log.json `closed`, written while its worker runs).
 */
export function staleRequests(paths, { now = Date.now(), withinMs = 24 * 60 * 60_000 } = {}) {
  const stale = new Map();
  let log = null;
  try {
    const raw = readManaged(paths.notificationsDir, [LOG_FILE], { maxBytes: 2 * 1024 * 1024 });
    log = raw === null ? null : JSON.parse(raw.toString("utf8"));
  } catch {
    log = null;
  }
  for (const entry of Array.isArray(log?.closed) ? log.closed : []) {
    if (entry?.event !== "stale-request" || typeof entry.bot !== "string" || !Number.isFinite(entry.at) || now - entry.at > withinMs) continue;
    stale.set(entry.bot, (stale.get(entry.bot) ?? 0) + 1);
  }
  return stale;
}

/** A chat's newest message from its read model (user or assistant), or null. */
export function newestMessage(chat) {
  const items = Array.isArray(chat?.items) ? chat.items : [];
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.kind === "assistant" && typeof item.text === "string" && item.text.trim() !== "" && item.streaming !== true) return { role: "assistant", text: item.text };
    if (item?.kind === "user" && typeof item.text === "string") return { role: "user", text: item.text, fromUser: item.scheduledTaskId === null && item.senderThreadId === null };
  }
  return null;
}

const epoch = (iso) => {
  const value = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(value) ? value : 0;
};

/**
 * Each Bot's limits status for one digest: the limits service's reader reads its files and the Bot
 * list once for every Bot (asking botStatus per Bot read every Bot's files once per Bot). A reader
 * that fails leaves every Bot's count unknown, as each botStatus would have; a service without
 * one (a test's) is asked per Bot.
 */
async function limitsReader(limits) {
  if (typeof limits.botStatusReader !== "function") return (slug) => limits.botStatus(slug);
  try {
    const read = await limits.botStatusReader();
    return async (slug) => read(slug);
  } catch {
    return async () => {
      throw new Error("limits unreadable");
    };
  }
}

/** The digest now: every Bot with a project on the server. */
export async function collectStatus({ paths, connect, limits = null, now = Date.now }) {
  if (connect === null) throw new GuardError(503, "The server isn't connected to the launcher yet.");
  const kits = await loadKits();
  const listing = Bots.listBots(paths);
  const specs = readSpecs(listing);
  const held = heldChannelMessages(paths);
  const stale = typeof paths.notificationsDir === "string" ? staleRequests(paths, { now: now() }) : new Map();
  // Each handoff or answer that waits for the owner's tap, per Bot (the chat header's count).
  let owed = () => 0;
  try {
    const handoffs = await loadHandoffsKit();
    const records = readLedger(paths, { problemOf: handoffs.handoffRecordProblem }).records;
    owed = (slug) => handoffs.handoffTapsOwedIn(records, slug);
  } catch {
    // no ledger, or one that can't be read: nothing waits there
  }
  const clock = await readClock(paths).catch(() => null);
  const limitsOf = limits === null ? null : await limitsReader(limits);
  const bots = await connect(async (session) => {
    const [projects, threads, routines] = await Promise.all([session.listProjects(), session.listThreads(), session.listRoutines()]);
    const records = kits.directory.joinBotRecords({ listing, projects, threads, specs });
    const out = [];
    for (const record of records) {
      if (record.project === null) continue;
      const name = typeof record.spec?.name === "string" && record.spec.name.trim() !== "" ? record.spec.name : record.slug;
      const own = threads.filter((thread) => thread.projectId === record.project.id).toSorted((a, b) => (b.id === record.homeThread?.id) - (a.id === record.homeThread?.id) || epoch(b.latestRunCompletedAt ?? b.latestRunStartedAt) - epoch(a.latestRunCompletedAt ?? a.latestRunStartedAt));
      const chats = [];
      for (const [index, thread] of own.entries()) {
        const home = thread.id === record.homeThread?.id;
        const request = thread.pendingRuntimeRequest;
        // The chat's read model: its newest message, and what a waiting card is about (bot-kit status `cardTarget`).
        const view = index < MESSAGE_READS_PER_BOT || request ? await session.threadChat(thread.id).catch(() => null) : null;
        const lastMessage = index < MESSAGE_READS_PER_BOT && view !== null ? newestMessage(view) : null;
        const pendingDetail = request ? await session.pendingPreview(thread.id, request.id).catch(() => null) : null;
        const pendingTarget = request && view !== null ? kits.status.cardTarget(view, request.id) : null;
        chats.push({ ...digestChatRow(thread, view, kits.script), title: home ? name : thread.title, home, lastMessage, pendingDetail, pendingTarget });
      }
      let runsToday = null;
      if (limitsOf !== null) {
        try {
          const status = await limitsOf(record.slug);
          runsToday = { count: status.today.automaticRuns, cap: status.limits.runsPerDay, paused: status.pause !== null };
        } catch {
          runsToday = null;
        }
      }
      out.push({
        slug: record.slug,
        name,
        chats,
        routines: routines.filter((routine) => routine.projectId === record.project.id).map(({ id, title, enabled, nextRunAt, lastRunStatus, lastRunAt }) => ({ id, title, enabled, nextRunAt, lastRunStatus, lastRunAt: lastRunAt ?? null })),
        runsToday,
        handoffsWaiting: owed(record.slug),
        heldMessages: held.get(record.slug) ?? 0,
        staleToday: stale.get(record.slug) ?? 0,
      });
    }
    return out;
  });
  return { ...kits.status.buildDigest({ now: now(), ...(clock?.timeZone ? { timeZone: clock.timeZone } : {}), bots }), timeZone: clock?.timeZone ?? null };
}

export function statusRoutes({ paths, connect = null, limits = null }) {
  return [["GET", ["v1", "status", "bots"], async () => collectStatus({ paths, connect, limits })]];
}
