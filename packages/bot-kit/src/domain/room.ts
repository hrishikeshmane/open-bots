/**
 * Rooms (group chats), research 15 §4.8. Each (room, Bot) pair gets its own member project and
 * thread in rooms/<slug>/members/<bot>/, which loads persona + room memory only; a pure
 * RoomRouter (later, bot-kit/src/rooms) is the only path between Bots. Room schemas version
 * separately from BotSpec because rooms will evolve faster.
 *
 * Reserved now, used later: remote principals and bridges (Slack, Discord, Matrix, A2A),
 * InstallId and TeamSpec.
 */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { RosterPlacement } from "./botState.ts";
import {
  BotAvatar,
  BotSlug,
  defaultArray,
  Integrity,
  IsoDateTime,
  Line,
  MentionName,
  RelativePath,
  RoomSlug,
  SemVer,
  SpecId,
  Text,
  uniqueBy,
} from "./primitives.ts";
import { EnvironmentId, ProjectId, ThreadId } from "./t3.ts";

export const ROOM_VERSION = 1 as const;
export const ROOM_STATE_VERSION = 1 as const;
export const ROOM_MESSAGE_VERSION = 1 as const;
export const TEAM_SPEC_VERSION = 1 as const;

/** One open-bots install (a uuid generated once by the launcher; later a public key). */
export const InstallId = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/, { expected: "an install id of 8-128 letters, digits, '.', '_', ':' or '-'" }),
).pipe(
  Schema.brand("InstallId"),
);
export type InstallId = typeof InstallId.Type;

/** Reserved (M4+): where a bridged room lives on a platform. */
export const BridgeRef = Schema.Struct({
  kind: Schema.Literals(["slack", "discord", "matrix", "telegram", "a2a"]),
  /** Workspace / guild / homeserver / peer. */
  space: Line(200),
  /** Channel id / room id / A2A contextId. */
  channel: Line(200),
});
export type BridgeRef = typeof BridgeRef.Type;

/** Reserved: someone on a bridged platform. Display names are shown, never trusted. */
const RemoteBotPrincipal = Schema.Struct({
  kind: Schema.Literal("remote-bot"),
  via: BridgeRef,
  externalId: Line(200),
  displayName: Line(80),
});
const PersonPrincipal = Schema.Struct({
  kind: Schema.Literal("person"),
  via: BridgeRef,
  externalId: Line(200),
  displayName: Line(80),
});
export const RemotePrincipal = Schema.Union([RemoteBotPrincipal, PersonPrincipal]);
export type RemotePrincipal = typeof RemotePrincipal.Type;

/** Who said something in a room. Only the owner's install can instruct this install's Bots. */
export const Principal = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("owner"), installId: InstallId }),
  Schema.Struct({ kind: Schema.Literal("bot"), installId: InstallId, slug: BotSlug }),
  RemoteBotPrincipal,
  PersonPrincipal,
  Schema.Struct({ kind: Schema.Literal("system") }),
]);
export type Principal = typeof Principal.Type;

const withDefault = <S extends Schema.Top>(schema: S, value: S["Encoded"]) =>
  schema.pipe(Schema.withDecodingDefault(Effect.succeed(value)));

export const RoomBotMember = Schema.Struct({
  kind: Schema.Literal("bot"),
  slug: BotSlug,
  /** The lead answers owner messages that @mention nobody. */
  role: withDefault(Schema.Literals(["lead", "member"]), "member"),
  mentionName: MentionName,
  /** Connector access inside this room: none (default), read-only, or the Bot's own grants. */
  connectors: withDefault(Schema.Literals(["none", "read", "grants"]), "none"),
  /** How the Bot treats people other than its owner (bridged rooms). */
  othersAutonomy: withDefault(Schema.Literals(["owner-only", "notify-only", "bounded"]), "owner-only"),
});
export type RoomBotMember = typeof RoomBotMember.Type;

export const RoomMember = Schema.Union([
  RoomBotMember,
  Schema.Struct({ kind: Schema.Literal("owner") }),
  /** Reserved: bridged rooms only. */
  Schema.Struct({ kind: Schema.Literal("remote"), principal: RemotePrincipal }),
]);
export type RoomMember = typeof RoomMember.Type;

/**
 * What a member thread may read. `private` is not representable: a room never loads a Bot's
 * private memory (USER.md, MEMORY.md, memory/**), which is the Grok/Hermes leak class.
 */
