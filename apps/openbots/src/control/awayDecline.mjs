// "Declined while you were away" (research 28 §5 item 3; bot-kit routines/away.ts): a card in a
// run nobody can answer where it started waits its time, then the launcher declines it with ONE
// fixed note (`AWAY_REDIRECT_TEXT`: don't retry, don't work around it, use a safer way or skip the
// step, carry on). Where the provider takes words with a decline (T3's `feedback`, Claude's cards:
// the chat view's `feedback`), the note IS the decline's reason, read in the same turn; elsewhere
// (Codex, the ACP agents) it follows the decline as a message into that run. Two kinds of run qualify:
//   routine   a routine's run (the handoff ledger's `runOrigin` says `routine`), after the routine
//             wait: the limits config's `defaults.awayDeclineMinutes` (10 by default, 0 = off),
//             and a run the note itself started (a follow-up: declined, no second note);
//   channel   a run in a Bot's channel chat ("Slack", "Telegram": phase 1 answers no card from a
//             channel, docs/hld/channels.md §4.1), after that surface's session idle limit (the
//             channel session's expiry; "Never expire" turns it off).
// Never an owner's run (home or side chat: the owner is there), a handoff or room run, or one
// nobody can attribute; never a card someone holds in the claim registry (the owner has it on
// screen). It runs inside the saved-rules answerer (its shell watch, its session, its claims) and
// answers only `decline`: the decision is a constant here, nothing ever allows.
//
// The ledger is the Bot's rules audit (rules.mjs, hash-chained, the launcher's receipts of every
// card it answered): `away-declined` is written AFTER the decline went through (the ledger never
// says declined for a card that wasn't; a refused decline is retried, up to MAX_DECLINE_TRIES), then
// `away-note` with `delivered`, or `skipped: "run-ended"`, or `code: "REDIRECT_NOT_DELIVERED"` and
// the error when T3 refused the note. Once per card: a card the audit names is never declined or
// noted again (and the note's ids are the card's, so a replay upserts in T3).
import { readChannelsConfig, channelChatEntries } from "../channels/config.mjs";
import { importKit } from "../kit.mjs";
import { loadLimitsKit } from "../limits/kit.mjs";
import { readLimitsConfig } from "../limits/store.mjs";
import { appendRuleAudit, readRuleAudit } from "./rules.mjs";

/** The one decision this module ever sends. */
export const AWAY_DECISION = "decline";
/** What the ledger and the report say when the note couldn't be sent. */
export const REDIRECT_NOT_DELIVERED = "REDIRECT_NOT_DELIVERED";
/** A card the owner holds (on screen) is looked at again this often. */
export const HELD_RECHECK_MS = 60_000;
/** A decline the server refused is tried again this much later, up to MAX_DECLINE_TRIES in all. */
export const DECLINE_RETRY_MS = 30_000;
export const MAX_DECLINE_TRIES = 3;
/** The decliner's own claim (ruleClaims.mjs `by`): never the rules answerer's, so neither can free the other's. */
export const AWAY_CLAIM = Object.freeze({ by: "away" });
/**
 * However old a card is when it is first seen (the launcher started after it was asked), it is
 * declined no sooner than this: a saved rule's Allow once (the answerer reads for up to ~3 s) goes first.
 */
export const FIRST_SEEN_GRACE_MS = 5_000;

let awayKit = null;
export const loadAwayKit = () => (awayKit ??= importKit("bot-kit/routines/away"));

/**
 * QA's short wait (a dev launcher only): OPEN_BOTS_DEV_AWAY_DECLINE_MS, 1 s to 1 h, for routine and
 * channel cards alike; else null (the configured waits apply).
 */
