// Rooms phase 1: the room host (docs/hld/handoffs-rooms.md "Rooms phase 1 (v0.5)", R4-R11). It runs in
// the launcher with the launcher's own T3 session (the handoff worker's: limits/t3.mjs) and keeps
// working with every tab closed. It is the ONLY writer of every room's files (roomStore.mjs) and the
// only consumer of room seats' threads (R5a: the handoff worker never touches them).
//
//   post     an owner message: bot-kit rooms `roomWakes` (mentions, `@everyone`, a Reply's Bot), then
//            the RoomRouter (`onOwnerMessage`);
//   wake     the router's running turn: checks first (isolation, notes, persona copy, model, the
//            target's cap on automatic work for a handoff turn), then the room envelope delivered
//            as T3's fresh-context send (freshDelivery.mjs, the handoff worker's too), so every
//            wake starts in a fresh session;
//   track    the seat's run: its final reply (and its tokens, from T3's record of the run, for the
//            budget) back into the router (`onTurnFinished`); a timeout interrupts it;
//   stop     Stop room: paused first, then the running turn's delivery withdrawn or its run
//            interrupted (`run.interrupt{holdQueue}`), and every seat's other run too;
//   outside  a message in a seat's chat the host didn't deliver (T3's own UI): logged, never routed,
//            and its run counts as the Bot's automatic work (unattributed: R5a).
// Budget fails closed (Fable rooms r1 change 3): tokens accumulate in state.json from finished turns;
// a turn whose tokens can't be read counts at the estimate; a room whose files don't read pauses.
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { importKit } from "../kit.mjs";
import { loadScriptClient } from "../limits/kit.mjs";
import { modelBlocked, modelChoiceOf } from "../limits/models.mjs";
import { removeBotShellEnv } from "./botFolderSettings.mjs";
import { settingsSettled } from "./botsSettings.mjs";
import { readBotsModels, seatsNotIsolated } from "./botsSettingsState.mjs";
import { BOTS_INSTANCE_ID, CODEX_BOTS_INSTANCE_ID, FAKE_INSTANCE_ID } from "./botState.mjs";
import { deliverFresh, recoverFresh } from "./freshDelivery.mjs";
import { markChanged } from "./changed.mjs";
import { GuardError } from "./fsguard.mjs";
import { readHandoffSettings } from "./handoffs.mjs";
import { handoffBots } from "./handoffBots.mjs";
import { appendRoomLog, installId, listRoomSlugs, loadRoomKit, newRoomMessageId, readRoom, readRoomLog, removeRoomFiles, searchRoomLogs, writeRoomSpec, writeRoomState } from "./roomStore.mjs";
import { MAX_ROOM_BOTS, MAX_ROOMS, MAX_SEAT_NOTES_BYTES, readSeatNotes, removeRoomDir, removeSeatFolder, roomDirs, roomSeatFolders, seatFolder, seatLinks, seatNotesSize, seatOf, seatShellName, seatSourceDigest, strangersIn, writeSeatFolder } from "./roomSeats.mjs";
import { folderSpellings, removeBotTranscripts } from "./transcripts.mjs";
import { isUnauthorized, watchFailureMatters } from "../serverGuard.mjs";

export const ROOM_TICK_MS = 2_000;
/** How long a finished turn's tokens are looked for in T3's record before the estimate counts (R9). */
export const USAGE_WAIT_MS = 10_000;
/** At most this many seat-project chats are read for outside messages a tick (the rest wait for the next). */
const MAX_OUTSIDE_READS = 6;
/** When a deleted room's seats are swept again (late transcript writes: the Bot delete's resweep). */
export const SEAT_RESWEEP_MS = [10_000, 60_000];
const FINAL = new Set(["completed", "failed", "cancelled", "interrupted", "rolled_back"]);
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const nowIso = (ms) => new Date(ms).toISOString();

let roomsKit = null;
const loadRoomsKit = () => (roomsKit ??= importKit("bot-kit/rooms"));
let deliveryKit = null;
const loadDeliveryKit = () => (deliveryKit ??= importKit("t3-adapter/delivery"));
let handoffsKit = null;
const loadHandoffsKit = () => (handoffsKit ??= importKit("bot-kit/handoffs"));

const conflict = (message) => new GuardError(409, message);
const notFound = () => new GuardError(404, "no such room");

/**
 * A room slug from its name: kebab-case ASCII, else "room"; `taken` and the words a route owns
 * (`reserved`: bot-kit rooms `isReservedSegment`, so a room named "New" is `new-2`, never the New
 * group chat page) avoided with -2, -3, …
 */
export function roomSlugOf(name, taken, reserved) {
  if (typeof reserved !== "function") throw new TypeError("roomSlugOf: reserved is bot-kit's isReservedSegment");
  const base =
    String(name)
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/g, "") || "room";
  const used = new Set(taken);
  if (!used.has(base) && !reserved(base) && SLUG.test(base)) return base;
  for (let n = 2; n < 100; n += 1) if (!used.has(`${base}-${n}`) && !reserved(`${base}-${n}`)) return `${base}-${n}`;
  throw conflict("Too many group chats with that name.");
}

/**
 * The host. `connect(body)`: a T3 session for one-off commands (limits/t3.mjs t3Connector: seat
 * projects and threads, deletes, a run's tokens). `ensure()`: rewrites the bots settings (a seat's
 * folder must have its denies before its first session). `limits.botStatus`: a Bot's cap on
 * automatic work. `timeZone`: the owner's zone (a string or `async () => zone`).
 */
