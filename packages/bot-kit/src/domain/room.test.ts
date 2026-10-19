import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  decodeRoomMessage,
  decodeRoomSpec,
  decodeRoomState,
  defaultRoomPolicy,
  encodeRoomMessage,
  RoomPolicy,
  TeamSpec,
} from "./room.ts";

const sri = (char: string) => `sha256-${char.repeat(42)}A=`;
const at = "2026-10-14T07:30:00Z";
const researcher = { kind: "bot", slug: "researcher", role: "lead", mentionName: "Researcher" };
const writer = { kind: "bot", slug: "writer", mentionName: "Writer" };

const room = {
  roomVersion: 1,
  slug: "launch-crew",
  name: "Launch crew",
  kind: "local",
  members: [{ kind: "owner" }, researcher, writer],
  policy: defaultRoomPolicy(2),
};

describe("RoomSpec", () => {
  it("decodes a local room with safe member defaults", () => {
    const spec = decodeRoomSpec(room);
    expect(spec.members[2]).toEqual({
      kind: "bot",
      slug: "writer",
      role: "member",
      mentionName: "Writer",
      connectors: "none",
      othersAutonomy: "owner-only",
    });
  });

  it("needs two members, at least one Bot and exactly one lead", () => {
    expect(() => decodeRoomSpec({ ...room, members: [researcher] })).toThrow();
    expect(() => decodeRoomSpec({ ...room, members: [{ kind: "owner" }, writer] })).toThrow(/exactly one lead/);
    expect(() => decodeRoomSpec({ ...room, members: [researcher, { ...writer, role: "lead" }] })).toThrow(/exactly one lead/);
  });

  it("reserves @all, @here and the like for the router", () => {
    for (const mentionName of ["all", "ALL", "here", "everyone", "owner"]) {
      expect(() => decodeRoomSpec({ ...room, members: [researcher, { ...writer, mentionName }] }), mentionName).toThrow(/other than/);
    }
  });

  it("rejects duplicate Bots, taken mention names and a second owner", () => {
    expect(() => decodeRoomSpec({ ...room, members: [researcher, { ...writer, slug: "researcher" }] })).toThrow(/already a member/);
    expect(() => decodeRoomSpec({ ...room, members: [researcher, { ...writer, mentionName: "researcher" }] })).toThrow(/taken/);
    expect(() => decodeRoomSpec({ ...room, members: [{ kind: "owner" }, { kind: "owner" }, researcher] })).toThrow(/once/);
  });

  it("keeps bridges and remote people to bridged rooms", () => {
    const bridge = { kind: "slack", space: "T123", channel: "C456" };
    const person = { kind: "remote", principal: { kind: "person", via: bridge, externalId: "U789", displayName: "Bob" } };
    expect(() => decodeRoomSpec({ ...room, kind: "bridged" })).toThrow(/names its bridge/);
    expect(() => decodeRoomSpec({ ...room, bridge })).toThrow(/no bridge/);
    expect(() => decodeRoomSpec({ ...room, members: [...room.members, person] })).toThrow(/bridged rooms only/);
    expect(decodeRoomSpec({ ...room, kind: "bridged", bridge, members: [...room.members, person] }).members).toHaveLength(4);
    expect(() =>
      decodeRoomSpec({ ...room, kind: "bridged", bridge, members: [...room.members, { kind: "remote", principal: { kind: "system" } }] }),
    ).toThrow();
  });

  it("can't be decoded from the old one-thread shape", () => {
    expect(() => decodeRoomSpec({ specVersion: 1, slug: "standup", name: "Standup", members: [researcher, writer] })).toThrow();
  });
});

describe("RoomPolicy", () => {
  const decodePolicy = Schema.decodeUnknownSync(RoomPolicy);

  it("has research 15 defaults that decode", () => {
    expect(decodePolicy(defaultRoomPolicy(3))).toEqual({
      mentionGating: true,
      maxRounds: 2,
      maxTurnsPerOwnerMessage: 3,
      pairLoop: { maxEvents: 6, windowSec: 600, cooldownSec: 600 },
      humanFloorRounds: 2,
      replyTimeoutMs: 600_000,
      memory: { readable: ["public", "room"], writable: "room" },
      botAddressing: "handoff",
      handoffs: { maxPerOwnerMessage: 2 },
    });
    expect(defaultRoomPolicy(0).maxTurnsPerOwnerMessage).toBe(1);
    expect(defaultRoomPolicy(40).maxTurnsPerOwnerMessage).toBe(12);
  });

  it("can't let a room read private memory", () => {
    const policy = defaultRoomPolicy(2);
    expect(() => decodePolicy({ ...policy, memory: { readable: ["public", "private"], writable: "room" } })).toThrow();
    expect(() => decodePolicy({ ...policy, memory: { readable: ["room"], writable: "private" } })).toThrow();
    expect(decodePolicy({ ...policy, memory: { readable: ["room", "owner-shared"], writable: "room" } }).memory.readable).toHaveLength(2);
  });

  it("caps rounds and turns", () => {
    const policy = defaultRoomPolicy(2);
    expect(() => decodePolicy({ ...policy, maxRounds: 5 })).toThrow();
    expect(() => decodePolicy({ ...policy, maxTurnsPerOwnerMessage: 13 })).toThrow();
  });
});