export const RoomReadableAudience = Schema.Literals(["public", "room", "owner-shared"]);
export type RoomReadableAudience = typeof RoomReadableAudience.Type;

/** RoomRouter turn-taking and budgets (research 15 §4.4). */
export const RoomPolicy = Schema.Struct({
  /** Only @mentioned Bots run; no mention → the lead only. */
  mentionGating: Schema.Boolean,
  /** Rounds per owner message, including the first. */
  maxRounds: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 })),
  maxTurnsPerOwnerMessage: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 12 })),
  /** Bot↔Bot events per window before a cooldown. */
  pairLoop: Schema.Struct({
    maxEvents: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
    windowSec: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 86_400 })),
    cooldownSec: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 86_400 })),
  }),
  /** Consecutive rounds without an owner message before "Waiting for you". */
  humanFloorRounds: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 })),
  replyTimeoutMs: Schema.Int.check(Schema.isBetween({ minimum: 10_000, maximum: 3_600_000 })),
  dailyTokenBudget: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  memory: Schema.Struct({
    readable: Schema.Array(RoomReadableAudience).check(Schema.isMinLength(1), Schema.isUnique()),
    writable: Schema.Literal("room"),
  }),
});
export type RoomPolicy = typeof RoomPolicy.Type;

/** Research 15 §4.4 defaults; turns per owner message default to one per Bot. */
export function defaultRoomPolicy(botCount: number): RoomPolicy {
  return {
    mentionGating: true,
    maxRounds: 2,
    maxTurnsPerOwnerMessage: Math.min(12, Math.max(1, botCount)),
    pairLoop: { maxEvents: 6, windowSec: 600, cooldownSec: 600 },
    humanFloorRounds: 2,
    replyTimeoutMs: 600_000,
    memory: { readable: ["public", "room"], writable: "room" },
  };
}

const RoomSpecFields = Schema.Struct({
  roomVersion: Schema.Literal(ROOM_VERSION),
  slug: RoomSlug,
  name: Line(80),
  purpose: Schema.optional(Text(400)),
  avatar: Schema.optional(BotAvatar),
  /** bridged = the canonical transcript lives on the platform (M4+). */
  kind: Schema.Literals(["local", "bridged"]),
  bridge: Schema.optional(BridgeRef),
  members: Schema.Array(RoomMember).check(Schema.isMinLength(2), Schema.isMaxLength(32)),
  policy: RoomPolicy,
});

function roomIssues(room: typeof RoomSpecFields.Type): Array<Schema.FilterIssue> {
  const issues: Array<Schema.FilterIssue> = [];
  if (room.kind === "bridged" && room.bridge === undefined) issues.push({ path: ["bridge"], issue: "a bridged room names its bridge" });
  if (room.kind === "local" && room.bridge !== undefined) issues.push({ path: ["bridge"], issue: "a local room has no bridge" });
  const slugs = new Set<string>();
  const mentions = new Set<string>();
  let bots = 0;
  let leads = 0;
  let owners = 0;
  room.members.forEach((member, index) => {
    if (member.kind === "owner" && ++owners > 1) issues.push({ path: ["members", index], issue: "the owner is listed once" });
    if (member.kind === "remote" && room.kind !== "bridged") {
      issues.push({ path: ["members", index], issue: "remote members join bridged rooms only" });
    }
    if (member.kind !== "bot") return;
    bots += 1;
    if (member.role === "lead") leads += 1;
    if (slugs.has(member.slug)) issues.push({ path: ["members", index, "slug"], issue: `"${member.slug}" is already a member` });
    slugs.add(member.slug);
    const mention = member.mentionName.toLowerCase();
    if (mentions.has(mention)) issues.push({ path: ["members", index, "mentionName"], issue: `@${member.mentionName} is taken` });
    mentions.add(mention);
  });
  if (bots === 0) issues.push({ path: ["members"], issue: "a room has at least one Bot" });
  else if (leads !== 1) issues.push({ path: ["members"], issue: `a room has exactly one lead Bot (found ${leads})` });
  return issues;
}

/** room.json: local, written by bot-web / the router only. A shareable template is a TeamSpec. */
export const RoomSpec = RoomSpecFields.check(Schema.makeFilter(roomIssues, { expected: "a consistent room" }));
export type RoomSpec = typeof RoomSpec.Type;

