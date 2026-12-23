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
/** An edit somebody else allows that no chat shows: how long commands wait for it all the same. */
export const UNSEEN_EDIT_MS = 3_000;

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

  /** How many commands were allowed per folder: one allowed and let go during a look is known by it. */
  const allowed = new Map();

  /** Whether some chat of the folder shows a command that may be running. */
  async function chatsRunCommand(folder) {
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
    return false;
  }

  /**
   * Takes the folder's turn for the edit `id`, or not: false while a command may be running. Reading
   * the chats takes a while. A command allowed before it may be let go during it (its chat was read
   * a moment too early to show it), and one may be allowed meanwhile: the first is looked at before,
   * the second in the very step that takes the turn, with no `await` between them.
   */
  async function claimEdit(folder, id) {
    if (commands.has(folder)) return false;
    const before = allowed.get(folder) ?? 0;
    if (await chatsRunCommand(folder)) return false;
    if (commands.has(folder) || (allowed.get(folder) ?? 0) !== before) return false;
    add(edits, folder, id);
    return true;
  }

  /** Whether a chat of the folder shows an edit of one of `files` that is not over (its card may still wait for the answer). */
  async function chatsEdit(folder, files) {
    const threads = threadsIn(folder);
    if (threads === null) return true;
    for (const thread of threads) {
      if (typeof thread.activeRunId !== "string" || thread.activeRunId === "") continue;
      const chat = await readChat(thread.id);
      if ((chat.items ?? []).some((item) => item.kind === "file_change" && !OVER.has(item.status) && (item.paths ?? []).some((file) => files.includes(file)))) return true;
    }
    return false;
  }

  /** Lets `id` go once `done()` says so, or after SETTLE_MS. */
  function release(map, folder, id, done) {
    const from = now();
    void (async () => {
      while (now() - from < SETTLE_MS && !stopped()) {
        try {
          if (await done()) break;
        } catch {
          // not connected for a moment: looked at again
        }
        await sleep(LOOK_MS);
      }
      drop(map, folder, id);
    })();
  }

  return {
    /**
     * An edit of `files` somebody else allows (a chat's session grant): takes the folder's turn for it,
     * held until no chat shows it waiting or running, or until `drop()`. Null while a command may be
     * running: it isn't allowed then.
     */
    async noteEdit(folder, files) {
      const id = Symbol("edit");
      if (!(await claimEdit(folder, id))) return null;
      const from = now();
      let shown = false;
      release(edits, folder, id, async () => {
        const editing = await chatsEdit(folder, files);
        shown ||= editing;
        return !editing && (shown || now() - from >= UNSEEN_EDIT_MS);
      });
      return { drop: () => drop(edits, folder, id) };
    },
    /**
     * `allow()` once no command may be running in the folder (it checks the path again and answers;
     * false: it didn't). Resolves to whether it answered.
     */
    async edit({ folder, threadId, requestId, nativeId }, allow, { waitMs = EDIT_WAIT_MS } = {}) {
      const from = now();
      while (!(await claimEdit(folder, requestId))) {
        if (stopped() || now() - from >= waitMs) return false;
        await sleep(LOOK_MS);
      }
      let answered = false;
      try {
        answered = (await allow()) !== false;
        return answered;
      } finally {
        if (answered) release(edits, folder, requestId, async () => ((await readChat(threadId)).items ?? []).some((item) => item.nativeId === nativeId && item.kind === "file_change" && OVER.has(item.status)));
        else drop(edits, folder, requestId);
      }
    },
    /** `allow()` once every edit allowed in the folder has been written. */
    async command({ folder, threadId, requestId }, allow) {
      while (edits.has(folder)) {
        if (stopped()) return false;
        await sleep(LOOK_MS);
      }
      // The same step as the look above: nothing is awaited between them.
      add(commands, folder, requestId);
      allowed.set(folder, (allowed.get(folder) ?? 0) + 1);
      let answered = false;
      try {
        answered = (await allow()) !== false;
        return answered;
      } finally {
        // Until the chat no longer lists its card: from then on a look at the chats sees it there.
        if (answered) release(commands, folder, requestId, async () => !((await readChat(threadId)).pending?.approvals ?? []).some((approval) => approval.requestId === requestId));
        else drop(commands, folder, requestId);
      }
    },
  };
}
