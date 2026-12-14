// Control API routes for rooms (rooms phase 1, docs/hld/handoffs-rooms.md R11). The browser names a
// room and what the owner did; the room host (roomHost.mjs) does the rest, and the room's log is the
// only source of what the feed shows.
//
//   GET    /v1/rooms                     { rooms, max, maxBots }: every room, its seats, router state, today's spend
//   POST   /v1/rooms {name, purpose?, bots, lead, budget?}   make one (Claude Bots only, the grant none)
//   GET    /v1/rooms/:room               one room
//   PUT    /v1/rooms/:room {name?, purpose?, budget?}        change one
//   DELETE /v1/rooms/:room               delete it: its seats, their folders, chats and transcripts, its log
//   POST   /v1/rooms/:room/members {bot}                    add a Claude Bot (its seat is made first)
//   DELETE /v1/rooms/:room/members/:bot                     take one out (never below two, never while it answers)
//   GET    /v1/rooms/:room/log?since=&limit=                 the feed's lines
//   POST   /v1/rooms/:room/messages {id, text, replyTo?}     the owner writes (a fixed id: a repeat changes nothing;
//                                                             replyTo: a member's reply, so only its Bot wakes unless others are mentioned)
//   POST   /v1/rooms/:room/stop          Stop room
//   POST   /v1/rooms/:room/resume        Resume (refused while over budget)
//   POST   /v1/rooms/stop-all            Stop all (the roster's): every room stops
//   GET    /v1/search/rooms?q=&limit=    { results, truncated }: every room's messages holding q (plain text, any case),
//                                         newest first, each { room, roomName, id, kind, author, at, snippet } (roomStore
//                                         `searchRoomLogs`: q 2-200 characters, at most 50 hits, 64 MiB of log read).
//                                         Not under /v1/rooms/: a room named "Search" has the slug `search`.
//
// Phone scopes (scopes.mjs): reading is `read`; writing in a room is `approve` (a phone may use its
// Bots); Stop only narrows (`limits`); making, changing (a budget raise and the members too) and deleting is `admin`.
// 503 while the host is off or a room's files can't be read; 409 when it doesn't apply now.
import { GuardError } from "./fsguard.mjs";
import { ROOM_SEARCH } from "./roomStore.mjs";

const ROOM = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

export function roomsRoutes({ host, readJson }) {
  const needHost = () => {
    if (host === null) throw new GuardError(503, "rooms are off in this launcher");
    return host;
  };
  const room = (value) => {
    if (typeof value !== "string" || !ROOM.test(value)) throw new GuardError(400, "not a room");
    return value;
  };
  const object = async (request, allowed) => {
    const body = await readJson(request);
    if (body === null || typeof body !== "object" || Array.isArray(body)) throw new GuardError(400, "a JSON object");
    const extra = Object.keys(body).filter((key) => !allowed.includes(key));
    if (extra.length > 0) throw new GuardError(400, `unknown field ${extra[0]}`);
    return body;
  };
  return [
    ["GET", ["v1", "rooms"], () => needHost().list()],
    ["POST", ["v1", "rooms"], async (request) => {
      const body = await object(request, ["name", "purpose", "bots", "lead", "budget"]);
      return { room: await needHost().create(body) };
    }],
    ["POST", ["v1", "rooms", "stop-all"], async () => {
      await needHost().stopAll();
      return { stopped: true };
    }],
    ["GET", ["v1", "rooms", ":room"], async (_request, params) => ({ room: await needHost().view(room(params.room)) })],
    ["PUT", ["v1", "rooms", ":room"], async (request, params) => {
      const body = await object(request, ["name", "purpose", "budget"]);
      let view = null;
      if (body.name !== undefined || body.purpose !== undefined) view = await needHost().rename(room(params.room), { name: body.name, purpose: body.purpose });
      if (body.budget !== undefined) view = await needHost().setBudget(room(params.room), body.budget);
      return { room: view ?? (await needHost().view(room(params.room))) };
    }],
    ["DELETE", ["v1", "rooms", ":room"], async (_request, params) => needHost().remove(room(params.room))],
    ["POST", ["v1", "rooms", ":room", "members"], async (request, params) => {
      const body = await object(request, ["bot"]);
      return { room: await needHost().addMember(room(params.room), body.bot) };
    }],
    ["DELETE", ["v1", "rooms", ":room", "members", ":bot"], async (_request, params) => ({ room: await needHost().removeMember(room(params.room), params.bot) })],
    ["GET", ["v1", "rooms", ":room", "log"], async (request, params) => {
      const query = new URL(request.url, "http://127.0.0.1").searchParams;
      const since = query.get("since");
      if (since !== null && !/^rm_[0-9A-HJKMNP-TV-Z]{26}$/.test(since)) throw new GuardError(400, "since: a room message id");
      const limit = query.get("limit") === null ? 500 : Number(query.get("limit"));
      if (!Number.isInteger(limit) || limit < 1 || limit > 2000) throw new GuardError(400, "limit: 1-2000");
      return needHost().log(room(params.room), { since, limit });
    }],
    ["POST", ["v1", "rooms", ":room", "messages"], async (request, params) => {
      const body = await object(request, ["id", "text", "replyTo"]);
      return needHost().post(room(params.room), body);
    }],
    ["GET", ["v1", "search", "rooms"], async (request) => {
      const params = new URL(request.url, "http://127.0.0.1").searchParams;
      const q = (params.get("q") ?? "").trim();
      if (q.length < ROOM_SEARCH.minQuery || q.length > ROOM_SEARCH.maxQuery) throw new GuardError(400, `q: ${ROOM_SEARCH.minQuery}-${ROOM_SEARCH.maxQuery} characters`);
      const limit = params.get("limit") === null ? ROOM_SEARCH.defaultLimit : Number(params.get("limit"));
      if (!Number.isInteger(limit) || limit < 1 || limit > ROOM_SEARCH.maxLimit) throw new GuardError(400, `limit: 1-${ROOM_SEARCH.maxLimit}`);
      return needHost().search(q, { limit });
    }],
    ["POST", ["v1", "rooms", ":room", "stop"], async (_request, params) => ({ room: await needHost().stopRoom(room(params.room)) })],
    ["POST", ["v1", "rooms", ":room", "resume"], async (_request, params) => ({ room: await needHost().resume(room(params.room)) })],
  ];
}

/** The routes' phone scopes (scopes.mjs ROUTE_SCOPES). */
export const ROOM_ROUTE_SCOPES = Object.freeze({
  "GET /v1/rooms": "read",
  "POST /v1/rooms": "admin",
  "POST /v1/rooms/stop-all": "limits",
  "GET /v1/rooms/:room": "read",
  "PUT /v1/rooms/:room": "admin",
  "DELETE /v1/rooms/:room": "admin",
  "POST /v1/rooms/:room/members": "admin",
  "DELETE /v1/rooms/:room/members/:bot": "admin",
  "GET /v1/rooms/:room/log": "read",
  // Searching the logs reads what the log route reads, so a phone may as well.
  "GET /v1/search/rooms": "read",
  "POST /v1/rooms/:room/messages": "approve",
  "POST /v1/rooms/:room/stop": "limits",
  "POST /v1/rooms/:room/resume": "approve",
});