describe("RoomState", () => {
  const state = {
    stateVersion: 1,
    slug: "launch-crew",
    environmentId: "env-1",
    folder: "/home/ana/open-bots/rooms/launch-crew",
    members: [
      { slug: "researcher", memberProjectId: "project-r", memberThreadId: "thread-r", personaSyncedFrom: sri("a") },
      { slug: "writer", memberProjectId: "project-w", memberThreadId: null, personaSyncedFrom: sri("b") },
    ],
    router: { state: "paused", cursor: null },
    placement: { section: null, pinned: true, hidden: false },
    createdAt: at,
    updatedAt: at,
  };

  it("holds one member project and thread per Bot", () => {
    expect(decodeRoomState(state).members.map((member) => member.memberProjectId)).toEqual(["project-r", "project-w"]);
    expect(() => decodeRoomState({ ...state, members: [state.members[0], state.members[0]] })).toThrow(/duplicate member/);
  });

  it("can't be decoded from the old one-thread shape", () => {
    const { members: _members, folder: _folder, router: _router, ...rest } = state;
    expect(() => decodeRoomState({ ...rest, projectId: "project-1", homeThreadId: "thread-1" })).toThrow();
  });
});

describe("RoomMessage", () => {
  const message = {
    v: 1,
    id: "rm_01JA0000000000000000000000",
    room: "launch-crew",
    author: { kind: "bot", installId: "install-0001", slug: "researcher" },
    createdAt: at,
    text: "@Writer your turn.",
    mentions: ["writer"],
    causation: { rootId: "rm_01JA0000000000000000000001", round: 1, parentId: "rm_01JA0000000000000000000001" },
    source: { threadId: "thread-r", runId: "run-1" },
    delivery: [{ slug: "writer", status: "queued" }],
    attachments: ["researcher/brief.md"],
  };

  it("decodes and round-trips a log line", () => {
    const decoded = decodeRoomMessage(message);
    expect(decodeRoomMessage(JSON.parse(JSON.stringify(encodeRoomMessage(decoded))))).toEqual(decoded);
  });

  it("decodes owner, system and bridged authors", () => {
    expect(decodeRoomMessage({ ...message, author: { kind: "owner", installId: "install-0001" } }).author.kind).toBe("owner");
    expect(decodeRoomMessage({ ...message, author: { kind: "system" } }).author.kind).toBe("system");
    const bridged = { ...message, source: { bridge: { kind: "matrix", space: "matrix.org", channel: "!abc" }, externalMessageId: "$evt" } };
    expect(decodeRoomMessage(bridged).source).toMatchObject({ externalMessageId: "$evt" });
  });

  it("validates ids, mentions and attachment paths", () => {
    expect(() => decodeRoomMessage({ ...message, id: "msg-1" })).toThrow();
    expect(() => decodeRoomMessage({ ...message, mentions: ["Writer"] })).toThrow();
    expect(() => decodeRoomMessage({ ...message, mentions: ["writer", "writer"] })).toThrow();
    expect(() => decodeRoomMessage({ ...message, attachments: ["../../bots/writer/MEMORY.md"] })).toThrow();
    expect(() => decodeRoomMessage({ ...message, author: { kind: "owner", installId: "x" } })).toThrow();
  });
});

describe("TeamSpec (reserved)", () => {
  it("decodes a minimal team template", () => {
    const team = Schema.decodeSync(TeamSpec)({
      teamVersion: 1,
      id: "launch-team",
      version: "1.0.0",
      name: "Launch team",
      bots: [{ ref: "researcher", bundle: "bots/researcher.openbot" }],
      rooms: [{ slug: "launch-crew", name: "Launch crew", lead: "researcher", members: ["researcher"] }],
    });
    expect(team.rooms[0]?.lead).toBe("researcher");
  });
});
