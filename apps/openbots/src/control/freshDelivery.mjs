// One fresh delivery into a chat (docs/hld/handoffs-rooms.md): T3's own fresh-context send
// (`message.dispatch` with `freshContext: true`, capability `freshContext`): the server starts the
// run in a new agent session with none of the chat's earlier context, and ends the sessions it had,
// so a grant made in one ("Allow this session") never reaches the delivery. The handoff worker
// delivers handoffs and answers with it; the room host every wake of a room seat. Only the
// launcher's own server session makes these commands.

const nowIso = (ms) => new Date(ms).toISOString();

/**
 * One delivery attempt into `threadId`: `{ outcome: "busy" }` (try later), `{ outcome: "started", runId }`,
 * or `{ outcome: "stopped" }`. Only into a quiet chat (adapter delivery.ts `deliveryReadiness`): a
 * fresh send while a run works would wait behind it, and one while background work runs is refused.
 * `persist(delivery)` writes the caller's record before the send (crash safety: `reservedAt` set,
 * `startedAt` not yet, is a send whose run isn't recorded) and once its run is known. `halt()`:
 * why to hold off now (`"stopping"`, `"paused"`) or null; `stopped()`: the owner stopped this one.
 */
export async function deliverFresh({ lookups, delivery: d, timeoutMs, now = () => Date.now(), sleep, log = () => {}, halt = () => null, stopped = () => false, threadId, senderThreadId, text, previous, persist, label = "handoff" }) {
  const quiet = d.deliveryReadiness(await lookups.projection(threadId));
  if (quiet.kind !== "ready") return { outcome: "busy" };
  if (halt() !== null || stopped()) return { outcome: stopped() && halt() !== "stopping" ? "stopped" : "busy" };
  const attempt = (previous?.attempt ?? 0) + 1;
  const messageId = `${previous?.idBase}-${attempt}`;
  const delivery = { messageId, attempt, nonce: previous.nonce, runId: null, reservedAt: nowIso(now()), startedAt: null, files: previous.files, withdrawn: previous.withdrawn, baseline: quiet.baseline };
  await persist(delivery);
  try {
    await lookups.deliver({ threadId, messageId, commandId: `${messageId}:send`, text, senderThreadId, freshContext: true });
  } catch (error) {
    log(`${label}: the server refused the delivery in chat ${threadId} (${error?.message ?? error}); trying again later`);
    await persist({ ...delivery, reservedAt: null });
    return { outcome: "busy" };
  }
  const sent = now();
  for (;;) {
    const run = d.runOfMessage(await lookups.projection(threadId), messageId);
    if (run !== null && run.status === "queued") {
      // A run started between the check and the send: T3 queued it behind. Cancelled (T3 removes it and its message); later, again.
      await lookups.cancelQueuedRun(threadId, run.id).catch(() => undefined);
      await persist({ ...delivery, reservedAt: null });
      return { outcome: "busy" };
    }
    if (run !== null) {
      // Stopped or paused while it went in: its run is interrupted, as the chat says it (bot-kit chat/stops.ts).
      const halted = halt();
      if (halted !== null || stopped()) {
        await lookups.interruptRun(threadId, run.id, halted === "paused" ? `OpenBots: the owner paused ${label}s` : halted === "stopping" ? "OpenBots: it was shutting down" : `OpenBots: the owner stopped the ${label}`).catch(() => undefined);
        await persist({ ...delivery, reservedAt: null, withdrawn: [...delivery.withdrawn, messageId] });
        return { outcome: stopped() && halted !== "stopping" ? "stopped" : "busy" };
      }
      await persist({ ...delivery, runId: run.id, startedAt: nowIso(now()) });
      return { outcome: "started", runId: run.id };
    }
    if (now() - sent > timeoutMs) {
      log(`${label}: ${messageId} made no run in ${threadId}; trying again later`);
      await persist({ ...delivery, reservedAt: null });
      return { outcome: "busy" };
    }
    await sleep(50);
  }
}

/**
 * A delivery a stopped launcher left between its send and its record (`reservedAt` without
 * `startedAt`): `{ next, started }`. A run T3 made for it is the delivery's (fresh by T3's own
 * send); a queued one is cancelled and an earlier build's reservation (`preparing`) cut, both tried
 * again; no run: the send never landed, tried again.
 */
export async function recoverFresh({ lookups, delivery: d, threadId, record, now = () => Date.now(), label = "handoff" }) {
  const run = d.runOfMessage(await lookups.projection(threadId), record.messageId);
  const retry = { ...record, reservedAt: null, runId: null };
  if (run === null) return { next: retry, started: false };
  if (run.status === "queued") {
    await lookups.cancelQueuedRun(threadId, run.id).catch(() => undefined);
    return { next: retry, started: false };
  }
  if (run.status === "preparing") {
    await lookups.interruptRun(threadId, run.id, `OpenBots: a ${label} reservation the launcher no longer holds`).catch(() => undefined);
    return { next: { ...retry, withdrawn: [...(record.withdrawn ?? []), record.messageId] }, started: false };
  }
  return { next: { ...record, runId: run.id, startedAt: nowIso(now()) }, started: true };
}
