// A page still open from before an update answers a Claude Bot's card with "Allow this session",
// straight to the server. The server hands Claude whatever Claude suggested for the call, or a rule
// for the whole tool, and Claude goes on without asking until its process ends: later edits are
// saved and later commands run with no card, and Revoke, a reload and another tab change nothing.
// This version never sends that answer (the adapter's policy.ts CLAUDE_SESSION_WIDE), and nothing
// here stands between an old page and the server. So the launcher looks for such an answer in the
// chats of the Bots' Claude instance and ends that Claude session once the chat is quiet: no turn,
// no queued message, no helper and no background command is cut short. The next message goes on
// with the same conversation in a new process, which asks. Until then (the rest of that turn, and
// what is queued or still runs behind it) Claude doesn't ask.
//
// A chat is looked at after each of its turns, and once when the server's list is read (a restart, a
// new connection), when its session may still be alive. Not only after a card was seen open in it:
// the server lists a chat at most every 50 ms, so a card answered at once is never listed. The record
// read then is never older than the row that led to it: the server lists a change once it is stored,
// with a row read from the same database, and Claude hears an answer only once that is stored. So "it
// was told nothing" holds until the chat works again.
//
// Asked to end, a session leaves the server's record before its process is gone, so its absence
// proves nothing: the chat stays watched until a live session of it is seen that was told nothing,
// the next turn's. One that is seen again is ended again, and one that couldn't be read or asked is
// tried again; each is logged.
import { BOTS_INSTANCE_ID } from "./config.mjs";

/** Between looks while it can't be read, or its record is ahead of the list; the last one repeats. */
export const LOOK_AGAIN_MS = Object.freeze([2_000, 10_000, 30_000, 60_000]);
/** The server keeps a quiet Claude process for minutes, and one it holds open at most 4 hours. */
const ALIVE_AT_MOST_MS = 5 * 60 * 60_000;

const working = (thread) => Boolean(thread.activeRunId) || (thread.backgroundTasks ?? 0) > 0;
/** Whether the chat's Claude process may be alive, as the server's list has it. */
function mayBeAlive(thread, now) {
  if (working(thread) || thread.pendingRuntimeRequest) return true;
  const over = Date.parse(thread.latestRunCompletedAt ?? "");
  return Number.isFinite(over) && now - over < ALIVE_AT_MOST_MS;
}

/** `lookups()`: the open session's calls (the adapter's `watchShell`), or null while not connected. */
export function createSessionAllows({ lookups, log = () => {}, now = Date.now, schedule = (run, ms) => setTimeout(run, ms).unref?.() }) {
  /**
   * Chats to look at: `row`, as last listed; `asked`: its session was asked to end, and no new one
   * was seen yet; `queued`: a look waits its turn; `later`: the planned one; `waits`: how many in a row.
   */
  const watched = new Map();
  /** When each chat's latest turn was over, as last listed: another time is a turn nobody looked at yet. */
  const over = new Map();
  let stopped = false;
  /** One look at a time: a restart may name many chats. */
  let looks = Promise.resolve();

  function due(entry) {
    entry.later = null;
    if (entry.queued) return;
    entry.queued = true;
    looks = looks.then(() => look(entry));
  }

  /** A look later on, unless the list brings one sooner. Resolves to how long that is, in seconds. */
  function again(entry) {
    const ms = LOOK_AGAIN_MS[Math.min(entry.waits, LOOK_AGAIN_MS.length - 1)];
    entry.waits += 1;
    const mine = (entry.later = {});
    schedule(() => {
      if (entry.later === mine) due(entry);
    }, ms);
    return ms / 1000;
  }

  async function look(entry) {
    entry.queued = false;
    const { row } = entry;
    const { id } = row;
    const holds = () => !stopped && watched.get(id) === entry;
    const open = lookups();
    // Not connected: the next list names it again.
    if (!holds() || open === null) return;
    let outcome;
    try {
      outcome = await open.endSessionAllows(id);
    } catch (error) {
      if (holds()) log(`session allows: ${id}: couldn't check or end its Claude session, which may go on without asking (${error?.message ?? error}); trying again in ${again(entry)} s`);
      return;
    }
    if (!holds()) return;
    if (outcome === "restarted") {
      log(`session allows: ${id}: a card was answered for the whole session by an older page; ending its Claude session, so the next turn asks again`);
      entry.asked = true;
      entry.waits = 0;
      // A turn that began meanwhile is on the old session or a new one: that is still to be seen.
      if (entry.row.activeRunId) again(entry);
      return;
    }
    if (outcome === "busy") {
      if (entry.asked) log(`session allows: ${id}: its Claude session was asked to end and still runs; ending it again once the chat is quiet`);
      entry.asked = false;
      // The list says when that is over. When it says quiet already, a turn is about to begin.
      if (!working(entry.row)) again(entry);
      return;
    }
    // No live session at all: after an end that is not yet the next turn's.
    if (outcome === "none" && entry.asked) {
      if (entry.row.activeRunId) again(entry);
      return;
    }
    // A turn that began meanwhile may have had a card answered so.
    if (entry.row !== row) return working(entry.row) ? undefined : due(entry);
    if (entry.asked) log(`session allows: ${id}: its new Claude session asks`);
    watched.delete(id);
  }

  return {
    /** A chat's row as the server lists it now. `first`: from a whole list, not a change. */
    observe(thread, { first = false } = {}) {
      if (thread.providerInstanceId !== BOTS_INSTANCE_ID) return;
      const ended = thread.latestRunCompletedAt ?? null;
      const another = !first && ended !== null && over.get(thread.id) !== ended;
      over.set(thread.id, ended);
      let entry = watched.get(thread.id);
      if (entry === undefined) {
        if (!another && !working(thread) && !(first && mayBeAlive(thread, now()))) return;
        watched.set(thread.id, (entry = { row: thread, asked: false, queued: false, later: null, waits: 0 }));
      }
      entry.row = thread;
      if (entry.asked ? thread.activeRunId : !working(thread)) due(entry);
    },
    forget(threadId) {
      watched.delete(threadId);
      over.delete(threadId);
    },
    stop() {
      stopped = true;
      watched.clear();
      over.clear();
    },
    /** The chats still watched. */
    watching: () => [...watched.keys()],
  };
}
