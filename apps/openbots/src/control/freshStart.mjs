// Start fresh (research 25 §6.2, the arena's 2-fresh-start verdict): a Bot's new, empty home chat.
// A session restart doesn't clear a chat's context (T3 resumes its conversation), so only a new chat
// is clean. One launcher route is the only write path, because a phone may not change
// `homeThreadId` or `previousThreadIds` through PUT …/state (stateScope.mjs).
//
//   POST /v1/bots/:bot/fresh-start   { expectHome, newThreadId }   (optional If-Match: the state's revision)
//     `expectHome`: the home chat the owner saw; `newThreadId`: the new chat's id, which the caller
//     picks, so the same request again is the same result (idempotent). The launcher, with its own
//     T3 session:
//       1. plans it (bot-kit bots/freshStart.ts `planFreshStart`) over the stored state;
//       2. checks the home chat is this Bot's (its project, in the Bot folder) and quiet (no run,
//          no card waiting), and that the new chat, when it exists already (a retry), is this Bot's;
//       3. makes the new chat (empty: no message, no title generation, the Bot's model, Supervised),
//          pins it and turns its auto-settle off;
//       4. writes the state over the revision it read (412 when it changed meanwhile);
//       5. moves every home-bound routine to the new chat (a paused one stays paused), then unpins
//          the old chat and renames it "Before 21 Oct". The persona, memory, routines, apps and
//          grants stay; nothing is deleted.
//     The order is crash-safe: until the state is written the old chat stays home (bot-kit
//     `homeThreadOf` prefers the stored home over any pinned chat); after it, a retry of the same
//     request does only what is left (step 5).
//     → { homeThreadId, previousThreadId, earlierTitle, routinesMoved, revision, alreadyDone }
//
// 400: bad ids; 404: no stored state; 409: the home changed meanwhile, the chat is busy, a chat
// that isn't this Bot's; 412: the state changed between the read and the write (or If-Match is
// stale); 503: the launcher isn't connected to the server, or the server didn't do a step.
import * as Bots from "./bots.mjs";
import { GuardError } from "./fsguard.mjs";
import { importKit } from "../kit.mjs";
import { readClock } from "../limits/clock.mjs";
import { canonicalPath } from "../paths.mjs";

const SAFE_ID = /^[A-Za-z0-9:_.%-]{1,1024}$/;

/** Its scope (control/scopes.mjs): `state`, so a phone can start fresh too (it changes no grant, rule or push). */
export const FRESH_START_ROUTE_SCOPES = Object.freeze({
  "POST /v1/bots/:bot/fresh-start": "state",
});

/**
 * QA only (a dev launcher with OPEN_BOTS_DEV_FAKE_COMPACT=1, fresh-start-e2e): bot-web offers Tidy
 * up on the fake agent too, so a browser check can press it and see `/compact` go out. T3 can't
 * compact on an ACP-registry agent (adapter providers.ts `supportsCompact`), so that turn fails in
 * the server; only the send is under test. Empty in prod.
 */
export function devCompactInstances({ dev, env = process.env } = {}) {
  return dev === true && env.OPEN_BOTS_DEV_FAKE_COMPACT === "1" ? ["fake"] : [];
}

let kit = null;
const loadKit = () => (kit ??= importKit("bot-kit/bots/freshStart"));

