// An edit a person allows by hand, sent by the launcher in the folder's turn (folderTurns.mjs). An
// Allow sent straight to the server is written at once, whatever a command of the same Bot does to
// the path meanwhile. Here it is sent once no command may be running in the Bot's folder, and only
// while the file still goes where the card said (`place`: a link's real end, null when it reads as
// it is). Nothing else is ever sent instead: when it can't be, the card stays and the caller says why.
//
// `allow` answers with a state: "sent"; "waiting" (`command`: what is in the way), and the caller
// asks again for as long as the person is there; "changed" (`place`: where the file goes now); "gone"
// (no such open card); "direct" (not a Claude Bot's edit: the caller sends it as before);
// "unavailable" (no server just now); "failed" (the server refused it).
//
// "Allow edits this session" is Allow once for this card and a grant kept here, in memory: this
// chat, this Claude session, edits only, each file checked inside the Bot's folder in its turn
// (editGrant.mjs, and the adapter's editGrant.ts for the rest). It ends with the session, on a Stop,
// a change of model or provider, when it is taken back, when the browser or phone that gave it is
// signed out, and when the launcher ends. A group chat never has one.
import { importKit } from "../kit.mjs";
import { editGrantCheck, linkedPlace } from "./editGrant.mjs";
import { claimKey } from "./ruleClaims.mjs";

/** The chat's view may come a moment after its card: looked at again after these. */
const READ_AGAIN_MS = Object.freeze([0, 250, 750, 2_000]);
const NOT_YET = /not open|not linked|no live session|names no file/;
/** Cards sent from here that are remembered, so none is sent twice. */
const MAX_SENT = 2_000;

/** Why a grant given at `given` no longer holds, or null: what the adapter's `editGrantEnded` can't know. */
export function handGrantEnded(given, chat) {
  if (!given.alive()) return "who gave it is signed out";
  if (chat.model?.model !== given.model) return "the chat's model changed";
  if ((chat.runs ?? []).some((run) => run.status === "interrupted" && !given.stopped.includes(run.id))) return "the Bot was stopped";
  return null;
}

/**
 * `find(botId, threadId)`: `{ state }` or the chat's `{ folder, root, botFolders, seat, chat(),
 * card(chat, requestId), attended(chat, runId), respond(requestId) }` (rulesAnswerer.mjs).
 */
