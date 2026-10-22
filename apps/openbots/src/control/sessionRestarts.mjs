// After the launcher rewrote a Bot's AGENTS.md (personaRefresh.mjs), or turned its Computer on or
// off (computerApi.mjs, CP-01): the Bot's threads restart their provider sessions, so the next turn
// reads it. Claude and Codex load instruction files
// when a session starts, and T3 keeps the session between turns (real-Claude QA RC-02).
//
// The same machinery bot-web uses after a save (lib/bots/sessions.tsx), from the launcher's side:
// the adapter's `restartIdleSession` reads the thread's projection and detaches its sessions only
// when it is quiet (`sessionRestartPlan`); a busy thread (a run, a waiting approval, background
// work) is asked again later, at `retryMs`, then left to T3, which ends an idle session after 30
// minutes on its own. Through the launcher's own T3 session (the limits worker's,
// `orchestration:operate`). In memory: a launcher restart restarts T3 too, and its sessions with it.

/** When to ask a busy (or unreachable) thread again. */
export const RESTART_RETRY_MS = Object.freeze([15_000, 60_000, 300_000, 900_000]);

/**
 * `connect(body)` runs `body(session)` with the launcher's T3 session (limits/t3.mjs
 * `t3Connector`: `restartIdleSession(threadId)`, `projectThreadIds(projectId)`).
 */
export function createSessionRestarter({ connect, schedule = defaultSchedule, retryMs = RESTART_RETRY_MS, log = () => {} }) {
  let closed = false;
  const attempt = async (threadIds, round) => {
    if (closed || threadIds.length === 0) return { restarted: [], later: [] };
    let restarted = [];
    let later = threadIds;
    try {
      ({ restarted, later } = await connect(async (session) => {
        const done = [];
        const busy = [];
        for (const threadId of threadIds) {
          let outcome;
          try {
            outcome = await session.restartIdleSession(threadId);
          } catch {
            outcome = "failed";
          }
          (outcome === "busy" || outcome === "failed" ? busy : done).push(threadId);
        }
        return { restarted: done, later: busy };
      }));
    } catch (error) {
      log(`session restart: couldn't reach the server to restart sessions (${error?.message ?? error}); trying again later`);
    }
    if (later.length > 0) {
      const delay = retryMs[round];
      if (delay === undefined) log(`session restart: ${later.length} chat(s) stayed busy; their sessions pick up the change (a new AGENTS.md, the Computer) when the server ends them (30 idle minutes)`);
      else schedule(() => void attempt(later, round + 1), delay);
    }
    return { restarted, later };
  };
  return {
    /**
     * Restarts a refreshed Bot's threads when quiet: `threadIds` (its stored ones) and every other
     * thread of its T3 project. Resolves after the first try (busy ones are retried later).
     */
    async request({ projectId = null, threadIds = [] }) {
      let ids = [...threadIds];
      if (projectId !== null) {
        try {
          const others = await connect((session) => session.projectThreadIds(projectId));
          ids = [...new Set([...ids, ...others])];
        } catch {
          // The stored threads alone (T3 unreachable now: the tries below say so).
        }
      }
      return attempt(ids, 0);
    },
    close() {
      closed = true;
    },
  };
}

function defaultSchedule(run, ms) {
  setTimeout(run, ms).unref();
}
