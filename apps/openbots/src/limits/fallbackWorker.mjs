// The fallback switch (docs/design/fallback.md): when a Bot's model can't answer a message the owner
// sent for a named reason (a usage or rate limit, a sign-out, an overload, the network) before it
// did anything, the next model the owner picked answers that one message.
//
// Every few seconds, and only for Bots whose state names fallback models (none: no server call at
// all), one session with the server (the launcher's own, limits/t3.mjs):
//   1. the providers (who is signed in and ready: never a fallback on a provider that isn't);
//   2. each of the Bot's own chats (its home chat and the side chats the owner made: never a
//      handoff's, a group chat seat's, a Slack or Telegram chat, which are not in the state's list);
//   3. a chat whose newest run failed lately on a message the owner typed (no routine, no handoff,
//      no attachments, which the retry would not carry): bot-kit fallback `planFallback` with the
//      ledger's records says switch or not. On a switch: the ledger record FIRST, then the chat's
//      model, then the failed message again with two fixed ids. The server replays an accepted
//      command by its id, so a restart between any two steps finishes the switch and sends nothing
//      twice (fallback-mechanics-probe, measured);
//   4. a chat whose switch is open: when the retry has settled and the chat is idle, its model goes
//      back to the one it had (`shouldGoBack`), so the next message goes to the Bot's own model.
// A ledger it can't read stops all of it (the switch can no longer tell what already switched).
import * as Bots from "../control/bots.mjs";
import { BOTS_INSTANCE_ID, CODEX_BOTS_INSTANCE_ID, FAKE_INSTANCE_ID, WORKTREE_FAKE_INSTANCE } from "../control/botState.mjs";
import { FallbackLedgerError, markFallbackBack, readFallbackLedger, recordFallbackSwitch } from "./fallbackLedger.mjs";
import { loadFallbackKit } from "./kit.mjs";

export const FALLBACK_INTERVAL_MS = 5_000;
/** A failure older than this is never retried (a launcher that starts after a long stop doesn't answer last week's message). */
export const FRESH_FAILURE_MS = 10 * 60_000;
/** A switch whose retry never showed up within this long is given up: the chat goes back. */
export const PENDING_GIVE_UP_MS = 10 * 60_000;

/** Run statuses after which nothing more runs. */
const OVER = new Set(["completed", "interrupted", "failed", "cancelled", "rolled_back"]);

const allowedInstance = (instanceId, dev) =>
  instanceId === BOTS_INSTANCE_ID || instanceId === CODEX_BOTS_INSTANCE_ID || (dev === true && (instanceId === FAKE_INSTANCE_ID || WORKTREE_FAKE_INSTANCE.test(instanceId)));

/** A provider a Bot may run on now: a Bots instance, enabled, installed, ready, not signed out. */
export function providerReady(provider, dev) {
  return allowedInstance(provider.instanceId, dev) && provider.enabled === true && provider.installed !== false && provider.status === "ready" && provider.authStatus !== "unauthenticated";
}

const sameModel = (a, b) => a?.instanceId === b?.instanceId && a?.model === b?.model;
const epoch = (iso) => {
  const value = Date.parse(String(iso ?? ""));
  return Number.isFinite(value) ? value : null;
};

/** The Bots with fallback models picked: `{ botId, threads, fallback }`. */
export function botsWithFallback(paths, kit) {
  return Bots.listBots(paths).bots.flatMap((bot) => {
    const state = bot.state;
    if (!state || state.fallback === undefined) return [];
    const own = typeof state.providerInstanceId === "string" && typeof state.model === "string" ? { instanceId: state.providerInstanceId, model: state.model } : null;
    const fallback = kit.decodeBotFallback(state.fallback, own);
    if (fallback.kind !== "list") return [];
    const threads = [state.homeThreadId, ...(Array.isArray(state.chatThreadIds) ? state.chatThreadIds : [])].filter((id) => typeof id === "string");
    return [{ botId: bot.botId, threads: [...new Set(threads)], fallback }];
  });
}

/** The message the owner typed, as the run's user item: null for a routine's, a handoff's, a server's, or one with attachments. */
function ownersMessage(chat, run) {
  const user = chat.items.find((item) => item.kind === "user" && item.messageId === run.userMessageId);
  if (user === undefined) return null;
  if (user.createdBy !== "user" || user.creationSource !== "web" || user.scheduledTaskId !== null || user.senderThreadId !== null) return null;
  if ((user.attachments ?? []).length > 0 || typeof user.text !== "string" || user.text.trim() === "") return null;
  return user;
}