export function createHandAllows({ turns, claims, find, log = () => {}, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), kit = () => importKit("t3-adapter/editGrant") }) {
  const sent = new Set();
  /** The grants (the adapter's, keyed by chat), and per chat what else each was given under. */
  let grants = null;
  const given = new Map();
  /** Per card that waits under a grant: what is in the way. */
  const held = new Map();

  const end = (threadId) => {
    given.delete(threadId);
    return grants?.revoke(threadId) ?? false;
  };

  /** The chat's grant while it holds. */
  async function grantOf(threadId, chat) {
    const mine = given.get(threadId);
    if (mine === undefined) return null;
    const { editGrantEnded } = await kit();
    const grant = grants.get(threadId);
    const why = grant === null ? "it was taken back" : (editGrantEnded(grant, chat) ?? handGrantEnded(mine, chat));
    if (why === null) return grant;
    end(threadId);
    log(`rules: edits are no longer allowed for the session in ${threadId}: ${why}`);
    return null;
  }

  async function send(at, threadId, requestId) {
    const key = claimKey(threadId, requestId);
    sent.add(key);
    if (sent.size > MAX_SENT) sent.delete(sent.values().next().value);
    try {
      await at.respond(requestId);
    } catch (error) {
      sent.delete(key);
      throw error;
    }
  }

  async function allow(botId, threadId, requestId, { place = null, session = false, waitMs = 0, by = "computer", alive = () => true, left = () => false } = {}) {
    const key = claimKey(threadId, requestId);
    const at = find(botId, threadId);
    if (at.state !== undefined) return at;
    if (sent.has(key)) return { state: "sent", session: given.has(threadId) };
    let out = { state: "waiting", command: null };
    try {
      const seen = await at.chat();
      const card = await at.card(seen, requestId);
      if (card.direct) return { state: "direct" };
      if (!card.ok) return { state: "gone", reason: card.reason };
      // The person's own answer: no rule and no grant takes the card meanwhile.
      claims.claim(threadId, requestId, "user", { by });
      let start = "not asked for";
      let others = [];
      if (session && !at.seat) start = (await kit()).editGrantStart({ decision: "acceptForSession", requestId, chat: seen, attended: await at.attended(seen, card.approval.runId ?? null) });
      await turns.edit(
        { folder: at.folder, threadId, requestId, nativeId: card.approval.nativeId ?? null },
        async () => {
          // Read again in the turn: denied, answered or stopped while it waited, there is nothing to allow.
          const chat = await at.chat();
          const now = await at.card(chat, requestId);
          if (!now.ok) out = { state: "gone", reason: now.reason };
          else if (sent.has(key)) out = { state: "sent", session: false };
          // The page was closed, the Allow taken back, or who gave it signed out.
          else if (left() || !alive()) out = { state: "waiting", command: null };
          else {
            // A card that names no one file: nothing to compare, as nothing was said of it.
            const leads = now.file === undefined ? null : linkedPlace(now.file, at.root);
            if (leads !== place) out = { state: "changed", place: leads };
            else {
              const granted = typeof start !== "string" && editGrantCheck({ folder: at.folder, files: start.files }, { botFolders: at.botFolders }).allowed;
              await send(at, threadId, requestId);
              if (granted) {
                others = (chat.pending?.approvals ?? []).map((approval) => approval.requestId).filter((id) => id !== requestId);
                const { EditGrants } = await kit();
                grants ??= new EditGrants();
                grants.start(threadId, { ...start, requestId });
                given.set(threadId, { botId, model: chat.model?.model, alive, stopped: (chat.runs ?? []).filter((run) => run.status === "interrupted").map((run) => run.id) });
              }
              out = { state: "sent", session: granted };
              return true;
            }
          }
          return false;
        },
        { waitMs, left, onWait: (command) => (out = { state: "waiting", command }) },
      );
      // What Claude asked in the same go is open already, and no new card.
      for (const other of others) void consider(botId, threadId, other).catch((error) => log(`rules: ${botId}: ${other} left to the user (${error?.message ?? error})`));
      return out;
    } catch (error) {
      log(`rules: ${botId}: ${requestId} was not allowed (${error?.message ?? error})`);
      return find(botId, threadId).state === undefined ? { state: "failed", reason: String(error?.message ?? error) } : { state: "unavailable" };
    }
  }

  /** Answers a new card of a chat whose edits are allowed for the session. False: it isn't one of those. */
  async function consider(botId, threadId, requestId) {
    const mine = given.get(threadId);
    if (mine === undefined) return false;
    const { editGrantCandidate } = await kit();
    const holds = () => given.get(threadId) === mine;
    /** The card's files while the grant may answer it, or why not. */
    const files = async (at) => {
      const chat = await at.chat();
      const grant = await grantOf(threadId, chat);
      if (grant === null) return { reason: "the grant ended" };
      const approval = (chat.pending?.approvals ?? []).find((candidate) => candidate.requestId === requestId);
      if (approval === undefined) return { reason: "the card is not open" };
      const candidate = editGrantCandidate(grant, chat, approval, { attended: await at.attended(chat, approval.runId ?? null) });
      return typeof candidate === "string" ? { reason: candidate } : { files: candidate.files, approval };
    };
    let at = null;
    let read = { reason: "not read" };
    for (const waitMs of READ_AGAIN_MS) {
      if (waitMs > 0) await sleep(waitMs);
      at = find(botId, threadId);
      if (at.state !== undefined || !holds()) return false;
      read = await files(at);
      if (read.files !== undefined || !NOT_YET.test(read.reason)) break;
    }
    if (read.files === undefined) return false;
    const key = claimKey(threadId, requestId);
    try {
      return await turns.edit(
        { folder: at.folder, threadId, requestId, nativeId: read.approval.nativeId ?? null },
        async () => {
          const now = await files(at);
          if (now.files === undefined || sent.has(key)) return false;
          if (!editGrantCheck({ folder: at.folder, files: now.files }, { botFolders: at.botFolders }).allowed) return false;
          if (!claims.claim(threadId, requestId, "grant", { by: "launcher" })) return false;
          grants.answered(threadId, requestId, now.files);
          await send(at, threadId, requestId);
          return true;
        },
        // No limit of its own: a command ends within its own, and the card can be answered meanwhile.
        { waitMs: Infinity, left: () => !holds(), onWait: (command) => held.set(key, { requestId, threadId, command }) },
      );
    } finally {
      held.delete(key);
      claims.release(threadId, requestId, "grant", { by: "launcher" });
    }
  }

  return {
    allow,
    consider,
    /** `{ granted, allowed, waiting }`: whether the chat's edits are allowed for the session now, what that answered (card -> files), and what holds up those that wait. */
    async session(botId, threadId) {
      const mine = given.get(threadId);
      const at = find(botId, threadId);
      const grant = mine?.botId === botId && at.state === undefined ? await grantOf(threadId, await at.chat()) : null;
      return {
        granted: grant === null ? null : { at: grant.grantedAt },
        allowed: at.state === undefined ? (grants?.autoAllowed(threadId) ?? {}) : {},
        waiting: grant === null ? {} : Object.fromEntries([...held.values()].filter((card) => card.threadId === threadId).map((card) => [card.requestId, card.command])),
      };
    },
    /** Takes the chat's grant back: later edits ask again, one that waits included. */
    revoke: (botId, threadId) => given.get(threadId)?.botId === botId && end(threadId),
  };
}