export function createRoomHost({
  paths,
  t3Url,
  session,
  connect,
  ensure = async () => {},
  log = () => {},
  watch = null,
  now = () => Date.now(),
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  limits = null,
  tickMs = ROOM_TICK_MS,
  usageWaitMs = USAGE_WAIT_MS,
  maxEstimatedInRow = null,
  /** A dev launcher's QA: Bots on the fake agent may join (it is ACP; see joinable). */
  fakeAgentAllowed = false,
  reservationTimeoutMs = null,
  resweepMs = SEAT_RESWEEP_MS,
  schedule = (run, ms) => void setTimeout(run, ms).unref?.(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.()),
  readModels = () => readBotsModels(paths),
}) {
  let ensureSettings = ensure;
  let stopping = false;
  let controller = null;
  let lookups = null;
  let timer = null;
  const projects = new Map();
  const threads = new Map();
  /** Rooms whose wake is being delivered now (the delivery runs outside the single writer). */
  const inflight = new Set();
  /** Rooms whose Stop came while their delivery ran (deliverFresh withdraws it). */
  const stopAsked = new Set();
  /** Per room: why its files can't be read (it pauses; its seats attribute nothing). */
  const problems = new Map();
  /** Per seat thread: the shell's last user-message time the outside check read. */
  const lastMessaged = new Map();
  /** Per turn id: when its run was first seen finished with no tokens to read yet. */
  const usageSince = new Map();
  let queue = Promise.resolve();
  /** Slugs a create holds (picked in the writer, released once the room is written or undone). */
  const creating = new Set();
  const enqueue = (task) => {
    const result = queue.then(task, task);
    queue = result.catch(() => {});
    return result;
  };

  const zoneNow = async () => (typeof timeZone === "function" ? await timeZone() : timeZone);
  const today = async () => {
    const zone = await zoneNow();
    try {
      return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now()));
    } catch {
      return nowIso(now()).slice(0, 10);
    }
  };

  /** Display names of the room's Bots (bot.json), by slug. */
  const namesOf = (spec) => {
    const bots = handoffBots(paths, new Map([...projects.values()].map((project) => [project.id, project.title])));
    return new Map(botMembers(spec).map((member) => [member.slug, bots.find((bot) => bot.botId === member.slug)?.name ?? member.mentionName]));
  };
  const botMembers = (spec) => spec.members.filter((member) => member.kind === "bot");
  /**
   * Settings' Pause handoffs covers rooms too (research 25 §6.5). Fails closed: a switch that can't be
   * read (a broken file reads as paused in readHandoffSettings; anything that throws here) is paused.
   */
  const handoffsPaused = async () => {
    try {
      const kit = await loadHandoffsKit();
      const read = readHandoffSettings(paths, { normalize: kit.normalizeHandoffSettings });
      return read.problem !== null || read.settings.paused === true;
    } catch {
      return true;
    }
  };
  const contextOf = async (spec, state) => ({
    members: botMembers(spec).map((member) => ({ slug: member.slug, mentionName: member.mentionName, role: member.role })),
    names: namesOf(spec),
    today: await today(),
    budget: spec.policy.dailyTokenBudget ?? (await loadRoomsKit()).DEFAULT_ROOM_BUDGET,
    maxHandoffs: spec.policy.handoffs?.maxPerOwnerMessage ?? 2,
    handoffsPaused: await handoffsPaused(),
    ...(maxEstimatedInRow === null ? {} : { maxEstimatedInRow }),
    state,
  });

  /** Log drafts (the router's) as RoomMessage lines. */
  const linesOf = (spec, drafts, owner) =>
    drafts.map((draft) => {
      const at = nowIso(now());
      const author = draft.author.kind === "owner" ? { kind: "owner", installId: owner } : draft.author.kind === "bot" ? { kind: "bot", installId: owner, slug: draft.author.slug } : { kind: "system" };
      return {
        v: 1,
        id: draft.id ?? newRoomMessageId(now()),
        room: spec.slug,
        kind: draft.kind,
        author,
        createdAt: at,
        text: String(draft.text).slice(0, 100_000),
        mentions: draft.mentions ?? [],
        causation: { rootId: draft.causation.rootId, round: draft.causation.round, ...(draft.causation.parentId ? { parentId: draft.causation.parentId } : {}) },
        ...(draft.source ? { source: draft.source } : {}),
        ...(draft.handoff ? { handoff: draft.handoff } : {}),
        ...(draft.event ? { event: draft.event } : {}),
      };
    });

  /**
   * One step of the single writer for `slug`: reads the room, `change({ spec, state, ctx })` returns
   * `{ state?, spec?, log?: drafts, result? }` (null: nothing). Writes the state first, then the log.
   * A room that doesn't read: 503 with why (and it stays paused: nothing wakes in it).
   */
  const update = (slug, change) =>
    enqueue(async () => {
      const read = await readRoom(paths, slug);
      if (read.missing) throw notFound();
      if (read.problem) {
        problems.set(slug, read.problem);
        throw new GuardError(503, `This group chat's files can't be read (${read.problem}), so it paused.`);
      }
      problems.delete(slug);
      const ctx = await contextOf(read.spec, read.state);
      const out = await change({ spec: read.spec, state: read.state, ctx });
      if (out === null || out === undefined) return { spec: read.spec, state: read.state, result: undefined };
      const spec = out.spec ?? read.spec;
      const state = out.state === undefined ? read.state : { ...out.state, updatedAt: nowIso(now()) };
      if (out.spec !== undefined) await writeRoomSpec(paths, slug, spec);
      if (out.state !== undefined) await writeRoomState(paths, slug, state);
      if (out.log && out.log.length > 0) await appendRoomLog(paths, slug, linesOf(spec, out.log, installId(paths)));
      return { spec, state, result: out.result };
    });

  // ---- create, change, delete ----------------------------------------------------------------------

  /** The Bots that can join: Claude ones with a home chat (a Codex Bot can't be isolated per seat: R3). */
  async function joinable(slugs) {
    const bots = handoffBots(paths, new Map([...projects.values()].map((project) => [project.id, project.title])));
    const out = [];
    for (const slug of slugs) {
      const bot = bots.find((candidate) => candidate.botId === slug);
      if (bot === undefined) throw new GuardError(400, `No Bot is called ${slug}.`);
      if (lookups === null) throw new GuardError(503, "OpenBots isn't connected to its server right now; try again in a moment.");
      const chat = await lookups.threadChat(bot.homeThreadId);
      const model = chat?.model ?? null;
      if (model === null || typeof model.instanceId !== "string") throw conflict(`OpenBots couldn't tell which model ${bot.name} uses.`);
      if (model.instanceId === CODEX_BOTS_INSTANCE_ID) throw conflict(`${bot.name} runs on Codex. Group chats take Claude Bots for now.`);
      // Claude Bots only: a room's budget needs each turn's tokens, which T3 records for Claude
      // (and Codex) but not for an ACP agent (rooms pause after two unreadable turns). QA's fake
      // agent is ACP: a dev launcher lets it in.
      const allowed = model.instanceId === BOTS_INSTANCE_ID || (fakeAgentAllowed && model.instanceId === FAKE_INSTANCE_ID);
      if (!allowed) throw conflict(`${bot.name} doesn't run on Claude. Group chats take Claude Bots for now.`);
      out.push({ ...bot, model: modelChoiceOf(model) });
    }
    return out;
  }

  /** Makes (or refreshes) a seat: its folder, the settings that deny it, its T3 project and thread. */
  async function makeSeat({ slug, roomName, purpose, bot, roster, existing = null }) {
    const kit = await loadRoomsKit();
    // A seat's folder is made and removed only while no ensure is writing into it (botsSettings.mjs).
    const made = await settingsSettled(paths, () => writeSeatFolder(paths, kit, { room: slug, roomName, purpose, bot: bot.botId, roster }));
    await ensureSettings();
    if (existing !== null && existing.memberThreadId !== null) return { ...existing, personaSyncedFrom: made.personaSyncedFrom };
    const { projectId, threadId } = await connect(async (t3) => {
      const projectId = existing?.memberProjectId ?? (await t3.ensureProject({ workspaceRoot: made.folder, title: `Room · ${roomName} · ${bot.name}`.slice(0, 120) }));
      const threadId = await t3.launchThread({ projectId, title: `Room · ${roomName} · ${bot.name}`.slice(0, 120), model: bot.model });
      return { projectId, threadId };
    });
    return { slug: bot.botId, memberProjectId: projectId, memberThreadId: threadId, personaSyncedFrom: made.personaSyncedFrom, delivered: [], outside: [], earlierThreads: [] };
  }

  async function create({ name, purpose = "", bots: slugs, lead, budget }) {
    const kit = await loadRoomsKit();
    const roomKit = await loadRoomKit();
    if (typeof name !== "string" || name.trim() === "" || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) throw new GuardError(400, "name: one line of 1-80 characters");
    if (typeof purpose !== "string" || purpose.length > 400) throw new GuardError(400, "purpose: at most 400 characters");
    if (!Array.isArray(slugs) || slugs.length < kit.MIN_ROOM_BOTS || slugs.length > MAX_ROOM_BOTS || new Set(slugs).size !== slugs.length) throw new GuardError(400, `bots: ${kit.MIN_ROOM_BOTS} to ${MAX_ROOM_BOTS} different Bots`);
    if (!slugs.includes(lead)) throw new GuardError(400, "lead: one of the room's Bots");
    const dailyTokenBudget = budget === undefined ? kit.DEFAULT_ROOM_BUDGET : budget;
    if (!Number.isInteger(dailyTokenBudget) || dailyTokenBudget < kit.MIN_ROOM_BUDGET || dailyTokenBudget > kit.MAX_ROOM_BUDGET) throw new GuardError(400, `budget: ${kit.MIN_ROOM_BUDGET} to ${kit.MAX_ROOM_BUDGET} tokens a day`);
    const bots = await joinable(slugs);
    // The slug and the cap through the single writer, held until the room is written (security
    // review L6): two creates at once never share a slug or pass the cap. A slug whose seats'
    // folder is still on disk (a delete that left something) isn't reused.
    const slug = await enqueue(async () => {
      const existing = listRoomSlugs(paths);
      if (existing.length + creating.size >= MAX_ROOMS) throw conflict(`You have ${MAX_ROOMS} group chats already. Delete one to make another.`);
      const picked = roomSlugOf(name, [...existing, ...creating, ...roomDirs(paths).map((dir) => path.basename(dir))], kit.isReservedSegment);
      creating.add(picked);
      return picked;
    });
    try {
      return await createAs(slug, { spec: { name, purpose, slugs, lead, dailyTokenBudget }, bots, kit, roomKit });
    } finally {
      creating.delete(slug);
    }
  }

  async function createAs(slug, { spec: { name, purpose, slugs, lead, dailyTokenBudget }, bots, kit, roomKit }) {
    const mentions = [];
    for (const bot of bots) mentions.push(kit.defaultMentionName(bot.name, bot.botId, mentions));
    const members = bots.map((bot, index) => ({ kind: "bot", slug: bot.botId, role: bot.botId === lead ? "lead" : "member", mentionName: mentions[index], connectors: "none", othersAutonomy: "owner-only" }));
    const policy = { ...roomKit.defaultRoomPolicy(bots.length), maxTurnsPerOwnerMessage: Math.min(12, bots.length + 2), dailyTokenBudget };
    const spec = { roomVersion: 1, slug, name: name.trim(), ...(purpose.trim() ? { purpose: purpose.trim() } : {}), kind: "local", members: [{ kind: "owner" }, ...members], policy };
    roomKit.decodeRoomSpec(spec);
    const roster = members.map((member) => ({ slug: member.slug, mentionName: member.mentionName, name: bots.find((bot) => bot.botId === member.slug).name, lead: member.role === "lead" }));
    const seats = [];
    try {
      for (const bot of bots) seats.push(await makeSeat({ slug, roomName: spec.name, purpose: spec.purpose, bot, roster }));
    } catch (error) {
      log(`rooms: making ${slug} failed (${error?.message ?? error}); undoing`);
      await removeSeats(slug, seats).catch(() => undefined);
      throw error instanceof GuardError ? error : new GuardError(502, `OpenBots couldn't make the group chat (${error?.message ?? error}).`);
    }
    const at = nowIso(now());
    const environmentId = String([...projects.values()].find((project) => typeof project.environmentId === "string")?.environmentId ?? "local");
    const state = {
      stateVersion: 1,
      slug,
      environmentId,
      folder: path.join(paths.roomsDir, slug),
      members: seats,
      router: kit.newRouter(await today()),
      placement: { pinned: false, hidden: false, section: null, label: null },
      createdAt: at,
      updatedAt: at,
    };
    await enqueue(async () => {
      await writeRoomSpec(paths, slug, spec);
      await writeRoomState(paths, slug, state);
    });
    log(`rooms: made ${slug} (${slugs.join(", ")})`);
    return view(slug);
  }

  /**
   * Removes seats: T3 projects (with every chat of theirs), folders, shell env files, transcripts
   * (swept again later). Not only the seats `state` names (security review M1): every seat folder on
   * disk under the room's dir and every T3 project whose folder is under it go too, so a room whose
   * state.json doesn't read leaves nothing for a new room of the same name. `only`: these Bots' seats
   * (a Bot's delete). Returns what stayed (empty: all gone); what stays is still denied to every seat
   * and Bot (its folder is on disk), and the resweeps keep trying.
   */
  async function removeSeats(slug, seats, { only = null } = {}) {
    const roomDir = path.join(paths.roomsDir, slug);
    const wanted = (bot) => only === null || only.includes(bot);
    const found = new Map();
    for (const seat of seats) if (wanted(seat.slug)) found.set(seat.slug, { slug: seat.slug, projectIds: new Set(seat.memberProjectId ? [seat.memberProjectId] : []), threadIds: new Set([...(seat.memberThreadId ? [seat.memberThreadId] : []), ...(seat.earlierThreads ?? [])]) });
    const add = (bot) => {
      if (!found.has(bot)) found.set(bot, { slug: bot, projectIds: new Set(), threadIds: new Set() });
      return found.get(bot);
    };
    for (const folder of roomSeatFolders(paths)) {
      const seat = seatOf(paths, folder);
      if (seat !== null && seat.room === slug && wanted(seat.bot)) add(seat.bot);
    }
    const fromProjects = (list) => {
      for (const project of list) {
        const seat = typeof project.workspaceRoot === "string" ? seatOf(paths, project.workspaceRoot) : null;
        if (seat !== null && seat.room === slug && wanted(seat.bot)) add(seat.bot).projectIds.add(String(project.id));
      }
    };
    fromProjects(projects.values());
    const natives = new Map();
    const stayed = [];
    await connect(async (t3) => {
      // The server's own list of projects, not only the shell's (security review A2: the watch may be
      // down): one it can't give means the room isn't said deleted.
      fromProjects(await t3.listProjects());
      for (const seat of found.values()) {
        const known = new Set();
        // Every chat of the seat's project, archived ones too (security review L1: not a capped list of ids).
        for (const projectId of seat.projectIds) {
          for (const threadId of [...(await t3.projectThreadIds(projectId)), ...(await t3.archivedThreadIds(projectId))]) seat.threadIds.add(threadId);
        }
        for (const threadId of seat.threadIds) {
          const record = await t3.chatRecord(threadId).catch(() => null);
          for (const id of record?.nativeIds ?? []) known.add(id);
        }
        natives.set(seat.slug, known);
        for (const projectId of seat.projectIds) {
          await t3.deleteProject(projectId).catch((error) => {
            stayed.push(`${seat.slug}'s chats on the server (${error?.message ?? error})`);
          });
        }
      }
    }).catch((error) => stayed.push(`the server didn't delete the group chat's chats (${error?.message ?? error})`));
    const sweep = (seat) =>
      removeBotTranscripts(paths, seat.slug, { threadIds: [...seat.threadIds], projectId: [...seat.projectIds][0] ?? null, knownSessions: natives.get(seat.slug) ?? new Set(), seatSpellings: folderSpellings(seatFolder(paths, slug, seat.slug)) });
    await settingsSettled(paths, () => {
      for (const seat of found.values()) {
        try {
          removeSeatFolder(paths, slug, seat.slug);
        } catch (error) {
          stayed.push(`${seat.slug}'s folder (${error?.message ?? error})`);
        }
        removeBotShellEnv(paths, seatShellName(slug, seat.slug));
        const swept = sweep(seat);
        if (swept.kept.length > 0) stayed.push(`${seat.slug}: ${swept.kept[0]}`);
        // Late writes (a session closing after the delete): swept again, the way a Bot's delete does.
        for (const delay of resweepMs) schedule(() => void Promise.resolve().then(() => sweep(seat)).catch(() => undefined), delay);
      }
      if (only === null) removeRoomDir(paths, slug);
    });
    if (only === null && fs.existsSync(roomDir)) stayed.push(`the group chat's folder still holds ${fs.readdirSync(roomDir).join(", ")}`);
    await ensureSettings();
    if (stayed.length > 0) log(`rooms: ${slug}: kept ${stayed.length} (${stayed[0]})`);
    return stayed;
  }

  const readRoomMissing = (slug) => !fs.existsSync(path.join(paths.roomsStateDir, slug));

  async function remove(slug) {
    const read = await readRoom(paths, slug);
    if (read.missing && !fs.existsSync(path.join(paths.roomsDir, slug))) throw notFound();
    await stop(slug).catch(() => undefined);
    const stayed = await removeSeats(slug, read.state?.members ?? []);
    // Never "deleted" with leftovers: the room stays (closed by the stop), its leftovers stay out of every Bot's reach, and a retry goes on.
    if (stayed.length > 0) throw new GuardError(409, `OpenBots couldn't remove all of this group chat yet (${stayed[0]}). It stays stopped; try again in a moment.`);
    await enqueue(async () => {
      if (!readRoomMissing(slug)) removeRoomFiles(paths, slug);
    });
    log(`rooms: deleted ${slug}`);
    return { deleted: slug };
  }

  /**
   * `botId` leaves the room's spec and state (one step of the writer): a lost lead passes to the next
   * member (logged), its queued mentions and pending turns go, and a room left short pauses. `said`:
   * the line the feed shows for it, or null.
   */
  const withoutMember = async ({ spec, state, ctx }, botId, said) => {
    const kit = await loadRoomsKit();
    const wasLead = botMembers(spec).find((member) => member.slug === botId)?.role === "lead";
    let members = spec.members.filter((member) => !(member.kind === "bot" && member.slug === botId));
    const remaining = members.filter((member) => member.kind === "bot");
    const lines = [];
    const rootId = state.router.chain?.rootId ?? newRoomMessageId(now());
    if (said !== null) lines.push({ kind: "event", author: { kind: "system" }, text: said, causation: { rootId, round: 0 }, event: { code: "left", slug: botId } });
    if (wasLead && remaining.length > 0) {
      members = members.map((member) => (member.kind === "bot" && member.slug === remaining[0].slug ? { ...member, role: "lead" } : member));
      lines.push({ kind: "event", author: { kind: "system" }, text: `${ctx.names.get(remaining[0].slug) ?? remaining[0].mentionName} is now the lead.`, causation: { rootId, round: 0 }, event: { code: "lead", slug: remaining[0].slug } });
    }
    let router = { ...state.router, queue: state.router.queue.map((queued) => ({ ...queued, mentions: queued.mentions.filter((slugOf) => slugOf !== botId) })) };
    if (router.chain !== null) router = { ...router, chain: { ...router.chain, pending: router.chain.pending.filter((turn) => turn.slug !== botId) } };
    if (remaining.length < kit.MIN_ROOM_BOTS) {
      router = kit.onPause(router, "members");
      lines.push({ kind: "event", author: { kind: "system" }, text: "Add a Bot to keep this group chat going.", causation: { rootId, round: 0 }, event: { code: "members" } });
    }
    const policy = { ...spec.policy, maxTurnsPerOwnerMessage: Math.max(1, Math.min(12, remaining.length + 2)) };
    return { spec: { ...spec, members: remaining.length === 0 ? spec.members : members, policy }, state: { ...state, router, members: state.members.filter((member) => member.slug !== botId) }, log: lines };
  };

  /** A Bot was deleted: its seats go from every room; a room left with one Bot pauses; a lost lead passes to the next member (logged). */
  async function botDeleted(botId) {
    for (const slug of listRoomSlugs(paths)) {
      const read = await readRoom(paths, slug);
      if (read.problem || !botMembers(read.spec).some((member) => member.slug === botId)) continue;
      const seat = read.state.members.find((member) => member.slug === botId);
      await update(slug, (step) => withoutMember(step, botId, null)).catch((error) => log(`rooms: ${slug}: couldn't take ${botId} out (${error?.message ?? error})`));
      // Its seat goes, found on disk and on the server too (security review M1).
      await removeSeats(slug, seat ? [seat] : [], { only: [botId] }).catch(() => undefined);
    }
  }

  /** Rooms whose members are being changed now (one change at a time: a seat is made outside the writer). */
  const changingMembers = new Set();
  const oneMemberChange = async (slug, task) => {
    if (changingMembers.has(slug)) throw conflict("Another change to this group chat is still going. Try again in a moment.");
    changingMembers.add(slug);
    try {
      return await task();
    } finally {
      changingMembers.delete(slug);
    }
  };
  const readable = async (slug) => {
    const read = await readRoom(paths, slug);
    if (read.missing) throw notFound();
    if (read.problem) throw new GuardError(503, `This group chat's files can't be read (${read.problem}), so it paused.`);
    return read;
  };

  /** Adds a Claude Bot to a room: its seat first (folder, denies, project, chat), then the room's files; a room paused short of Bots goes again. */
  async function addMember(slug, botId) {
    if (typeof botId !== "string" || !SLUG.test(botId)) throw new GuardError(400, "bot: a Bot's id");
    return oneMemberChange(slug, async () => {
      const kit = await loadRoomsKit();
      const read = await readable(slug);
      const current = botMembers(read.spec);
      const [bot] = await joinable([botId]);
      if (current.some((member) => member.slug === botId)) throw conflict(`${bot.name} is in this group chat already.`);
      if (current.length >= MAX_ROOM_BOTS) throw conflict(`A group chat takes up to ${MAX_ROOM_BOTS} Bots.`);
      const names = namesOf(read.spec);
      const mentionName = kit.defaultMentionName(bot.name, bot.botId, current.map((member) => member.mentionName));
      const roster = [...current.map((member) => ({ slug: member.slug, mentionName: member.mentionName, name: names.get(member.slug) ?? member.mentionName, lead: member.role === "lead" })), { slug: bot.botId, mentionName, name: bot.name, lead: false }];
      const seat = await makeSeat({ slug, roomName: read.spec.name, purpose: read.spec.purpose, bot, roster });
      try {
        await update(slug, async ({ spec, state }) => {
          const members = [...spec.members, { kind: "bot", slug: bot.botId, role: "member", mentionName, connectors: "none", othersAutonomy: "owner-only" }];
          const count = members.filter((member) => member.kind === "bot").length;
          const policy = { ...spec.policy, maxTurnsPerOwnerMessage: Math.min(12, count + 2) };
          const rootId = state.router.chain?.rootId ?? newRoomMessageId(now());
          const lines = [{ kind: "event", author: { kind: "system" }, text: `${bot.name} joined.`, causation: { rootId, round: 0 }, event: { code: "joined", slug: bot.botId } }];
          let router = state.router;
          // Short of Bots no more: the room goes again (said once, as Resume says it).
          if (router.state === "paused" && router.pausedReason === "members" && count >= kit.MIN_ROOM_BOTS) {
            const { pausedReason: _reason, ...rest } = router;
            router = { ...rest, state: "active" };
            lines.push({ kind: "event", author: { kind: "system" }, text: "The group chat is going again.", causation: { rootId, round: 0 }, event: { code: "resumed" } });
          }
          return { spec: { ...spec, members, policy }, state: { ...state, router, members: [...state.members, seat] }, log: lines };
        });
      } catch (error) {
        await removeSeats(slug, [seat], { only: [bot.botId] }).catch(() => undefined);
        throw error;
      }
      log(`rooms: ${slug}: ${bot.botId} joined`);
      kick();
      return view(slug);
    });
  }

  /** Takes a Bot out of a room: never below two, never while it answers; its seat goes as a delete's does. */
  async function removeMember(slug, botId) {
    if (typeof botId !== "string" || !SLUG.test(botId)) throw new GuardError(400, "bot: a Bot's id");
    return oneMemberChange(slug, async () => {
      const kit = await loadRoomsKit();
      const read = await readable(slug);
      const current = botMembers(read.spec);
      if (!current.some((member) => member.slug === botId)) throw new GuardError(404, "That Bot isn't in this group chat.");
      const name = namesOf(read.spec).get(botId) ?? botId;
      if (current.length - 1 < kit.MIN_ROOM_BOTS) throw conflict(`A group chat needs at least ${kit.MIN_ROOM_BOTS} Bots. Add another before you take ${name} out.`);
      const seat = read.state.members.find((member) => member.slug === botId) ?? null;
      await update(slug, async (step) => {
        const working = step.state.router.chain?.current;
        if (working && working.slug === botId && working.stopped !== true) throw conflict(`${name} is answering. Wait for it, or stop the group chat, then try again.`);
        return withoutMember(step, botId, `${name} left.`);
      });
      const stayed = await removeSeats(slug, seat ? [seat] : [], { only: [botId] });
      if (stayed.length > 0) log(`rooms: ${slug}: ${botId} left; kept ${stayed[0]}`);
      log(`rooms: ${slug}: ${botId} left`);
      return view(slug);
    });
  }

  async function setBudget(slug, budget) {
    const kit = await loadRoomsKit();
    if (!Number.isInteger(budget) || budget < kit.MIN_ROOM_BUDGET || budget > kit.MAX_ROOM_BUDGET) throw new GuardError(400, `budget: ${kit.MIN_ROOM_BUDGET} to ${kit.MAX_ROOM_BUDGET} tokens a day`);
    await update(slug, ({ spec }) => ({ spec: { ...spec, policy: { ...spec.policy, dailyTokenBudget: budget } } }));
    return view(slug);
  }

  async function rename(slug, { name, purpose }) {
    if (name !== undefined && (typeof name !== "string" || name.trim() === "" || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name))) throw new GuardError(400, "name: one line of 1-80 characters");
    if (purpose !== undefined && (typeof purpose !== "string" || purpose.length > 400)) throw new GuardError(400, "purpose: at most 400 characters");
    await update(slug, ({ spec }) => {
      const next = { ...spec, ...(name !== undefined ? { name: name.trim() } : {}) };
      if (purpose !== undefined) {
        if (purpose.trim() === "") delete next.purpose;
        else next.purpose = purpose.trim();
      }
      return { spec: next };
    });
    // The seats' ROOM.md follow on their next wake (their source digest moved).
    return view(slug);
  }

  // ---- the owner's message, Stop, Resume ---------------------------------------------------------

  async function post(slug, { id, text, replyTo }) {
    const kit = await loadRoomsKit();
    if (typeof text !== "string" || text.trim() === "" || text.length > 20_000) throw new GuardError(400, "text: 1-20,000 characters");
    if (typeof id !== "string" || !/^rm_[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) throw new GuardError(400, "id: a room message id (rm_ + a ULID)");
    if (replyTo !== undefined && (typeof replyTo !== "string" || !/^rm_[0-9A-HJKMNP-TV-Z]{26}$/.test(replyTo))) throw new GuardError(400, "replyTo: a room message id (rm_ + a ULID)");
    const { result } = await update(slug, async ({ spec, state, ctx }) => {
      // A repeated send (a retry after a lost answer) is the same message: nothing new.
      const recent = await readRoomLog(paths, slug, { limit: 200, days: 2 });
      if (recent.lines.some((line) => line.id === id) || state.router.queue.some((queued) => queued.id === id) || state.router.chain?.rootId === id) return { result: { id, repeated: true } };
      // A Reply names a member's reply in this room's log (its author is the seat the host read it from, never the text).
      let replyAuthor = null;
      if (replyTo !== undefined) {
        const quoted = recent.lines.find((line) => line.id === replyTo) ?? (await readRoomLog(paths, slug, { limit: 2000, days: 14 })).lines.find((line) => line.id === replyTo);
        if (quoted === undefined || quoted.kind !== "reply" || quoted.author.kind !== "bot") throw new GuardError(400, "That message isn't a member's reply in this group chat.");
        replyAuthor = quoted.author.slug;
      }
      const scan = kit.roomWakes(text, botMembers(spec).map((member) => ({ slug: member.slug, mentionName: member.mentionName, lead: member.role === "lead" })), { replyTo: replyAuthor });
      // A new day lifts a budget pause first (as the tick would), so a message sent before the tick
      // never resumes yesterday's held turn: only this message goes.
      const day = kit.onNewDay(state.router, ctx);
      const step = kit.onOwnerMessage(day.router, { id, text: text.trim(), mentions: scan.mentions }, ctx);
      if (step.refused) throw conflict(step.refused);
      return { state: { ...state, router: step.router }, log: [...day.log, ...step.log], result: { id, mentions: scan.mentions, unknown: scan.unknown, everyone: scan.everyone, ...(scan.replyTo ? { replyTo: scan.replyTo } : {}) } };
    });
    kick();
    return result;
  }

  async function stop(slug) {
    let interrupt = null;
    await update(slug, async ({ spec, state, ctx }) => {
      const kit = await loadRoomsKit();
      // A turn whose reply is already in (its run ended; only its tokens were still looked for):
      // it answered before the Stop, so its reply is posted now and the Stop's line names only
      // who really won't answer. Its tokens count as read so far (fail closed, as after the wait).
      let router = state.router;
      const before = [];
      const current = router.state === "paused" && router.pausedReason === "stopped" ? null : (router.chain?.current ?? null);
      if (current !== null && current.stopped !== true && current.delivery?.startedAt && lookups !== null) {
        const settled = await settledTurn(spec, state, current, { waitUsage: false }).catch(() => null);
        if (settled !== null) {
          usageSince.delete(current.id);
          // What waits behind it stays waiting (the Stop drops it, unsent): it never goes on from here.
          const done = kit.onTurnFinished({ ...router, queue: [] }, { turnId: current.id, outcome: settled.outcome, ...settled.extras }, ctx);
          router = { ...done.router, queue: [...router.queue, ...done.router.queue] };
          before.push(...done.log);
        }
      }
      const step = kit.onStop(router, ctx);
      interrupt = step.interrupt;
      return step.router === state.router ? null : { state: { ...state, router: step.router }, log: [...before, ...step.log] };
    });
    const read = await readRoom(paths, slug);
    if (inflight.has(slug)) stopAsked.add(slug);
    if (lookups !== null && !read.problem) {
      // The running turn's run, then every seat's run (one from outside the room too).
      if (interrupt?.delivery?.runId && interrupt.delivery.startedAt) {
        await lookups.interruptRun(read.state.members.find((member) => member.slug === interrupt.slug)?.memberThreadId ?? "", String(interrupt.delivery.runId), "OpenBots: you stopped the group chat").catch(() => undefined);
      }
      for (const member of read.state.members) {
        const thread = member.memberThreadId ? threads.get(member.memberThreadId) : undefined;
        if (thread?.activeRunId) await lookups.interruptRun(member.memberThreadId, thread.activeRunId, "OpenBots: you stopped the group chat").catch(() => undefined);
      }
    }
    log(`rooms: ${slug} stopped`);
    return view(slug);
  }

  /** Stop all (the roster): every room stops, before anything else (handoffs' F2 ordering). */
  async function stopAll() {
    for (const slug of listRoomSlugs(paths)) await stop(slug).catch(() => undefined);
  }

  async function resume(slug) {
    await update(slug, async ({ state, ctx }) => {
      const kit = await loadRoomsKit();
      const step = kit.onResume(state.router, ctx);
      if (step.refused) throw conflict(step.refused);
      return { state: { ...state, router: step.router }, log: step.log };
    });
    kick();
    return view(slug);
  }

  // ---- wake and track ------------------------------------------------------------------------------

  /** Feeds a finished turn to the router. */
  const finish = (slug, turnId, outcome, { runId = null, tokens = null, partial = false, threadId } = {}) =>
    update(slug, async ({ state, ctx }) => {
      const kit = await loadRoomsKit();
      const step = kit.onTurnFinished(state.router, { turnId, outcome, runId, tokens, partial, ...(threadId ? { threadId } : {}) }, ctx);
      if (step.router === state.router && step.log.length === 0) return null;
      return { state: { ...state, router: step.router }, log: step.log };
    });

  /** Why the running turn can't wake now (the seat's checks), or null. */
  async function skipReason(spec, state, turn, ctx) {
    const name = ctx.names.get(turn.slug) ?? turn.slug;
    const member = state.members.find((candidate) => candidate.slug === turn.slug);
    if (member === undefined || member.memberThreadId === null) return `${name} isn't in this group chat any more.`;
    const truncated = seatsNotIsolated(paths);
    if (truncated === null || truncated.includes(seatFolder(paths, spec.slug, turn.slug))) return `OpenBots couldn't keep ${name} apart from your other Bots here (too many Bots and group chats), so it was skipped.`;
    const notes = seatNotesSize(paths, spec.slug, turn.slug);
    if (notes === null || notes > MAX_SEAT_NOTES_BYTES) return `${name}'s notes for this group chat are full (512 KB). Trim them to keep it here.`;
    // No link in a seat's folder (security review M2): one could point its files at what its denies keep out.
    const linked = seatLinks(paths, spec.slug, turn.slug);
    if (linked.links.length > 0 || linked.truncated) {
      log(`rooms: ${spec.slug}: ${turn.slug}'s folder holds ${linked.truncated ? "too many files" : `links (${linked.links.slice(0, 3).join(", ")})`}; skipped`);
      return `${name} was skipped: its folder for this group chat has a shortcut to another file in it (${linked.links[0] ?? "too many files"}). Remove it to keep ${name} here.`;
    }
    // Nothing but seats in the room's folder (R2, security review L4).
    const strangers = strangersIn(paths, spec.slug);
    if (strangers.length > 0) {
      log(`rooms: ${spec.slug}: its folder holds ${strangers.join(", ")}, which OpenBots didn't put there; skipped`);
      return `${name} was skipped: this group chat's folder has something in it that OpenBots didn't put there (${strangers[0]}).`;
    }
    const chat = await lookups.threadChat(member.memberThreadId).catch(() => null);
    let models = null;
    try {
      models = readModels();
    } catch {
      models = null;
    }
    if (chat !== null && models !== null && modelBlocked(chat.model ?? null, models)) return `${name}'s model isn't available on this computer, so it was skipped.`;
    if (turn.cause === "handoff" && limits !== null) {
      try {
        const status = await limits.botStatus(turn.slug);
        if (status.today.automaticRuns >= status.limits.runsPerDay) return `${name} reached its daily cap on automatic work.`;
        if (status.pause !== null) return `${name}'s automatic work is paused for today.`;
      } catch {
        // the limits worker can't tell: the room's budget still holds
      }
    }
    return null;
  }

  /**
   * What the room said since `seenThrough` (the newest line this seat was given; none: what the read
   * holds), outside this exchange: the owner's messages, members' replies and handoff lines. The
   * envelope bounds it (roomCatchUp: 8,000 characters, the oldest cut first).
   */
  const catchUp = (lines, chain, seenThrough, mentionOf) => {
    const from = seenThrough ? lines.findIndex((line) => line.id === seenThrough) + 1 : 0;
    const exchange = new Set([chain.rootId, ...chain.replies]);
    return lines
      .slice(from)
      .filter((line) => !exchange.has(line.id) && line.causation.rootId !== chain.rootId)
      .flatMap((line) => {
        if (line.kind === "owner") return [{ kind: "owner", name: "", text: line.text, at: line.createdAt }];
        if (line.kind === "reply" && line.author.kind === "bot") return [{ kind: "bot", name: mentionOf(line.author.slug), text: line.text, at: line.createdAt }];
        if (line.kind === "handoff" && line.handoff) return [{ kind: "handoff", name: mentionOf(line.handoff.from), to: mentionOf(line.handoff.to), text: line.handoff.task, at: line.createdAt }];
        return [];
      });
  };

  /**
   * The room envelope for `turn`: the roster, what the room said since this member's last turn, this
   * exchange's replies so far, the owner's message. `{ text, through }`: `through` is the newest log
   * line it covers (the seat's `seenThrough` once it is delivered).
   */
  async function envelopeFor(spec, state, turn, nonce) {
    const kit = await loadRoomsKit();
    const chain = state.router.chain;
    const { lines } = await readRoomLog(paths, spec.slug, { limit: 400, days: 3 });
    const owner = lines.find((line) => line.id === chain.rootId);
    const mentionOf = (slug) => botMembers(spec).find((member) => member.slug === slug)?.mentionName ?? slug;
    const digest = chain.replies.map((id) => lines.find((line) => line.id === id)).filter(Boolean).map((line) => ({ kind: "bot", name: mentionOf(line.author.slug), text: line.text }));
    const seat = state.members.find((member) => member.slug === turn.slug);
    const since = catchUp(lines, chain, seat?.seenThrough ?? null, mentionOf);
    const text = kit.roomEnvelope({
      nonce,
      room: spec.name,
      messageId: chain.rootId,
      round: turn.round,
      you: mentionOf(turn.slug),
      roster: botMembers(spec).map((member) => ({ mentionName: member.mentionName, lead: member.role === "lead" })),
      digest,
      owner: owner?.text ?? "",
      // Its room memory, read by the launcher (never an @-import the seat could point elsewhere: M2).
      notes: readSeatNotes(paths, spec.slug, turn.slug) ?? "",
      since,
      ...(turn.handoff ? { handoff: { from: mentionOf(turn.handoff.from), task: turn.handoff.task, context: turn.handoff.context } } : {}),
    });
    return { text, through: lines.at(-1)?.id ?? null };
  }

  /** Wakes the room's running turn (outside the single writer: persist() steps into it). */
  async function wake(slug, spec, state, turn, ctx) {
    const name = ctx.names.get(turn.slug) ?? turn.slug;
    const member = state.members.find((candidate) => candidate.slug === turn.slug);
    const skip = await skipReason(spec, state, turn, ctx);
    if (skip !== null) {
      await finish(slug, turn.id, { kind: "skipped", reason: skip });
      return;
    }
    // The persona copy follows the Bot's (and the room's name, purpose and roster): rewritten when it moved.
    const roster = botMembers(spec).map((candidate) => ({ slug: candidate.slug, mentionName: candidate.mentionName, name: ctx.names.get(candidate.slug) ?? candidate.mentionName, lead: candidate.role === "lead" }));
    if (seatSourceDigest(paths, turn.slug, { roomName: spec.name, purpose: spec.purpose, roster }) !== member.personaSyncedFrom) {
      const kit = await loadRoomsKit();
      const made = await settingsSettled(paths, () => writeSeatFolder(paths, kit, { room: slug, roomName: spec.name, purpose: spec.purpose, bot: turn.slug, roster }));
      await ensureSettings();
      await update(slug, ({ state: current }) => ({ state: { ...current, members: current.members.map((candidate) => (candidate.slug === turn.slug ? { ...candidate, personaSyncedFrom: made.personaSyncedFrom } : candidate)) } }));
    }
    // A fresh chat per wake (rooms as built): each wake's projection stays small, and the seat's
    // outside messages are told apart by chat. The previous chat goes (it is idle: nothing wakes
    // while a turn runs); the seat keeps its id for the room's delete sweep.
    let into = member.memberThreadId;
    if (!turn.delivery) {
      const used = await lookups.projection(into).then((projection) => projection.runs.length > 0, () => true);
      if (used) {
        const chat = await lookups.threadChat(into).catch(() => null);
        const model = chat?.model ?? null;
        if (model === null || typeof model.instanceId !== "string") {
          await finish(slug, turn.id, { kind: "failed", reason: `OpenBots couldn't tell which model ${name} uses here, so it was skipped.` });
          return;
        }
        const fresh = await connect((t3) => t3.launchThread({ projectId: member.memberProjectId, title: `Room · ${spec.name} · ${name}`.slice(0, 120), model: modelChoiceOf(model) }));
        if (process.env.QA_HOLD_FILE) await new Promise((resolve) => setTimeout(resolve, Number(fs.readFileSync(process.env.QA_HOLD_FILE, "utf8"))));
        const previous = into;
        await update(slug, ({ state: current }) => ({ state: { ...current, members: current.members.map((candidate) => (candidate.slug === turn.slug ? { ...candidate, memberThreadId: fresh, earlierThreads: [...candidate.earlierThreads, previous].slice(-200) } : candidate)) } }));
        await connect((t3) => t3.deleteThread(previous)).catch((error) => log(`rooms: ${slug}: ${turn.slug}'s previous chat stays (${error?.message ?? error})`));
        into = fresh;
      }
    }
    const nonce = turn.delivery?.nonce ?? crypto.randomBytes(4).toString("hex");
    const { text, through } = await envelopeFor(spec, state, turn, nonce);
    if (!turn.wokenAt) await update(slug, ({ state: current }) => (current.router.chain?.current?.id !== turn.id ? null : { state: { ...current, router: { ...current.router, chain: { ...current.router.chain, current: { ...current.router.chain.current, wokenAt: nowIso(now()) } } } } }));
    const handoffs = await loadHandoffsKit();
    const delivery = await loadDeliveryKit();
    const sender = turn.handoff ? state.members.find((candidate) => candidate.slug === turn.handoff.from)?.memberThreadId : null;
    const previous = { attempt: turn.delivery?.attempt ?? 0, idBase: `room-${turn.id}`, nonce, files: [], withdrawn: Array.isArray(turn.delivery?.withdrawn) ? turn.delivery.withdrawn : [] };
    const persist = (record) =>
      update(slug, ({ state: current }) => {
        if (current.router.chain?.current?.id !== turn.id) return null;
        const members = current.members.map((candidate) => (candidate.slug === turn.slug && !candidate.delivered.includes(record.messageId) ? { ...candidate, delivered: [...candidate.delivered, record.messageId].slice(-200) } : candidate));
        return { state: { ...current, members, router: { ...current.router, chain: { ...current.router.chain, current: { ...current.router.chain.current, delivery: record } } } } };
      });
    const result = await deliverFresh({
      lookups,
      delivery,
      timeoutMs: reservationTimeoutMs ?? handoffs.RESERVATION_TIMEOUT_MS,
      now,
      sleep,
      log: (message) => log(`rooms: ${message}`),
      halt: () => (stopping ? "stopping" : null),
      stopped: () => stopAsked.has(slug),
      threadId: into,
      senderThreadId: sender ?? into,
      text,
      previous,
      persist,
      label: "room message",
    });
    if (result.outcome === "stopped") await finish(slug, turn.id, { kind: "failed", reason: "You stopped the group chat." });
    else if (result.outcome === "started") {
      // It has read the room through here: its next catch-up starts after it.
      if (through !== null) await update(slug, ({ state: current }) => ({ state: { ...current, members: current.members.map((candidate) => (candidate.slug === turn.slug ? { ...candidate, seenThrough: through } : candidate)) } })).catch(() => undefined);
      log(`rooms: ${slug}: woke ${turn.slug} (round ${turn.round})`);
    }
  }

  /**
   * The tokens of `runId` in `threadId` from T3's record: `{ tokens, complete }`. `tokens`: what was
   * read (null: nothing); `complete`: every turn of the run has its total (a partial one is only a
   * lower bound: round-4 review). A read that fails reads nothing.
   */
  async function runTokens(threadId, runId) {
    try {
      const usage = await connect((t3) => t3.threadUsage(threadId));
      const turns = usage.turns.filter((turn) => turn.runId === runId);
      const read = turns.filter((turn) => typeof turn.tokens === "number");
      const tokens = read.length === 0 ? null : read.reduce((sum, turn) => sum + turn.tokens, 0);
      return { tokens, complete: turns.length > 0 && read.length === turns.length && turns.every((turn) => turn.partial !== true) };
    } catch {
      return { tokens: null, complete: false };
    }
  }

  /** The running turn's run: finished (reply and tokens to the router), timed out (interrupted), or still going. */
  async function track(slug, spec, state, turn) {
    const member = state.members.find((candidate) => candidate.slug === turn.slug);
    if (member === undefined || member.memberThreadId === null) {
      await finish(slug, turn.id, { kind: "failed", reason: "This Bot isn't in this group chat any more." });
      return;
    }
    const runId = String(turn.delivery.runId);
    const chat = await lookups.threadChat(member.memberThreadId);
    const run = chat.runs.find((candidate) => candidate.id === runId);
    const startedMs = Date.parse(turn.delivery.startedAt ?? turn.wokenAt ?? nowIso(now()));
    if (run === undefined || !FINAL.has(run.status)) {
      if (now() - startedMs > spec.policy.replyTimeoutMs) {
        await lookups.interruptRun(member.memberThreadId, runId, "OpenBots: no answer in time").catch(() => undefined);
        const usage = await runTokens(member.memberThreadId, runId);
        await finish(slug, turn.id, { kind: "timeout" }, { runId, threadId: member.memberThreadId, tokens: usage.tokens, partial: !usage.complete });
      }
      return;
    }
    const settled = await settledTurn(spec, state, turn, { waitUsage: true, chat, run });
    if (settled === null) return;
    usageSince.delete(turn.id);
    await finish(slug, turn.id, settled.outcome, settled.extras);
  }

  /**
   * A started turn whose run has ended, as the router takes it (`{ outcome, extras }`), or null: its
   * run still going, its reply still streaming, or (`waitUsage`) its tokens still looked for.
   */
  async function settledTurn(spec, state, turn, { waitUsage, chat: known = null, run: knownRun = null }) {
    const member = state.members.find((candidate) => candidate.slug === turn.slug);
    if (member === undefined || member.memberThreadId === null) return null;
    const runId = String(turn.delivery.runId);
    const chat = known ?? (await lookups.threadChat(member.memberThreadId));
    const run = knownRun ?? chat.runs.find((candidate) => candidate.id === runId);
    if (run === undefined || !FINAL.has(run.status)) return null;
    if (chat.items.some((item) => item.kind === "assistant" && item.runId === runId && item.streaming)) return null;
    // Its tokens, from T3's record: looked for up to usageWaitMs, then the estimate counts (fails closed).
    // A total not there yet (nothing, or only a lower bound) waits; then what was read counts, as a bound.
    const usage = await runTokens(member.memberThreadId, runId);
    if (waitUsage && !usage.complete) {
      const since = usageSince.get(turn.id) ?? now();
      usageSince.set(turn.id, since);
      if (now() - since < usageWaitMs) return null;
    }
    const { tokens } = usage;
    const partial = !usage.complete;
    const reply = chat.items.findLast((item) => item.kind === "assistant" && item.runId === runId && !item.streaming) ?? null;
    const name = (await contextOf(spec, state)).names.get(turn.slug) ?? turn.slug;
    const { isServerCutNotice } = await loadHandoffsKit();
    const restarted = chat.items.some((item) => item.runId === runId && isServerCutNotice(item));
    const outcome =
      run.status === "completed"
        ? { kind: "replied", text: reply?.text ?? "", replyId: newRoomMessageId(now()), threadId: member.memberThreadId }
        : restarted
          ? { kind: "failed", reason: `OpenBots restarted before ${name} finished; nothing was posted.` }
          : run.status === "interrupted" && turn.stopped !== true
            ? { kind: "failed", reason: `${name} was interrupted; nothing was posted.` }
            : { kind: "failed", reason: `${name} stopped with an error; nothing was posted.` };
    return { outcome, extras: { runId, threadId: member.memberThreadId, tokens, partial } };
  }

  /** A delivery a stopped launcher left in flight: its run kept, or tried again (freshDelivery.mjs `recoverFresh`). */
  async function recover(slug, state, turn) {
    const d = await loadDeliveryKit();
    const member = state.members.find((candidate) => candidate.slug === turn.slug);
    if (member === undefined || member.memberThreadId === null) return;
    const { next } = await recoverFresh({ lookups, delivery: d, threadId: member.memberThreadId, record: turn.delivery, now, label: "room message" });
    await update(slug, ({ state: current }) => (current.router.chain?.current?.id !== turn.id ? null : { state: { ...current, router: { ...current.router, chain: { ...current.router.chain, current: { ...current.router.chain.current, delivery: next } } } } }));
    log(`rooms: ${slug}: recovered ${turn.id}'s delivery (${next.startedAt ? "it started" : "will try again"})`);
  }

  /** Messages in a seat's chat the host didn't deliver (T3's own UI): logged once, never routed (R10, T22). */
  async function outsiders(slug, state) {
    let reads = 0;
    for (const member of state.members) {
      // Its seat chat, and any other chat in its seat's project (one made from outside: security review L3).
      const own = member.memberThreadId === null ? [] : [member.memberThreadId];
      const others = member.memberProjectId === null ? [] : [...threads.values()].filter((thread) => thread.projectId === member.memberProjectId && thread.id !== member.memberThreadId && !(member.earlierThreads ?? []).includes(thread.id)).map((thread) => thread.id);
      for (const threadId of [...own, ...others]) {
        if (!threads.has(threadId)) continue;
        // Read again only when the shell says a new message came in (or once, after a start), a few chats a tick.
        const signature = threads.get(threadId).latestUserMessageAt ?? "";
        if (lastMessaged.get(threadId) === signature || reads >= MAX_OUTSIDE_READS) continue;
        reads += 1;
        lastMessaged.set(threadId, signature);
        await outsideIn(slug, member, threadId);
      }
    }
  }

  /** The messages in `threadId` (a seat's project) the host didn't deliver: one outside line each, its run the Bot's automatic work. */
  async function outsideIn(slug, member, threadId) {
    const chat = await lookups.threadChat(threadId).catch(() => null);
    if (chat === null) return;
    const known = new Set([...member.delivered, ...member.outside]);
    const strangers = chat.items.filter((item) => item.kind === "user" && typeof item.messageId === "string" && !known.has(item.messageId) && !String(item.messageId).startsWith("room-"));
    if (strangers.length === 0) return;
    await update(slug, ({ state: current, ctx }) => {
      const seat = current.members.find((candidate) => candidate.slug === member.slug);
      if (seat === undefined) return null;
      const fresh = strangers.filter((item) => !seat.outside.includes(item.messageId) && !seat.delivered.includes(item.messageId));
      if (fresh.length === 0) return null;
      const rootId = current.router.chain?.rootId ?? newRoomMessageId(now());
      const name = ctx.names.get(member.slug) ?? member.slug;
      const lines = fresh.map((item) => {
        const run = chat.runs.find((candidate) => candidate.userMessageId === item.messageId);
        return { kind: "event", author: { kind: "system" }, text: `${name} was messaged outside the group chat. What it said there wasn't posted here.`, causation: { rootId, round: 0 }, source: { threadId, ...(run ? { runId: String(run.id) } : {}) }, event: { code: "outside", slug: member.slug } };
      });
      return { state: { ...current, members: current.members.map((candidate) => (candidate.slug === member.slug ? { ...candidate, outside: [...candidate.outside, ...fresh.map((item) => item.messageId)].slice(-200) } : candidate)) }, log: lines };
    }).catch(() => undefined);
  }

  async function tickRoom(slug) {
    const read = await readRoom(paths, slug);
    if (read.problem) {
      if (problems.get(slug) !== read.problem) log(`rooms: ${slug} can't be read (${read.problem}); nothing wakes in it`);
      problems.set(slug, read.problem);
      return;
    }
    problems.delete(slug);
    let { spec, state } = read;
    // A budget pause lifts on the owner's next day (the card says it starts again tomorrow).
    if (state.router.state === "paused" && state.router.pausedReason === "budget") {
      const lifted = await update(slug, async ({ state: current, ctx }) => {
        const kit = await loadRoomsKit();
        const step = kit.onNewDay(current.router, ctx);
        return step.router === current.router ? null : { state: { ...current, router: step.router }, log: step.log, result: true };
      });
      if (lifted.result === true) log(`rooms: ${slug}: a new day lifted its budget pause`);
      state = lifted.state;
    }
    await outsiders(slug, state);
    const turn = state.router.chain?.current ?? null;
    if (turn === null) {
      // Nothing runs: wake what is due (a message queued behind a stopped turn, a pending turn).
      if (state.router.state === "active" && (state.router.queue.length > 0 || (state.router.chain?.pending.length ?? 0) > 0)) {
        await update(slug, async ({ state: current, ctx }) => {
          const kit = await loadRoomsKit();
          const step = kit.onAdvance(current.router, ctx);
          return step.router === current.router ? null : { state: { ...current, router: step.router }, log: step.log };
        });
      }
      return;
    }
    if (inflight.has(slug)) return;
    const ctx = await contextOf(spec, state);
    const delivery = turn.delivery ?? null;
    if (turn.stopped === true) {
      if (delivery?.runId && delivery.startedAt) await track(slug, spec, state, turn);
      else await finish(slug, turn.id, { kind: "failed", reason: "You stopped the group chat." });
      return;
    }
    if (delivery?.startedAt) {
      await track(slug, spec, state, turn);
      return;
    }
    if (delivery?.reservedAt) {
      await recover(slug, state, turn);
      return;
    }
    if (state.router.state !== "active") return;
    // Not woken within the reply timeout (its chat stayed busy): "didn't answer".
    if (turn.wokenAt && now() - Date.parse(turn.wokenAt) > spec.policy.replyTimeoutMs) {
      await finish(slug, turn.id, { kind: "timeout" });
      return;
    }
    const member = state.members.find((candidate) => candidate.slug === turn.slug);
    const thread = member?.memberThreadId ? threads.get(member.memberThreadId) : undefined;
    if (thread !== undefined && thread.activeRunId !== null) return;
    inflight.add(slug);
    stopAsked.delete(slug);
    try {
      await wake(slug, spec, state, turn, ctx);
    } finally {
      inflight.delete(slug);
      stopAsked.delete(slug);
    }
  }

  async function tick() {
    if (stopping || lookups === null) return;
    for (const slug of listRoomSlugs(paths)) {
      if (stopping || lookups === null) return;
      try {
        await tickRoom(slug);
      } catch (error) {
        log(`rooms: ${slug}: ${error?.message ?? error}`);
      }
    }
  }

  let kicked = false;
  /** A tick soon (after a message or a resume), not waiting for the next one. */
  function kick() {
    if (kicked || stopping) return;
    kicked = true;
    setTimeout(() => {
      kicked = false;
      void tick().catch(() => undefined);
    }, 50).unref?.();
  }

  function loop() {
    if (stopping) return;
    timer = setTimeout(async () => {
      try {
        await tick();
      } catch (error) {
        log(`rooms: ${error?.message ?? error}`);
      }
      loop();
    }, tickMs);
    timer.unref?.();
  }

  function onItem(item) {
    if (item.kind === "snapshot") {
      projects.clear();
      threads.clear();
      for (const project of item.projects) projects.set(project.id, project);
      for (const thread of item.threads) threads.set(thread.id, thread);
      markChanged(["v1", "rooms"]);
    } else if (item.kind === "project") projects.set(item.project.id, item.project);
    else if (item.kind === "project-removed") projects.delete(item.projectId);
    else if (item.kind === "thread-removed") {
      threads.delete(item.threadId);
      markChanged(["v1", "rooms"]);
    } else if (item.kind === "thread") {
      // A seat waiting on a card shows in the rooms list (`needsYou`): only that coming or going marks it.
      const waits = (thread) => thread !== undefined && thread.pendingRuntimeRequest != null && thread.activeRunId != null;
      const before = waits(threads.get(item.thread.id));
      threads.set(item.thread.id, item.thread);
      if (waits(item.thread) !== before) markChanged(["v1", "rooms"]);
    }
  }

  async function run() {
    const watchShell = watch ?? (await loadScriptClient()).watchShell;
    let backoff = 1000;
    let failures = 0;
    while (!stopping) {
      controller = new AbortController();
      try {
        await watchShell(
          { url: t3Url, token: await session.token() },
          {
            signal: controller.signal,
            onOpen: (open) => {
              lookups = open;
              backoff = 1000;
              failures = 0;
            },
            onItem,
          },
        );
      } catch (error) {
        if (stopping) break;
        if (isUnauthorized(error)) session.invalidate?.();
        failures += 1;
        if (watchFailureMatters(error, failures)) log(`rooms: shell watch failed: ${error?.message ?? error}`);
      } finally {
        lookups = null;
      }
      if (stopping) break;
      await sleep(backoff);
      backoff = Math.min(backoff * 2, 30_000);
    }
  }

  // ---- reads (the routes, the limits worker, the attribution) ----------------------------------------

  /** One room as the browser shows it: spec, seats, router, today's spend, who works now; `problem` when it can't be read. */
  async function view(slug) {
    const read = await readRoom(paths, slug);
    if (read.missing) throw notFound();
    if (read.problem) return { slug, problem: read.problem };
    const ctx = await contextOf(read.spec, read.state);
    const kit = await loadRoomsKit();
    const budget = kit.budgetToday(read.state.router.budget, ctx.today);
    const working = kit.workingTurn(read.state.router);
    return {
      slug,
      spec: read.spec,
      names: Object.fromEntries(ctx.names),
      seats: read.state.members.map((member) => ({ slug: member.slug, threadId: member.memberThreadId, projectId: member.memberProjectId })),
      router: { state: read.state.router.state, pausedReason: read.state.router.pausedReason ?? null, queued: read.state.router.queue.map((queued) => queued.id), rootId: read.state.router.chain?.rootId ?? null },
      working: working === null ? null : { slug: working.slug, round: working.round, since: working.delivery?.startedAt ?? working.wokenAt ?? null, needsYou: needsYou(read.state, working.slug) },
      pending: (read.state.router.chain?.pending ?? []).map((turn) => turn.slug),
      budget: { day: budget.day, spent: budget.spent, estimated: budget.estimated, limit: ctx.budget, perTurn: kit.wakeEstimate(budget) },
      updatedAt: read.state.updatedAt,
    };
  }

  /** Whether `bot`'s seat chat waits on a card of the owner's (the shell's pending request, its run still going). */
  function needsYou(state, bot) {
    const threadId = state.members.find((member) => member.slug === bot)?.memberThreadId ?? null;
    const thread = threadId === null ? undefined : threads.get(threadId);
    return thread !== undefined && thread.pendingRuntimeRequest != null && thread.activeRunId != null;
  }

  async function list() {
    const rooms = [];
    for (const slug of listRoomSlugs(paths)) rooms.push(await view(slug).catch((error) => ({ slug, problem: String(error?.message ?? error) })));
    return { rooms, max: MAX_ROOMS, maxBots: MAX_ROOM_BOTS };
  }

  async function logOf(slug, { since = null, limit = 500 } = {}) {
    const read = await readRoom(paths, slug);
    if (read.missing) throw notFound();
    const { lines, skipped } = await readRoomLog(paths, slug, { since, limit });
    return { lines, skipped };
  }

  /** Every room's messages holding `query` (roomStore `searchRoomLogs`: bounded, plain text). */
  async function search(query, { limit } = {}) {
    return searchRoomLogs(paths, query, { limit });
  }

  /**
   * The room runs that are a Bot's automatic work (for the limits worker): its handoff turns (round 2)
   * and runs from messages outside the room (unattributed: R5a). `[{ key, runId, at }]`, two days back.
   */
  async function automaticRuns(botId) {
    const runs = [];
    for (const slug of listRoomSlugs(paths)) {
      const { lines } = await readRoomLog(paths, slug, { limit: 2000, days: 2 }).catch(() => ({ lines: [] }));
      for (const line of lines) {
        const runId = line.source && "runId" in line.source ? line.source.runId : undefined;
        if (typeof runId !== "string") continue;
        // Every round-2 turn of the Bot that ran (a reply, a pass, a failure, a timeout) is automatic work (L2).
        const turnOf = line.kind === "reply" && line.author.kind === "bot" ? line.author.slug : line.kind === "event" && ["passed", "failed", "timeout", "late"].includes(line.event?.code) ? line.event.slug : null;
        const handed = turnOf === botId && line.causation.round >= 2;
        const outside = line.kind === "event" && line.event?.code === "outside" && line.event.slug === botId;
        const key = `room:${slug}:${runId}`;
        if ((handed || outside) && !runs.some((run) => run.key === key)) runs.push({ key, runId, at: line.createdAt });
      }
    }
    return runs;
  }

  /** Whether a thread is a room seat's (any room), for the attribution: `{ seat, room, bot }` or null. */
  async function seatOfThread(threadId) {
    for (const slug of listRoomSlugs(paths)) {
      const read = await readRoom(paths, slug);
      if (read.problem) continue;
      const member = read.state.members.find((candidate) => candidate.memberThreadId === threadId);
      if (member) return { room: slug, bot: member.slug };
    }
    return null;
  }

  return {
    start() {
      void run();
      loop();
    },
    stop() {
      stopping = true;
      controller?.abort();
      if (timer) clearTimeout(timer);
    },
    /** The control server's ensure (the bots settings, with its probe): seats get their denies before a session. */
    bindEnsure(fn) {
      ensureSettings = fn;
    },
    tick,
    create,
    remove,
    botDeleted,
    setBudget,
    rename,
    addMember,
    removeMember,
    post,
    stopRoom: stop,
    stopAll,
    resume,
    view,
    list,
    log: logOf,
    search,
    automaticRuns,
    seatOfThread,
    status: () => ({ connected: lookups !== null, problems: Object.fromEntries(problems), inflight: inflight.size }),
  };
}
