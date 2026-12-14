/**
 * The launcher's rooms routes as bot-web reads them (rooms phase 1, docs/hld/handoffs-rooms.md R11):
 * plain views, every field checked, anything malformed dropped (a room the launcher can't read
 * shows its problem, never a guess). Pure.
 */
import { arrayOf, bool, literal, object, shape, str as isStr } from "./decode.ts";
import { record, text } from "./shape.ts";
import type { ControlResult, Transport } from "./transport.ts";

export interface RoomMemberView {
  readonly slug: string;
  readonly mentionName: string;
  readonly role: "lead" | "member";
  /** Its display name (bot.json), else its mention name. */
  readonly name: string;
  /** Its seat's chat (the room host's), or null while it has none. */
  readonly threadId: string | null;
}

export interface RoomView {
  readonly slug: string;
  /** Set when the launcher can't read the room (it paused; nothing wakes). */
  readonly problem: string | null;
  readonly name: string;
  readonly purpose: string | null;
  readonly members: ReadonlyArray<RoomMemberView>;
  readonly state: "active" | "paused" | "archived";
  readonly pausedReason: "stopped" | "budget" | "members" | "store" | "usage" | null;
  /** Owner messages waiting for the exchange in progress (their ids). */
  readonly queued: ReadonlyArray<string>;
  /** Who works now, or null. */
  /** `needsYou`: its seat waits on a card of yours (the sidebar says "Needs you", not "working"). */
  readonly working: { readonly slug: string; readonly round: number; readonly since: string | null; readonly needsYou: boolean } | null;
  /** Members still to answer in this exchange, in order. */
  readonly pending: ReadonlyArray<string>;
  /** `perTurn`: what one more turn likely costs (bot-kit rooms `wakeEstimate`: today's median, else 20k). */
  readonly budget: { readonly day: string; readonly spent: number; readonly estimated: number; readonly limit: number; readonly perTurn: number };
  readonly updatedAt: string | null;
}

/**
 * The room as the page shows it: a budget pause only while today's spend is at the limit. The room
 * host lifts the pause on the owner's next day; until its next tick reads that, the view's budget
 * (today's) already says 0 used, so the page shows the room going, as the card promised ("It starts
 * again tomorrow"), and the owner's next message is taken (the router takes it on a new day).
 */
export function roomAsShown(view: RoomView): RoomView {
  return view.state === "paused" && view.pausedReason === "budget" && view.budget.spent < view.budget.limit ? { ...view, state: "active", pausedReason: null } : view;
}

export type RoomLineKind = "owner" | "reply" | "handoff" | "event";

