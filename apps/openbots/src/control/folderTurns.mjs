// One at a time in a Bot's folder: an edit the launcher allows by itself, and a command. Claude Code's
// edit tools write outside the sandbox and follow links, so an edit is only as good as the check of
// its path, and a command still running in the same folder (another chat of the Bot, a helper) can put
// a link in that path after the check. So no edit is allowed while a command may be running there, the
// path is checked again once none is, and no command is allowed until that edit has been written.
// Commands the person allows by hand are seen in the chats, a moment after they start.
// An edit the person allows by hand takes its turn too when the launcher sends it (handAllows.mjs).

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

const cardsOf = (chat) => new Set((chat?.pending?.approvals ?? []).map((approval) => approval.nativeId).filter((id) => typeof id === "string"));
/** The commands of a chat that are not over, but for those whose card still waits in it: they have not started. */
const commandsIn = (chat) => {
  const waiting = cardsOf(chat);
  return (chat?.items ?? []).filter((item) => item.kind === "command" && !OVER.has(item.status) && !waiting.has(item.nativeId));
};

/** Whether a chat has a command that started and is not over. */
export const chatRunsCommand = (chat) => commandsIn(chat).length > 0;

/** Whether an item is the edit `nativeId`, over. */
const editOver = (item, nativeId) => item.nativeId === nativeId && item.kind === "file_change" && OVER.has(item.status);

/**
 * `threadsIn(folder)`: the folder's chats as the shell lists them, or null while it isn't known;
 * `readChat(threadId)`: one chat's view; `readItem(threadId, itemId)`: one item of it, or null.
 * Everything unknown counts as a command running.
 */
export function createFolderTurns({ threadsIn, readChat, readItem = async () => null, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.()), now = Date.now, stopped = () => false }) {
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

  /** Something may be running, and it isn't known what. */
  const UNKNOWN = Object.freeze({ command: null, threadId: null });

  /**
   * What may be running in the folder by its chats: null, or `{ command, threadId }`, the command and
   * the chat to stop for it to end (nulls when that isn't known). A helper's chat is looked at
   * as well: one still at work counts as background work of the chat that started it, and would hold
   * its own edit up for as long as it works; a subagent's has no run of its own, and is known only
   * from the chat that started it, which also shows its cards.
   */
  async function runningIn(folder) {
    const threads = threadsIn(folder);
    if (threads === null) return UNKNOWN;
    const listed = new Set(threads.map((thread) => thread.id));
    /** Each chat to look at, and the one that started it. */
    const chats = new Map();
    for (const thread of threads) {
      const helpers = (thread.backgroundHelpers ?? []).filter((id) => listed.has(id));
      if ((thread.backgroundTasks ?? 0) > helpers.length) return { command: null, threadId: thread.id };
      for (const id of helpers) chats.set(id, thread.id);
      if (typeof thread.activeRunId === "string" && thread.activeRunId !== "" && !chats.has(thread.id)) chats.set(thread.id, null);
    }
    try {
      for (const [id, parent] of chats) {
        const chat = await readChat(id);
        for (const item of chat?.items ?? []) {
          if (item.kind === "subagent" && !OVER.has(item.status) && typeof item.childThreadId === "string" && !chats.has(item.childThreadId)) chats.set(item.childThreadId, id);
        }
        const commands = commandsIn(chat);
        if (commands.length === 0) continue;
        if (parent === null) return { command: commands[0].command ?? null, threadId: id };
        // Read after the helper's chat: a card that still waits now had not been answered then.
        const waiting = cardsOf(await readChat(parent));
        const started = commands.find((item) => !waiting.has(item.nativeId));
        if (started === undefined) continue;
        let first = parent;
        while (typeof chats.get(first) === "string") first = chats.get(first);
        return { command: started.command ?? null, threadId: first };
      }
    } catch {
      return UNKNOWN;
    }
    return null;
  }

  /**
   * Takes the folder's turn for the edit `id` (null), or says what may be running there. Reading
   * the chats takes a while. A command allowed before it may be let go during it (its chat was read
   * a moment too early to show it), and one may be allowed meanwhile: the first is looked at before,
   * the second in the very step that takes the turn, with no `await` between them.
   */
  async function claimEdit(folder, id) {
    if (commands.has(folder)) return UNKNOWN;
    const before = allowed.get(folder) ?? 0;
    const running = await runningIn(folder);
    if (running !== null) return running;
    if (commands.has(folder) || (allowed.get(folder) ?? 0) !== before) return UNKNOWN;
    add(edits, folder, id);
    return null;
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
      if ((await claimEdit(folder, id)) !== null) return null;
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
     * false: it didn't). Resolves to whether it answered. `left()`: nobody waits for it any more;
     * `onWait(running)`: what holds it up, at each look. `itemId`: the edit's item in the chat, when
     * known: whether it is written is asked of that item, and of the whole chat when there is none.
     */
    async edit({ folder, threadId, requestId, nativeId, itemId = null }, allow, { waitMs = EDIT_WAIT_MS, left = () => false, onWait = () => {} } = {}) {
      const from = now();
      // Each its own: a card asked for twice is held until both let it go.
      const id = Symbol(requestId);
      for (;;) {
        const running = await claimEdit(folder, id);
        if (running === null) break;
        onWait(running);
        if (stopped() || left() || now() - from >= waitMs) return false;
        await sleep(LOOK_MS);
      }
      let answered = false;
      try {
        answered = (await allow()) !== false;
        return answered;
      } finally {
        if (answered)
          release(edits, folder, id, async () => {
            const item = itemId === null ? null : await readItem(threadId, itemId);
            return item === null ? ((await readChat(threadId)).items ?? []).some((each) => editOver(each, nativeId)) : editOver(item, nativeId);
          });
        else drop(edits, folder, id);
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
