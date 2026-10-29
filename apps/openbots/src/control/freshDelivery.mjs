// One fresh delivery into a chat (docs/hld/handoffs-rooms.md "Phase 1 measurements", the deviation
// from Fable r1 change 1 as approved): reserve (T3 `defer_start`), restart (detach every live session
// while the reservation holds the chat), verify twice, release, verify at start (no run between the
// baseline and it, and a native conversation the chat never had: `priorNatives`). Any failed check,
// or a reservation not released in time, interrupts (or cancels) the run: nothing starts unless it
// starts fresh. The handoff worker delivers handoffs and answers with it; the room host every wake
// of a room seat (rooms phase 1, R5). Only the launcher's own server session makes these commands.

const nowIso = (ms) => new Date(ms).toISOString();

/**
 * One delivery attempt into `threadId`. `{ outcome: "busy" }` (try later), `{ outcome: "started", runId }`,
 * `{ outcome: "refused", reason }`, `{ outcome: "stopped" }`. `persist(delivery)` writes the caller's
 * record of the delivery before every effect (crash safety). `halt()`: why to give the reservation up
 * now (`"stopping"`, `"paused"`) or null; `stopped()`: the owner stopped this one. `fresh`: the
 * refusal's words ("OpenBots couldn't give <B> a clean start …").
 */
export async function deliverFresh({ lookups, delivery: d, fresh, timeoutMs, now = () => Date.now(), sleep, log = () => {}, halt = () => null, stopped = () => false, threadId, senderThreadId, text, previous, persist, label = "handoff" }) {
  const quiet = d.deliveryReadiness(await lookups.projection(threadId));
  if (quiet.kind !== "ready") return { outcome: "busy" };
  const attempt = (previous?.attempt ?? 0) + 1;
  const messageId = `${previous?.idBase}-${attempt}`;
  const delivery = { messageId, attempt, nonce: previous.nonce, runId: null, reservedAt: nowIso(now()), startedAt: null, files: previous.files, withdrawn: previous.withdrawn, baseline: quiet.baseline, priorNatives: [...quiet.priorNatives] };
  await persist(delivery);
  const withdraw = async (reason, runId) => {
    if (runId) await lookups.interruptRun(threadId, runId, `OpenBots: this ${label} couldn't get a clean start`).catch(() => undefined);
    await persist({ ...delivery, reservedAt: null, runId: null, withdrawn: [...delivery.withdrawn, messageId] });
    return { outcome: "refused", reason };
  };
  try {
    await lookups.deliver({ threadId, messageId, commandId: `${messageId}:reserve`, text, senderThreadId, mode: "reserve" });
  } catch (error) {
    log(`${label}: the server refused the reservation in chat ${threadId} (${error?.message ?? error}); trying again later`);
    await persist({ ...delivery, reservedAt: null });
    return { outcome: "busy" };
  }
  const started = now();
  // Restart at once, whatever the projection says is live (a session it doesn't list yet is still
  // let go); again while one shows live, at most each second.
  await lookups.detachSessions(threadId).catch((error) => log(`${label}: detaching ${threadId}'s sessions failed (${error?.message ?? error}); checking`));
  let detachedAt = now();
  let quietChecks = 0;
  let missing = 0;
  let released = now();
  for (;;) {
    const halted = halt();
    if (halted !== null || stopped()) {
      const run = d.runOfMessage(await lookups.projection(threadId), messageId);
      if (run?.status === "queued") await lookups.cancelQueuedRun(threadId, run.id).catch(() => undefined);
      // Who stopped it, as the chat says it (bot-kit chat/stops.ts): the owner's Stop or pause, or the launcher shutting down.
      else if (run !== null) await lookups.interruptRun(threadId, run.id, halted === "paused" ? `OpenBots: the owner paused ${label}s` : halted === "stopping" ? "OpenBots: it was shutting down" : `OpenBots: the owner stopped the ${label}`).catch(() => undefined);
      await persist({ ...delivery, reservedAt: null, withdrawn: run !== null && run.status !== "queued" ? [...delivery.withdrawn, messageId] : delivery.withdrawn });
      // Paused (or the launcher stopping): it stays queued for later; the owner's Stop stops it.
      return { outcome: stopped() && halted !== "stopping" ? "stopped" : "busy" };
    }
    const projection = await lookups.projection(threadId);
    const state = d.reservationCheck(projection, { messageId, baseline: quiet.baseline });
    // Released only after two quiet checks in a row: the detach has settled.
    quietChecks = state.kind === "ready" ? quietChecks + 1 : 0;
    if (state.kind === "ready" && quietChecks >= 2) {
      await lookups.releasePreparedRun(threadId, state.runId, `${messageId}:release`);
      released = now();
      break;
    }
    if (state.kind === "queued") {
      // A run started first: T3 queued the reservation. Cancelled at once (T3 removes it and its message); later, again.
      await lookups.cancelQueuedRun(threadId, state.runId).catch(() => undefined);
      await persist({ ...delivery, reservedAt: null });
      return { outcome: "busy" };
    }
    if (state.kind === "missing") {
      missing += 1;
      if (missing > 8) {
        await persist({ ...delivery, reservedAt: null });
        return { outcome: "busy" };
      }
    } else if (state.kind === "broken") return withdraw(fresh, state.runId);
    else if (state.kind === "reserved" && now() - detachedAt >= 1000) {
      detachedAt = now();
      await lookups.detachSessions(threadId).catch(() => undefined);
    }
    if (now() - started > timeoutMs) return withdraw(fresh, state.kind === "missing" ? null : state.runId);
    await sleep(150);
  }
  for (;;) {
    const projection = await lookups.projection(threadId);
    const check = d.startCheck(projection, { messageId, baseline: quiet.baseline, priorNatives: quiet.priorNatives });
    if (check.kind === "fresh") {
      await persist({ ...delivery, runId: check.runId, startedAt: nowIso(now()) });
      return { outcome: "started", runId: check.runId };
    }
    if (check.kind === "stale") {
      log(`${label}: ${messageId} in ${threadId} didn't start clean (${check.reason}); withdrawn`);
      return withdraw(fresh, check.runId);
    }
    if (now() - started > timeoutMs * 2) return withdraw(fresh, check.kind === "missing" ? null : check.runId);
    // As early as it can be seen (HLD T15): every 50 ms for the first 10 s after the release.
    await sleep(now() - released < 10_000 ? 50 : 150);
  }
}