export interface RoomLine {
  readonly id: string;
  readonly kind: RoomLineKind;
  /** owner, a member (its slug), or the room itself. */
  readonly author: { readonly kind: "owner" } | { readonly kind: "bot"; readonly slug: string } | { readonly kind: "system" };
  readonly createdAt: string;
  readonly text: string;
  readonly mentions: ReadonlyArray<string>;
  readonly rootId: string;
  readonly round: number;
  readonly parentId: string | null;
  readonly handoff: { readonly from: string; readonly to: string; readonly task: string } | null;
  /** `dropped`: on a Stop's line, the owner's messages it dropped unsent. */
  readonly event: { readonly code: string; readonly slug: string | null; readonly dropped?: ReadonlyArray<string> } | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

export function normalizeRoomView(raw: unknown): RoomView | null {
  if (!isRecord(raw) || typeof raw.slug !== "string") return null;
  const problem = str(raw.problem);
  const spec = isRecord(raw.spec) ? raw.spec : {};
  const names = isRecord(raw.names) ? raw.names : {};
  const seats = Array.isArray(raw.seats) ? raw.seats.filter(isRecord) : [];
  const members = (Array.isArray(spec.members) ? spec.members : []).filter(isRecord).filter((member) => member.kind === "bot" && typeof member.slug === "string" && typeof member.mentionName === "string");
  const router = isRecord(raw.router) ? raw.router : {};
  const working = isRecord(raw.working) && typeof raw.working.slug === "string" ? { slug: raw.working.slug, round: num(raw.working.round), since: str(raw.working.since), needsYou: raw.working.needsYou === true } : null;
  const budget = isRecord(raw.budget) ? raw.budget : {};
  const state = router.state === "paused" || router.state === "archived" ? router.state : "active";
  const reason = ["stopped", "budget", "members", "store", "usage"].includes(String(router.pausedReason)) ? (router.pausedReason as RoomView["pausedReason"]) : null;
  return {
    slug: raw.slug,
    problem,
    name: str(spec.name) ?? raw.slug,
    purpose: str(spec.purpose),
    members: members.map((member) => ({
      slug: member.slug as string,
      mentionName: member.mentionName as string,
      role: member.role === "lead" ? "lead" : "member",
      name: str(names[member.slug as string]) ?? (member.mentionName as string),
      threadId: str(seats.find((seat) => seat.slug === member.slug)?.threadId),
    })),
    state: problem !== null ? "paused" : state,
    pausedReason: problem !== null ? "store" : reason,
    queued: (Array.isArray(router.queued) ? router.queued : []).filter((id): id is string => typeof id === "string"),
    working,
    pending: (Array.isArray(raw.pending) ? raw.pending : []).filter((slug): slug is string => typeof slug === "string"),
    budget: { day: str(budget.day) ?? "", spent: num(budget.spent), estimated: num(budget.estimated), limit: num(budget.limit), perTurn: num(budget.perTurn) > 0 ? num(budget.perTurn) : 20_000 },
    updatedAt: str(raw.updatedAt),
  };
}

export function normalizeRoomLines(raw: unknown): ReadonlyArray<RoomLine> {
  const lines = isRecord(raw) && Array.isArray(raw.lines) ? raw.lines : [];
  const out: Array<RoomLine> = [];
  for (const line of lines) {
    if (!isRecord(line) || typeof line.id !== "string" || typeof line.text !== "string" || typeof line.createdAt !== "string") continue;
    const kind = ["owner", "reply", "handoff", "event"].includes(String(line.kind)) ? (line.kind as RoomLineKind) : null;
    if (kind === null) continue;
    const author = isRecord(line.author) ? line.author : {};
    const who: RoomLine["author"] = author.kind === "owner" ? { kind: "owner" } : author.kind === "bot" && typeof author.slug === "string" ? { kind: "bot", slug: author.slug } : { kind: "system" };
    // Who spoke comes from the log's author only (I6): an owner line must be the owner's, a reply a Bot's.
    if ((kind === "owner") !== (who.kind === "owner") || (kind === "reply" && who.kind !== "bot")) continue;
    const causation = isRecord(line.causation) ? line.causation : {};
    const handoff = isRecord(line.handoff) && typeof line.handoff.from === "string" && typeof line.handoff.to === "string" && typeof line.handoff.task === "string" ? { from: line.handoff.from, to: line.handoff.to, task: line.handoff.task } : null;
    const dropped = isRecord(line.event) && Array.isArray(line.event.dropped) ? line.event.dropped.filter((id): id is string => typeof id === "string") : [];
    const event = isRecord(line.event) && typeof line.event.code === "string" ? { code: line.event.code, slug: str(line.event.slug), ...(dropped.length > 0 ? { dropped } : {}) } : null;
    out.push({
      id: line.id,
      kind,
      author: who,
      createdAt: line.createdAt,
      text: line.text,
      mentions: (Array.isArray(line.mentions) ? line.mentions : []).filter((slug): slug is string => typeof slug === "string"),
      rootId: str(causation.rootId) ?? line.id,
      round: num(causation.round),
      parentId: str(causation.parentId),
      handoff,
      event,
    });
  }
  return out;
}

/** One message `GET /v1/search/rooms` found in a room's log: who wrote it comes from the log's author only (I6). */
export interface RoomSearchHit {
  readonly room: string;
  readonly roomName: string;
  readonly id: string;
  readonly kind: "owner" | "reply" | "handoff";
  readonly author: { readonly kind: "owner" } | { readonly kind: "bot"; readonly slug: string } | { readonly kind: "person"; readonly name: string } | { readonly kind: "system" };
  readonly at: string;
  /** About 160 characters around the match, "…" where cut. */
  readonly snippet: string;
}

export interface RoomSearchValue {
  readonly results: ReadonlyArray<RoomSearchHit>;
  /** The launcher stopped at its byte budget: older lines weren't read. */
  readonly truncated: boolean;
}

/** The search's answer, each hit checked; a malformed one (or an owner line not the owner's) is dropped. */
export function normalizeRoomSearch(raw: unknown): RoomSearchValue {
  const results = isRecord(raw) && Array.isArray(raw.results) ? raw.results : [];
  const out: Array<RoomSearchHit> = [];
  for (const hit of results) {
    if (!isRecord(hit) || typeof hit.room !== "string" || typeof hit.id !== "string" || typeof hit.at !== "string" || typeof hit.snippet !== "string") continue;
    const kind = hit.kind === "owner" || hit.kind === "reply" || hit.kind === "handoff" ? hit.kind : null;
    if (kind === null) continue;
    const author = isRecord(hit.author) ? hit.author : {};
    const who: RoomSearchHit["author"] =
      author.kind === "owner" ? { kind: "owner" } : author.kind === "bot" && typeof author.slug === "string" ? { kind: "bot", slug: author.slug } : author.kind === "person" && typeof author.name === "string" ? { kind: "person", name: author.name } : { kind: "system" };
    if ((kind === "owner") !== (who.kind === "owner") || (kind === "reply" && who.kind !== "bot" && who.kind !== "person")) continue;
    out.push({ room: hit.room, roomName: str(hit.roomName) ?? hit.room, id: hit.id, kind, author: who, at: hit.at, snippet: hit.snippet });
  }
  return { results: out, truncated: isRecord(raw) && raw.truncated === true };
}

/** The search's answer as the launcher sends it (decode.ts): any field missing or of the wrong type refuses the whole answer. */
const isRoomSearchAnswer = shape<{ readonly results: ReadonlyArray<unknown>; readonly truncated: boolean }>()({
  results: arrayOf(shape<{ room: string; roomName: string; id: string; kind: "owner" | "reply" | "handoff"; author: Readonly<Record<string, unknown>>; at: string; snippet: string }>()({ room: isStr, roomName: isStr, id: isStr, kind: literal("owner", "reply", "handoff"), author: object, at: isStr, snippet: isStr })),
  truncated: bool,
});

/** `GET /v1/search/rooms` decoded: the shape checked first, then each hit's author against its kind (normalizeRoomSearch). */
export const decodeRoomSearch = (raw: unknown): RoomSearchValue | null => (isRoomSearchAnswer(raw) ? normalizeRoomSearch(raw) : null);

/** A room message id: `rm_` + a ULID (time first). Minted by the browser, so a resend is the same message. */
export function newRoomMessageId(nowMs: number, random: (count: number) => Uint8Array): string {
  const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let time = "";
  let ms = Math.max(0, Math.floor(nowMs));
  for (let index = 0; index < 10; index += 1) {
    time = CROCKFORD[ms % 32] + time;
    ms = Math.floor(ms / 32);
  }
  return `rm_${time}${[...random(16)].map((byte) => CROCKFORD[byte % 32]).join("")}`;
}

export interface RoomsListValue {
  readonly rooms: ReadonlyArray<RoomView>;
  readonly max: number;
  readonly maxBots: number;
}

/** `GET /v1/rooms` (and its stream topic) as the list: malformed rooms dropped. */
export function roomsListOf(result: ControlResult<unknown>): ControlResult<RoomsListValue> {
  if (!result.ok) return result;
  const value = record(result.value);
  return { ok: true, value: { rooms: (Array.isArray(value.rooms) ? value.rooms : []).map(normalizeRoomView).filter((room): room is RoomView => room !== null), max: typeof value.max === "number" ? value.max : 8, maxBots: typeof value.maxBots === "number" ? value.maxBots : 6 } };
}

/** The control client's calls for this area (`makeControlClient` composes them). */
export function roomsCalls({ segment, call, decoded }: Transport) {
  const roomResult = (result: ControlResult<unknown>): ControlResult<RoomView> => {
    if (!result.ok) return result;
    const room = normalizeRoomView(record(result.value).room);
    return room === null ? { ok: false, status: 502, error: "Couldn't read what your computer sent." } : { ok: true, value: room };
  };

  return {
    /** Rooms (docs/hld/handoffs-rooms.md "Rooms phase 1 (v0.5)", R11). */
    rooms: {
      list: async (): Promise<ControlResult<RoomsListValue>> => roomsListOf(await call("GET", "/v1/rooms")),
      get: async (slug: string): Promise<ControlResult<RoomView>> => roomResult(await call("GET", `/v1/rooms/${segment(slug)}`)),
      create: async (input: { readonly name: string; readonly purpose?: string; readonly bots: ReadonlyArray<string>; readonly lead: string; readonly budget?: number }): Promise<ControlResult<RoomView>> =>
        roomResult(await call("POST", "/v1/rooms", { json: input })),
      update: async (slug: string, patch: { readonly name?: string; readonly purpose?: string; readonly budget?: number }): Promise<ControlResult<RoomView>> =>
        roomResult(await call("PUT", `/v1/rooms/${segment(slug)}`, { json: patch })),
      remove: async (slug: string): Promise<ControlResult<unknown>> => call("DELETE", `/v1/rooms/${segment(slug)}`),
      /** Room settings › Members: add a Claude Bot (its seat is made first), or take one out (never below two). */
      addMember: async (slug: string, bot: string): Promise<ControlResult<RoomView>> => roomResult(await call("POST", `/v1/rooms/${segment(slug)}/members`, { json: { bot } })),
      removeMember: async (slug: string, bot: string): Promise<ControlResult<RoomView>> => roomResult(await call("DELETE", `/v1/rooms/${segment(slug)}/members/${segment(bot)}`)),
      log: async (slug: string, since: string | null = null): Promise<ControlResult<ReadonlyArray<RoomLine>>> => {
        const result = await call("GET", `/v1/rooms/${segment(slug)}/log${since === null ? "" : `?since=${encodeURIComponent(since)}`}`);
        return result.ok ? { ok: true, value: normalizeRoomLines(result.value) } : result;
      },
      /** Every room's messages holding `query` (plain text, any case), newest first (`GET /v1/search/rooms`). */
      search: (query: string, limit?: number): Promise<ControlResult<RoomSearchValue>> =>
        decoded(call("GET", `/v1/search/rooms?q=${encodeURIComponent(query)}${limit === undefined ? "" : `&limit=${limit}`}`), decodeRoomSearch),
      /** `replyTo`: the member's reply this answers (Reply): with no mention, only its Bot wakes. */
      post: async (slug: string, message: { readonly id: string; readonly text: string; readonly replyTo?: string | undefined }): Promise<ControlResult<{ readonly unknown: ReadonlyArray<{ readonly name: string; readonly reason: string }> }>> => {
        const result = await call("POST", `/v1/rooms/${segment(slug)}/messages`, { json: message });
        if (!result.ok) return result;
        const value = record(result.value);
        const unknown = (Array.isArray(value.unknown) ? value.unknown : []).filter((entry): entry is { name: string; reason: string } => typeof entry?.name === "string" && typeof entry?.reason === "string");
        return { ok: true, value: { unknown } };
      },
      stop: async (slug: string): Promise<ControlResult<RoomView>> => roomResult(await call("POST", `/v1/rooms/${segment(slug)}/stop`, { json: {} })),
      resume: async (slug: string): Promise<ControlResult<RoomView>> => roomResult(await call("POST", `/v1/rooms/${segment(slug)}/resume`, { json: {} })),
      /** Stop all (the roster's): every room stops (a phone may: it only narrows). */
      stopAll: async (): Promise<ControlResult<unknown>> => call("POST", "/v1/rooms/stop-all", { json: {} }),
    },
  };
}