/** One Bot's seat in a room: its own T3 project (member folder) and thread. */
export const RoomMemberState = Schema.Struct({
  slug: BotSlug,
  memberProjectId: ProjectId,
  memberThreadId: Schema.NullOr(ThreadId),
  /** Digest of the Bot's persona as copied into the member folder (re-synced on persona edits). */
  personaSyncedFrom: Integrity,
});
export type RoomMemberState = typeof RoomMemberState.Type;

export const RoomState = Schema.Struct({
  stateVersion: Schema.Literal(ROOM_STATE_VERSION),
  slug: RoomSlug,
  environmentId: EnvironmentId,
  /** Absolute path of rooms/<slug>/ on the T3 host. */
  folder: Schema.String,
  members: defaultArray(
    RoomMemberState,
    32,
    uniqueBy((member: RoomMemberState) => member.slug, "member"),
  ),
  router: Schema.Struct({
    /** paused = Stop room: queued hops dropped, late completions logged but not routed. */
    state: Schema.Literals(["active", "paused", "archived"]),
    /** Last RoomMessage id the router has processed. */
    cursor: Schema.NullOr(Schema.String),
  }),
  placement: RosterPlacement,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type RoomState = typeof RoomState.Type;

/** rm_<ULID>. */
export const RoomMessageId = Schema.String.check(
  Schema.isPattern(/^rm_[0-9A-HJKMNP-TV-Z]{26}$/, { expected: 'a room message id like "rm_" + a 26-character ULID' }),
).pipe(
  Schema.brand("RoomMessageId"),
);
export type RoomMessageId = typeof RoomMessageId.Type;

export const RoomDeliveryStatus = Schema.Literals(["queued", "sent", "replied", "passed", "timeout", "stopped"]);
export type RoomDeliveryStatus = typeof RoomDeliveryStatus.Type;

/** One line of rooms/<slug>/log/YYYY-MM-DD.jsonl. The router is the only writer. */
export const RoomMessage = Schema.Struct({
  v: Schema.Literal(ROOM_MESSAGE_VERSION),
  id: RoomMessageId,
  room: RoomSlug,
  author: Principal,
  createdAt: IsoDateTime,
  text: Text(100_000),
  /** Resolved Bot slugs, never display names. */
  mentions: defaultArray(BotSlug, 32, Schema.isUnique()),
  causation: Schema.Struct({
    /** The owner message that started this exchange. */
    rootId: RoomMessageId,
    round: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    parentId: Schema.optional(RoomMessageId),
  }),
  source: Schema.optional(
    Schema.Union([
      Schema.Struct({ threadId: ThreadId, runId: Schema.optional(Schema.String) }),
      Schema.Struct({ bridge: BridgeRef, externalMessageId: Line(200) }),
    ]),
  ),
  delivery: defaultArray(Schema.Struct({ slug: BotSlug, status: RoomDeliveryStatus }), 32),
  /** Paths under rooms/<slug>/shared/. */
  attachments: defaultArray(RelativePath, 32),
});
export type RoomMessage = typeof RoomMessage.Type;

/** Reserved: a shareable team template (OpenClaw presets/team.json, OpenMausBot one-file teams). */
export const TeamSpec = Schema.Struct({
  teamVersion: Schema.Literal(TEAM_SPEC_VERSION),
  id: SpecId,
  version: SemVer,
  name: Line(80),
  /** Nested .openbot bundles, by path inside the team bundle. */
  bots: Schema.Array(Schema.Struct({ ref: SpecId, bundle: RelativePath })).check(Schema.isMaxLength(32)),
  rooms: Schema.Array(
    Schema.Struct({
      slug: RoomSlug,
      name: Line(80),
      lead: SpecId,
      members: Schema.Array(SpecId).check(Schema.isMinLength(1), Schema.isUnique()),
      policy: Schema.optional(RoomPolicy),
    }),
  ).check(Schema.isMaxLength(16)),
});
export type TeamSpec = typeof TeamSpec.Type;

export const decodeRoomSpec = Schema.decodeUnknownSync(RoomSpec);
export const decodeRoomState = Schema.decodeUnknownSync(RoomState);
export const decodeRoomMessage = Schema.decodeUnknownSync(RoomMessage);
export const encodeRoomMessage = Schema.encodeSync(RoomMessage);