const unquote = (value) => (typeof value === "string" ? value.trim().replace(/^W\//, "").replace(/^"(.*)"$/, "$1") : value);

/** A call on the launcher's T3 session; a failure on the way is a 503 that says which step. */
async function onServer(connect, run, what) {
  try {
    return await connect(run);
  } catch (error) {
    if (error instanceof GuardError) throw error;
    const reason = String(error?.message ?? error).replace(/\s+/g, " ").slice(0, 200);
    throw new GuardError(503, `the server didn't ${what}: ${reason}`);
  }
}

const PLAN_STATUS = { "home-changed": 409, "same-chat": 400, "earlier-chat": 409, "no-home": 409, "too-many": 409 };

/**
 * Start fresh for Bot `botId` (the route's handler, injectable for tests). `connect(body)`: the
 * launcher's T3 session (limits/t3.mjs t3Connector); `timeZone`: the owner's zone for the old
 * chat's name (the routine clock's, else the server's).
 */
export async function startFresh({ paths, connect, botId, body, ifMatch, now = () => new Date().toISOString(), timeZone = null, log = () => {} }) {
  Bots.assertBotId(botId);
  const expectHome = body?.expectHome;
  const newThreadId = body?.newThreadId;
  if (typeof expectHome !== "string" || !SAFE_ID.test(expectHome)) throw new GuardError(400, "expectHome: not a chat id");
  if (typeof newThreadId !== "string" || !SAFE_ID.test(newThreadId)) throw new GuardError(400, "newThreadId: not a chat id");
  const read = Bots.getBotState(paths, botId);
  const state = read.body;
  const revision = unquote(read.headers.etag);
  if (ifMatch !== undefined && unquote(ifMatch) !== revision) throw new GuardError(412, "the Bot's state changed since it was read; reload and try again");
  if (typeof state.projectId !== "string") throw new GuardError(409, "the Bot's stored state names no project");
  if (connect === null) throw new GuardError(503, "the launcher isn't connected to the server");
  const { folder } = Bots.botFolder(paths, botId);
  const { planFreshStart, isEarlierHomeTitle } = await loadKit();
  const routines = await onServer(connect, (session) => session.listRoutines(), "list the routines");
  const at = now();
  const plan = planFreshStart({ state, expectHome, newThreadId, routines, now: at, ...(timeZone ? { timeZone } : {}) });
  if (!plan.ok) throw new GuardError(PLAN_STATUS[plan.code] ?? 409, plan.reason);

  /** A chat of this Bot: its project, in the Bot folder (a folder alone could be another project's). */
  const ownChat = (record) => record !== null && record.deletedAt === null && record.projectId === state.projectId && record.workspaceRoot !== null && canonicalPath(record.workspaceRoot) === canonicalPath(folder);

  let written = revision;
  if (!plan.alreadyDone) {
    const old = await onServer(connect, (session) => session.chatRecord(expectHome), "read the home chat");
    if (!ownChat(old)) throw new GuardError(409, "not a chat of this Bot");
    const home = await onServer(connect, (session) => session.threadChat(expectHome), "read the home chat");
    if (home.activity?.working === true || (home.pending?.approvals?.length ?? 0) + (home.pending?.questions?.length ?? 0) > 0) {
      throw new GuardError(409, "the chat is busy; try again once it's quiet");
    }
    const existing = await onServer(connect, (session) => session.chatRecord(newThreadId), "read the new chat");
    if (existing !== null && !ownChat(existing)) throw new GuardError(409, "not a chat of this Bot");
    const model = typeof state.providerInstanceId === "string" && typeof state.model === "string" ? { instanceId: state.providerInstanceId, model: state.model } : home.model;
    await onServer(
      connect,
      async (session) => {
        if (existing === null) await session.createThread({ threadId: newThreadId, projectId: state.projectId, title: home.title || state.slug, model });
        // The home chat stays at the top and never settles away on its own (t3.bots.createWorkspace).
        await session.pinThread(newThreadId);
        await session.setAutoSettle(newThreadId, false);
      },
      "make the new chat",
    );
    // Over the revision read above: a write in between (another tab, a phone) is a 412, nothing moved.
    const reply = Bots.putBotState(paths, botId, plan.nextState, { ifMatch: `"${revision}"` });
    written = unquote(reply.headers.etag);
  }
  // What's left, every time (a retry finishes it): the routines, then the old chat out of the way.
  const routinesMoved = [];
  for (const id of plan.routinesToMove) {
    await onServer(connect, (session) => session.setRoutineThread(id, newThreadId), "move a routine");
    routinesMoved.push(id);
  }
  await onServer(
    connect,
    async (session) => {
      const old = await session.threadChat(expectHome);
      await session.unpinThread(expectHome);
      if (!isEarlierHomeTitle(old.title)) await session.renameThread(expectHome, plan.earlierTitle);
    },
    "put the earlier chat away",
  );
  log(`fresh start: ${botId} ${expectHome} -> ${newThreadId} (${routinesMoved.length} routines moved)${plan.alreadyDone ? " (retry)" : ""}`);
  return { homeThreadId: newThreadId, previousThreadId: expectHome, earlierTitle: plan.earlierTitle, routinesMoved, revision: written, alreadyDone: plan.alreadyDone };
}

/** The route: `connect` as for chatsApi.mjs; `serverZone` when the owner's isn't recorded. */
export function freshStartRoutes({ paths, connect = null, readJson, serverZone = null, log = () => {} }) {
  return [
    [
      "POST",
      ["v1", "bots", ":bot", "fresh-start"],
      async (request, params) => {
        Bots.assertBotId(params.bot);
        const body = await readJson(request);
        const clock = await readClock(paths).catch(() => null);
        const ifMatch = request.headers["if-match"] === undefined ? undefined : String(request.headers["if-match"]);
        return startFresh({ paths, connect, botId: params.bot, body, ifMatch, timeZone: clock?.timeZone ?? serverZone, log });
      },
    ],
  ];
}