export function devAwayWaitMs({ dev, env = process.env } = {}) {
  const raw = String(env.OPEN_BOTS_DEV_AWAY_DECLINE_MS ?? "").trim();
  if (dev !== true || !/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return value >= 1_000 && value <= 3_600_000 ? value : null;
}

/** A routine run's wait (ms), or null when it is off. A limits config that doesn't read keeps the default. */
export async function routineAwayWaitMs(paths) {
  const kit = await loadLimitsKit();
  let minutes = kit.DEFAULT_AWAY_DECLINE_MINUTES;
  try {
    minutes = readLimitsConfig(paths, kit).defaults.awayDeclineMinutes ?? kit.DEFAULT_AWAY_DECLINE_MINUTES;
  } catch {
    minutes = kit.DEFAULT_AWAY_DECLINE_MINUTES;
  }
  return minutes > 0 ? minutes * 60_000 : null;
}

/** A channel run's wait (ms): its surface's session idle limit, null for "Never expire". */
export async function channelAwayWaitMs(paths, surface) {
  const session = (await readChannelsConfig(paths)).surfaces[surface]?.session ?? null;
  if (session === null || session.never === true || !Number.isFinite(session.idleMs) || session.idleMs <= 0) return null;
  return session.idleMs;
}

/**
 * Which kind of away run this card's run is: `{ kind: "routine" | "channel", followUp, surface? }`
 * or null (an owner's run, a handoff's, one nobody can attribute). `origin`: the handoff ledger's
 * `runOrigin` for the run; `channel`: the channel chat entry of the thread, if it is one.
 */
export function awayClass({ origin, channel = null, run = null, isAwayMessageId }) {
  if (channel !== null) return { kind: "channel", followUp: isAwayMessageId(run?.userMessageId), surface: channel.surface };
  if (origin === "routine") return { kind: "routine", followUp: false };
  // A run the note started (T3 queued it behind the routine's run): a server-made message, so the ledger says unknown.
  if (origin === "unknown" && isAwayMessageId(run?.userMessageId)) return { kind: "routine", followUp: true };
  return null;
}

/** The audit's away entries of a Bot (none when it doesn't verify), for one thread (and run) when given. */
export function awayEntries(paths, botId, { threadId = null, runId = null } = {}) {
  const audit = readRuleAudit(paths, botId);
  if (audit.status !== "verified") return [];
  return audit.entries.filter((entry) => (entry.event === "away-declined" || entry.event === "away-note") && (threadId === null || entry.threadId === threadId) && (runId === null || entry.runId === runId));
}

/**
 * The cards the launcher declined while nobody was there, as bot-kit `awayDeclines` takes them
 * (its ledger side): `{ requestId, kind, what, delivered, runId }` for a thread (and a run).
 * `delivered` is false only when the audit says the note wasn't sent.
 */
export function awayDeclinesOf(paths, botId, { threadId = null, runId = null } = {}) {
  const entries = awayEntries(paths, botId, { threadId, runId });
  return entries
    .filter((entry) => entry.event === "away-declined")
    .map((entry) => {
      const note = entries.find((other) => other.event === "away-note" && other.requestId === entry.requestId);
      return { requestId: entry.requestId, kind: entry.kind, what: entry.what ?? null, delivered: note === undefined || note.delivered === true || note.skipped === "run-ended", runId: entry.runId ?? null };
    });
}

/**
 * The decliner. `lookups()`: the answerer's open shell lookups (null while it has none); `botOf(threadId)`:
 * the thread's Bot (`{ botId, identity }`) or null (a room's seat, no Bot); `attribution`: the
 * handoff ledger's `ledgerAttribution`. `waits` (tests): `{ routine(), channel(surface) }` in ms.
 */
export function createAwayDecliner({ paths, claims, attribution, lookups, botOf, log = () => {}, env = process.env, now = () => Date.now(), setTimer = (fn, ms) => setTimeout(fn, ms).unref?.() ?? null, clearTimer = (handle) => clearTimeout(handle), waits = null, graceMs = FIRST_SEEN_GRACE_MS, retryMs = DECLINE_RETRY_MS }) {
  /** `${threadId} ${requestId}` → the card's timer (or "done"). */
  const cards = new Map();
  let stopping = false;
  let declined = 0;
  let notes = 0;
  let undelivered = 0;
  const dev = devAwayWaitMs({ dev: paths.dev === true, env });
  const routineWait = async () => dev ?? (waits?.routine ? await waits.routine() : await routineAwayWaitMs(paths));
  const channelWait = async (surface) => dev ?? (waits?.channel ? await waits.channel(surface) : await channelAwayWaitMs(paths, surface));

  const already = (botId, threadId, requestId) => awayEntries(paths, botId, { threadId }).some((entry) => entry.requestId === requestId);

  /**
   * The card and what it is: `{ chat, approval, runId, cls }`; `{ cls: null }` once its run is known
   * to be the owner's own (who sent a run's message never changes); null for anything else that
   * isn't an away card now and may still turn out to be one (not there yet, not attributed).
   */
  async function read(threadId, requestId) {
    const open = lookups();
    if (open === null) return null;
    const chat = await open.threadChat(threadId);
    const approval = (chat?.pending?.approvals ?? []).find((candidate) => candidate.requestId === requestId) ?? null;
    if (approval === null || approval.live === false) return null;
    const runId = approval.runId ?? (chat.items ?? []).find((item) => item.kind === "approval" && item.requestId === requestId)?.runId ?? null;
    const run = (chat.runs ?? []).find((candidate) => candidate.id === runId) ?? null;
    const { isAwayMessageId } = await loadAwayKit();
    const channel = channelChatEntries(paths).find((entry) => entry.threadId === threadId) ?? null;
    let origin = "unknown";
    if (channel === null) {
      try {
        origin = (await attribution(chat, runId, threadId, open.threadChat)).origin;
      } catch {
        origin = "unknown";
      }
    }
    const cls = awayClass({ origin, channel, run, isAwayMessageId });
    if (cls === null) return origin === "owner" ? { cls } : null;
    return { chat, approval, runId, cls };
  }

  /** A pending card the shell named: an away card gets its timer (once). */
  async function consider(threadId, requestId) {
    const key = `${threadId} ${requestId}`;
    if (stopping || cards.has(key)) return;
    if (cards.size > 5000) for (const [other, handle] of cards) if (handle === "done") cards.delete(other);
    const bot = botOf(threadId);
    if (bot === null || bot.identity === null) return;
    cards.set(key, "reading");
    const seenAt = now();
    // The shell can name a card before the thread's projection holds it.
    let card = null;
    for (const waitMs of [0, 250, 750, 2000]) {
      if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
      if (stopping) return;
      card = await read(threadId, requestId).catch(() => null);
      if (card !== null) break;
    }
    if (!card?.cls || already(bot.botId, threadId, requestId)) {
      cards.set(key, "done");
      return;
    }
    const waitMs = card.cls.kind === "channel" ? await channelWait(card.cls.surface) : await routineWait();
    if (waitMs === null) {
      cards.set(key, "done");
      return;
    }
    const asked = Date.parse(card.approval.createdAt ?? "");
    const due = Math.max((Number.isFinite(asked) ? asked : seenAt) + waitMs, seenAt + graceMs);
    schedule(key, threadId, requestId, Math.max(0, due - now()));
  }

  function schedule(key, threadId, requestId, ms) {
    if (stopping) return;
    cards.set(
      key,
      setTimer(() => {
        void fire(key, threadId, requestId).catch((error) => log(`away: ${requestId}: ${error?.message ?? error}`));
      }, ms) ?? "timer",
    );
  }

  /** Declines tried per card (a refused one is tried again, a few times). */
  const tries = new Map();

  /** The wait is over: decline (with the note as its reason when the provider takes one), record it once it went through, then the note, once (never into an ended run). */
  async function fire(key, threadId, requestId) {
    if (stopping) return;
    const bot = botOf(threadId);
    const open = lookups();
    if (bot === null || bot.identity === null) return void cards.set(key, "done");
    // Reconnecting: look again shortly (the shell's snapshot names the card again too).
    if (open === null) return schedule(key, threadId, requestId, 5_000);
    const card = await read(threadId, requestId);
    if (!card?.cls || already(bot.botId, threadId, requestId)) return void cards.set(key, "done");
    // The owner has it on screen (or a tab's edit grant holds it): they are there; look again later.
    if (!claims.claim(threadId, requestId, "rule", AWAY_CLAIM)) return schedule(key, threadId, requestId, HELD_RECHECK_MS);
    const { AWAY_REDIRECT_TEXT, awayCardWhat, awayMessageId } = await loadAwayKit();
    const what = awayCardWhat(card.chat, requestId, card.approval.nativeId ?? null);
    const base = { threadId, requestId, runId: card.runId, kind: card.approval.requestKind, class: card.cls.kind, ...(card.cls.surface ? { surface: card.cls.surface } : {}) };
    // A follow-up run (the note started it) is declined bare: no second note.
    const withFeedback = card.approval.feedback === true && !card.cls.followUp;
    try {
      if (withFeedback) await open.declineWithFeedback(threadId, requestId, AWAY_REDIRECT_TEXT);
      else await open.respond(threadId, requestId, AWAY_DECISION);
    } catch (error) {
      // Not declined: nothing recorded, tried again later (a card the owner answers meanwhile is gone by then).
      const tried = (tries.get(key) ?? 0) + 1;
      tries.set(key, tried);
      log(`away: couldn't decline ${requestId} in ${threadId} (try ${tried} of ${MAX_DECLINE_TRIES}): ${error?.message ?? error}`);
      return tried < MAX_DECLINE_TRIES ? schedule(key, threadId, requestId, retryMs) : void cards.set(key, "done");
    } finally {
      claims.release(threadId, requestId, "rule", AWAY_CLAIM);
    }
    tries.delete(key);
    declined += 1;
    cards.set(key, "done");
    try {
      // Recorded once it went through: the ledger never says declined for a card that wasn't.
      appendRuleAudit(paths, bot.botId, { event: "away-declined", ...base, what, ...(card.cls.followUp ? { followUp: true } : {}) });
    } catch (error) {
      log(`away: declined ${requestId} in ${threadId}, but couldn't record it: ${error?.message ?? error}`);
    }
    log(`away: declined ${requestId} in ${threadId} (${card.cls.kind} run, nobody there)`);
    // A run the note started gets no second note: the card is declined and the run ends (no loop).
    if (card.cls.followUp) return;
    const messageId = awayMessageId(requestId);
    if (withFeedback) {
      notes += 1;
      try {
        appendRuleAudit(paths, bot.botId, { event: "away-note", threadId, requestId, runId: card.runId, messageId, delivered: true, via: "feedback" });
      } catch (error) {
        log(`away: couldn't record the note with ${requestId}'s decline: ${error?.message ?? error}`);
      }
      return;
    }
    // Its run already ended (a card T3 left open): a note would start a new run. Recorded, never sent.
    const ran = card.chat.runs?.find((candidate) => candidate.id === card.runId) ?? null;
    if (ran !== null && ran.completedAt) {
      try {
        appendRuleAudit(paths, bot.botId, { event: "away-note", threadId, requestId, runId: card.runId, messageId, delivered: false, skipped: "run-ended" });
      } catch (error) {
        log(`away: couldn't record the skipped note after ${requestId}: ${error?.message ?? error}`);
      }
      return;
    }
    let delivered = false;
    let failure = null;
    try {
      await open.deliver({ threadId, messageId, commandId: `${messageId}:note`, text: AWAY_REDIRECT_TEXT, intent: "auto" });
      delivered = true;
      notes += 1;
    } catch (error) {
      failure = String(error?.message ?? error).slice(0, 300);
      undelivered += 1;
      log(`away: ${REDIRECT_NOT_DELIVERED}: the note after ${requestId} in ${threadId}: ${failure}`);
    }
    try {
      appendRuleAudit(paths, bot.botId, { event: "away-note", threadId, requestId, runId: card.runId, messageId, delivered, ...(delivered ? {} : { code: REDIRECT_NOT_DELIVERED, error: failure }) });
    } catch (error) {
      log(`away: couldn't record the note after ${requestId}: ${error?.message ?? error}`);
    }
  }

  return {
    consider: (threadId, requestId) => consider(threadId, requestId).catch((error) => log(`away: ${error?.message ?? error}`)),
    stop() {
      stopping = true;
      for (const handle of cards.values()) if (typeof handle !== "string") clearTimer(handle);
      cards.clear();
    },
    status: () => ({ declined, notes, undelivered }),
  };
}
