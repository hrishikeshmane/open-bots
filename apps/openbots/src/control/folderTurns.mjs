// One at a time in a Bot's folder: an edit the launcher allows by itself, and a command. Claude Code's
// edit tools write outside the sandbox and follow links, so an edit is only as good as the check of
// its path, and a command still running in the same folder (another chat of the Bot, a helper) can put
// a link in that path after the check. So no edit is allowed while a command may be running there, the
// path is checked again once none is, and no command is allowed until that edit has been written.
// Commands the person allows by hand are seen in the chats, a moment after they start.

/** How often the chats are looked at while something is waited for. */
const LOOK_MS = 250;
/** How long an edit waits for the folder's commands to end; then its card is the person's. */
export const EDIT_WAIT_MS = 5 * 60_000;
/** How long an allowed call may take to show as over (an edit) or as started (a command) before it is let go. */
const SETTLE_MS = 30_000;
/** An edit another part allows (a chat's session grant): how long commands wait for it. */
export const NOTED_EDIT_MS = 3_000;

/** "unreported": its run ended with no word of how it did (t3-adapter UNREPORTED_STATUS). */
const OVER = new Set(["completed", "failed", "cancelled", "interrupted", "unreported"]);

/** Whether a chat has a command that started and is not over: one whose card still waits has not started. */
export function chatRunsCommand(chat) {
  const waiting = new Set((chat?.pending?.approvals ?? []).map((approval) => approval.nativeId).filter((id) => typeof id === "string"));
  return (chat?.items ?? []).some((item) => item.kind === "command" && !OVER.has(item.status) && !waiting.has(item.nativeId));
}

/**
 * `threadsIn(folder)`: the folder's chats as the shell lists them, or null while it isn't known;
 * `readChat(threadId)`: one chat's view. Everything unknown counts as a command running.
 */
export function createFolderTurns({ threadsIn, readChat, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.()), now = Date.now, stopped = () => false }) {
  const edits = new Map();
  const commands = new Map();
  const add = (map, folder, id) => map.set(folder, new Set([...(map.get(folder) ?? []), id]));
  const drop = (map, folder, id) => {
    const left = map.get(folder);
    left?.delete(id);
    if (left?.size === 0) map.delete(folder);
  };

  /** Whether a command may be running in the folder now. */
  async function commandMayRun(folder) {
    const threads = threadsIn(folder);
    if (threads === null) return true;
    for (const thread of threads) {
      if ((thread.backgroundTasks ?? 0) > 0) return true;
      if (typeof thread.activeRunId !== "string" || thread.activeRunId === "") continue;
      try {
        if (chatRunsCommand(await readChat(thread.id))) return true;
      } catch {
        return true;
      }
    }
    // Last: one allowed while the chats were read is known here before any of them shows it.
    return commands.has(folder);
  }

  /** Lets `id` go once `done(chat)` says so, or after SETTLE_MS. */
  function release(map, folder, id, threadId, done) {
    const from = now();
    void (async () => {
      while (now() - from < SETTLE_MS && !stopped()) {
        try {
          if (done(await readChat(threadId))) break;
        } catch {
          // not connected for a moment: looked at again
        }
        await sleep(LOOK_MS);
      }
      drop(map, folder, id);
    })();
  }

  return {
    commandMayRun,
    /** An edit somebody else allows now: commands wait for it. */
    noteEdit(folder) {
      const id = Symbol("edit");
      add(edits, folder, id);
      void sleep(NOTED_EDIT_MS).then(() => drop(edits, folder, id));
    },
    /**
     * `allow()` once no command may be running in the folder (it checks the path again and answers;
     * false: it didn't). Resolves to whether it answered.
     */
    async edit({ folder, threadId, requestId, nativeId }, allow, { waitMs = EDIT_WAIT_MS } = {}) {
      const from = now();
      while (await commandMayRun(folder)) {
        if (stopped() || now() - from >= waitMs) return false;
        await sleep(LOOK_MS);
      }
      // No step between the look above and this line: a command allowed meanwhile would be in `commands`.
      add(edits, folder, requestId);
      let answered = false;
      try {
        answered = (await allow()) !== false;
        return answered;
      } finally {
        if (answered) release(edits, folder, requestId, threadId, (chat) => (chat.items ?? []).some((item) => item.nativeId === nativeId && item.kind === "file_change" && OVER.has(item.status)));
        else drop(edits, folder, requestId);
      }
    },
    /** `allow()` once every edit allowed in the folder has been written. */
    async command({ folder, threadId, requestId }, allow) {
      while (edits.has(folder)) {
        if (stopped()) return false;
        await sleep(LOOK_MS);
      }
      add(commands, folder, requestId);
      let answered = false;
      try {
        answered = (await allow()) !== false;
        return answered;
      } finally {
        // Until the chat no longer lists its card: from then on `commandMayRun` sees it there.
        if (answered) release(commands, folder, requestId, threadId, (chat) => !(chat.pending?.approvals ?? []).some((approval) => approval.requestId === requestId));
        else drop(commands, folder, requestId);
      }
    },
  };
}
