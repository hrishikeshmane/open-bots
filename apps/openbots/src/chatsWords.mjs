// What the command line says about the copy of the chats' database (chatsCopy.mjs), and how long a
// start waits while that database is copied or changed.
import { ChatsRefusal, beforeStart, movement, roomFor, setAside, startRefusal, untoldRestores } from "./chatsCopy.mjs";
import { settleCopy } from "./chatsSettle.mjs";
import { controlPaths } from "./control/config.mjs";
import { roomWords } from "./diskSpace.mjs";
import { readInstall } from "./install.mjs";
import { homeShort } from "./paths.mjs";
import { t3Version } from "./runtime.mjs";

export const timeWords = (iso) => new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

const several = (count, one, many = `${one}s`) => (count > 0 ? [`${count} ${count === 1 ? one : many}`] : []);
const list = (parts) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);
/** Its size in place; and for a room short of what is needed, how much more. */
const roomRow = (layout, { needed, free, unsure }) => `${unsure ? "may need" : "needs"} ${roomWords(needed)} free on the disk holding ${homeShort(layout.root)}, and ${roomWords(free)} is: free up ${roomWords(needed - free + 1024 * 1024)} more`;

/** The version that ran before `version`, or null. */
function versionBefore(layout, version) {
  const record = readInstall(layout);
  return [record?.version, record?.previous].find((each) => typeof each === "string" && each !== version) ?? null;
}

/** The refusals of a start (chatsCopy.mjs startRefusal), each with a way on that works. `version`: the OpenBots that was to start. */
export const refusalWords = (layout, version) => ({
  cannotRead: ({ file, problem }) => {
    const before = versionBefore(layout, version);
    return `OpenBots ${version} can't read your chats' database ${homeShort(file)} (${problem}), and might change it, so it wasn't started${before === null ? "" : `. \`openbots update ${before}\` goes back to the version before`}`;
  },
  cannotOpen: ({ changedBy }) => `your chats were changed by a newer OpenBots, and ${version} can't open them. ${changedBy === null ? "`openbots update` installs the newest one" : `\`openbots update ${changedBy}\` starts that one again`}`,
  noRoom: (room) => {
    const before = versionBefore(layout, version);
    return `OpenBots ${version} changes your chats' database and ${roomRow(layout, room)}${before === null ? "" : `, or go back to the version before with \`openbots update ${before}\``}`;
  },
});

/** Too little room for the copy, and nothing would need it. */
export const skippedCopyWords = (layout, room) => `not copying your chats first: that ${roomRow(layout, room)} for a copy. The version before this one opens them without it`;

export const stepWords = (what) => (what === "copying" ? "this version changes your chats' database: copying it first, so you can go back" : "putting your chats back as they were before the newer version");

/** Everything a restore closed, as the person reads it once. */
export function restoredWords(restored) {
  const { settled } = restored;
  const closed = [
    ...several(settled.messages, "unfinished message"),
    ...several(settled.questions, "open question or approval", "open questions or approvals"),
    ...several(settled.handoffs, "handoff"),
    ...several(settled.channels, "Slack or Telegram message"),
    ...several(settled.rooms, "group chat"),
  ];
  return [
    `your chats are back as they were on ${timeWords(restored.copyAt)}. Messages, routines and sign-ins since then are not in them`,
    ...(closed.length > 0 ? [`so that nothing happens twice, OpenBots stopped ${list(closed)}: ask again for what you still need`] : []),
    ...(settled.routines.length > 0 ? [`paused, because ${settled.routines.length === 1 ? "it" : "they"} changed since or can't be checked: ${list(settled.routines)}. Turn ${settled.routines.length === 1 ? "it" : "them"} on again in Routines`] : []),
    ...(settled.allSignIns ? ["every browser and phone is signed out, because the newer chats couldn't be read: `openbots pair` signs one in"] : []),
  ];
}

/** The newer chats a restore set aside, each with its size: OpenBots never deletes them. */
export const setAsideWords = (layout) => setAside(layout).map(({ dir, bytes, at }) => `the newer chats from before you went back${typeof at === "string" ? ` on ${timeWords(at)}` : ""} are kept in ${homeShort(dir)} (${roomWords(bytes)}). OpenBots never deletes them; delete that folder when you don't need it`);

/** Why this OpenBots can't start on the chats as they are (a ChatsRefusal), or null. */
export const chatsRefusal = (cli) => startRefusal(cli.layout, t3Version(), { words: refusalWords(cli.layout, cli.version) });

/** The same for a command that only tells (`status`, `setup --check`), which writes nothing: `{ refusal, note }`, each null or said. */
export function chatsReport(layout, { server = t3Version(), version }) {
  const words = refusalWords(layout, version);
  const refusal = startRefusal(layout, server, { words, report: true });
  const room = refusal === null ? roomFor(layout, server, { report: true }) : null;
  return { refusal, note: room?.unsure ? words.noRoom(room) : null };
}

/** Before the server starts (chatsCopy.mjs beforeStart), said to the person; ends the command when it must not start. */
export async function prepareChats(cli, server) {
  let done;
  try {
    done = await beforeStart(cli.layout, server, {
      words: refusalWords(cli.layout, cli.version),
      settle: (files) => settleCopy(controlPaths(cli.layout), files),
      say: (what) => cli.say(stepWords(what)),
    });
  } catch (error) {
    if (error instanceof ChatsRefusal) return cli.die(error.message, error.word);
    const full = error?.code === "ENOSPC" || error?.code === "EDQUOT";
    return cli.die(`your chats' database couldn't be prepared for this version (${error?.message ?? error}), so nothing was started`, full ? "DISK_FULL" : "SERVER_UNHEALTHY");
  }
  if (done.skippedCopy !== null) cli.say(skippedCopyWords(cli.layout, done.skippedCopy));
}

/** Says once what a restore closed and lost, whichever start did it. */
export function tellRestored(cli) {
  if (!cli.hushed) for (const restored of untoldRestores(cli.layout)) for (const line of restoredWords(restored)) cli.say(line);
}

/** While the database is copied or changed: the longest a wait goes on with nothing moving. */
export const STALL_MS = 10 * 60_000;

/**
 * How long a wait for a start goes on: `timeoutMs`, and while the database is copied or the server
 * says it is changing it, until nothing moved for STALL_MS (then `timeoutMs` more, to come up).
 * `state()`: `{ answer, pid, restarts }` (what the starting server answers, the supervisor, how often its server exited).
 * A server that exits, or another supervisor, ends the longer wait. `() => Promise<boolean>`: go on?
 */
export function startWait({ layout, timeoutMs, state, now = Date.now, moves = movement, stallMs = STALL_MS }) {
  let deadline = now() + timeoutMs;
  let mark = null;
  let files = null;
  let long = false;
  let ended = false;
  let first = null;
  return async () => {
    const { answer, pid, restarts } = await state();
    first ??= pid;
    if (!ended && (restarts > 0 || (pid !== null && pid !== first))) {
      ended = true;
      if (long) deadline = now() + timeoutMs;
    }
    const seen = moves(layout);
    // One long step can keep the server from answering: its files still move.
    const moved = files !== null && seen.mark !== files;
    files = seen.mark;
    const migration = answer?.status === "starting" ? (answer.migration ?? null) : null;
    if (!ended && (seen.busy || migration !== null || (long && moved))) {
      const next = `${files} ${migration?.current ?? ""}`;
      if (next !== mark) deadline = Math.max(deadline, now() + stallMs);
      mark = next;
      long = true;
    } else if (long && !ended && answer !== null) {
      deadline = now() + timeoutMs;
      long = false;
    }
    return now() < deadline;
  };
}