/** The run's failure as bot-kit's ProviderFailure: its last error item (not a live retry). */
function failureOf(items) {
  const error = items.findLast((item) => item.kind === "error" && (item.retry === null || item.retry === undefined)) ?? items.findLast((item) => item.kind === "error");
  if (error === undefined) return { failure: null, resetAt: null };
  return { failure: { failureClass: error.failureClass, code: error.code ?? null, message: error.message ?? null, retryable: error.retryable ?? null }, resetAt: epoch(error.resetAt) };
}

/**
 * The worker. `connect(body)`: one server session per look (limits/t3.mjs `t3Connector`), whose
 * session has `providers`, `threadChat`, `setThreadModel` and `resend`. `kit` (tests): bot-kit/fallback.
 */
export function createFallbackWorker({ paths, connect, log = () => {}, now = Date.now, intervalMs = FALLBACK_INTERVAL_MS, kit = null, listBots = botsWithFallback }) {
  let timer = null;
  let busy = false;
  let switched = 0;
  let back = 0;
  let stoppedBy = null;

  async function finishSwitch(session, record, chat) {
    // The record is there: put the chat on the fallback (again) and send the retry (again). Both are idempotent.
    if (!sameModel(chat.model, record.to)) await session.setThreadModel(record.threadId, record.to);
    const user = chat.items.find((item) => item.kind === "user" && item.messageId === record.messageId);
    if (user === undefined) throw new Error(`the failed message ${record.messageId} is no longer in the chat`);
    await session.resend(record.threadId, user.text, { messageId: record.retryMessageId, commandId: record.retryCommandId });
  }

  async function lookAtOpen(session, helpers, record, chat, ready) {
    const runs = chat.runs ?? [];
    const busyNow = runs.some((run) => !OVER.has(run.status));
    const retry = runs.find((run) => run.userMessageId === record.retryMessageId);
    if (retry === undefined) {
      if (now() - record.at > PENDING_GIVE_UP_MS) {
        // It never came: the chat goes back as it was, and the failed message keeps its card.
        if (!busyNow && sameModel(chat.model, record.to)) await session.setThreadModel(record.threadId, record.from);
        markFallbackBack(paths, record.threadId, record.messageId, { now: now() });
        log(`fallback: the retry of ${record.messageId} never ran; the chat is back on its own model`);
        return;
      }
      if (!busyNow) await finishSwitch(session, record, chat);
      return;
    }
    if (!OVER.has(retry.status) || busyNow) return;
    if (!sameModel(chat.model, record.to)) {
      // Someone moved the chat to another model since: theirs to keep.
      markFallbackBack(paths, record.threadId, record.messageId, { now: now() });
      return;
    }
    const episode = { reason: record.reason, from: record.from, to: record.to, at: record.at, until: record.until };
    const primaryReady = ready.some((instance) => instance.instanceId === record.from.instanceId);
    if (!helpers.shouldGoBack({ episode, now: now(), primaryReady })) return;
    await session.setThreadModel(record.threadId, record.from);
    markFallbackBack(paths, record.threadId, record.messageId, { now: now() });
    back += 1;
    log(`fallback: ${record.botId}'s chat is back on ${record.from.model}`);
  }

  async function lookAtChat(session, helpers, bot, threadId, chat, ready, providers, ledger) {
    const open = ledger.switches.find((entry) => entry.threadId === threadId && entry.backAt === null);
    if (open !== undefined) return lookAtOpen(session, helpers, open, chat, ready);
    const run = (chat.runs ?? []).at(-1);
    if (run === undefined || run.status !== "failed") return;
    const endedAt = epoch(run.completedAt) ?? epoch(run.startedAt) ?? epoch(run.requestedAt);
    if (endedAt === null || now() - endedAt > FRESH_FAILURE_MS) return;
    const user = ownersMessage(chat, run);
    if (user === null) return;
    const items = chat.items.filter((item) => item.runId === run.id || item === user);
    const { failure, resetAt } = failureOf(items);
    const primary = typeof run.instanceId === "string" && typeof run.model === "string" ? { instanceId: run.instanceId, model: run.model } : chat.model;
    const primaryProvider = providers.find((provider) => provider.instanceId === primary.instanceId);
    const plan = helpers.planFallback({
      threadId,
      messageId: run.userMessageId,
      runStatus: run.status,
      failure,
      resetAt,
      items,
      fallback: bot.fallback,
      primary,
      primaryInstance: primaryProvider === undefined ? null : { driver: primaryProvider.driver, signInKey: helpers.signInKeyOf(primaryProvider) },
      ready,
      switches: ledger.switches,
      failedAt: ledger.switches.filter((entry) => now() - entry.at < helpers.FAILED_SKIP_MS).map((entry) => ({ instanceId: entry.from.instanceId, model: entry.from.model, at: entry.at })),
      now: now(),
    });
    if (!plan.switch) return;
    // The chat's own selection (with its effort) when it is the model that failed; else the run's.
    const from = sameModel(chat.model, primary) ? chat.model : primary;
    const record = {
      botId: bot.botId,
      threadId,
      messageId: run.userMessageId,
      retryMessageId: plan.retryMessageId,
      retryCommandId: plan.retryCommandId,
      from,
      to: plan.to,
      reason: plan.reason,
      cause: plan.cause,
      at: now(),
      until: plan.until,
      backAt: null,
    };
    recordFallbackSwitch(paths, record, { now: now() });
    switched += 1;
    log(`fallback: ${bot.botId}'s message ${run.userMessageId} failed (${plan.cause}); ${plan.to.model} answers it`);
    await finishSwitch(session, record, chat);
  }

  async function tick() {
    if (busy || stoppedBy !== null) return;
    busy = true;
    try {
      const helpers = kit ?? (await loadFallbackKit());
      const bots = listBots(paths, helpers);
      let ledger;
      try {
        ledger = readFallbackLedger(paths);
      } catch (error) {
        if (error instanceof FallbackLedgerError) {
          stoppedBy = error.message;
          log(`fallback: ${error.message}`);
          return;
        }
        throw error;
      }
      const openThreads = new Set(ledger.switches.filter((entry) => entry.backAt === null).map((entry) => entry.threadId));
      if (bots.length === 0 && openThreads.size === 0) return;
      await connect(async (session) => {
        const providers = await session.providers();
        const ready = providers
          .filter((provider) => providerReady(provider, paths.dev === true))
          .map((provider) => ({ instanceId: provider.instanceId, driver: provider.driver, signInKey: helpers.signInKeyOf(provider), models: (provider.models ?? []).map((model) => ({ slug: model.slug, isDefault: model.isDefault === true })) }));
        // A Bot whose fallback was turned off still finishes and ends the switches it has open.
        const byBot = new Map(bots.map((bot) => [bot.botId, bot]));
        for (const entry of ledger.switches.filter((record) => record.backAt === null)) {
          if (!byBot.has(entry.botId)) byBot.set(entry.botId, { botId: entry.botId, threads: [], fallback: { kind: "none" } });
          const bot = byBot.get(entry.botId);
          if (!bot.threads.includes(entry.threadId)) bot.threads = [...bot.threads, entry.threadId];
        }
        for (const bot of byBot.values()) {
          for (const threadId of bot.threads) {
            try {
              const chat = await session.threadChat(threadId);
              // Each step re-reads the ledger it acts on: a record written this look is seen by the next chat.
              await lookAtChat(session, helpers, bot, threadId, chat, ready, providers, readFallbackLedger(paths));
            } catch (error) {
              if (error instanceof FallbackLedgerError) throw error;
              // A chat that can't be read (deleted, say) never keeps a switch open: past the give-up time it is over.
              const stale = readFallbackLedger(paths).switches.find((entry) => entry.threadId === threadId && entry.backAt === null && now() - entry.at > PENDING_GIVE_UP_MS);
              if (stale !== undefined) markFallbackBack(paths, stale.threadId, stale.messageId, { now: now() });
              else log(`fallback: ${bot.botId} chat ${threadId}: ${error?.message ?? error}`);
            }
          }
        }
      });
    } catch (error) {
      if (error instanceof FallbackLedgerError) {
        stoppedBy = error.message;
        log(`fallback: ${error.message}`);
      } else {
        log(`fallback: ${error?.message ?? error}`);
      }
    } finally {
      busy = false;
    }
  }

  return {
    tick,
    start() {
      timer ??= setInterval(() => void tick(), intervalMs);
      timer.unref?.();
    },
    stop() {
      if (timer !== null) clearInterval(timer);
      timer = null;
    },
    status: () => ({ switched, back, stoppedBy }),
  };
}
