/**
 * BotState: this install's facts about a Bot (research 15 §2.9). Never exported; migrates
 * silently. Stored by the launcher outside the Bot folder (`<state>/bots-state/<slug>/state.json`
 * via the control API's `/v1/bots/:slug/state`), so the Bot's own agent can neither read nor
 * write its grants, audiences or placement. A `.openbots/state.json` found in a Bot folder is
 * never read (nothing in open-bots writes it, so only something else could have): the launcher
 * reports it as a problem.
 *
 * Never in BotState (each lives with its owner): OAuth tokens, API keys and other secrets
 * (Executor; T3's request_secret stays closed to Bots), transcripts (T3), webhook URLs and HMAC secrets
 * (the T3 scheduled task), the tool-call audit (`<state>/connectors/<bot>/audit.jsonl`, written
 * by the connectors adapter).
 */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { AppSlug, ConnectorToolName, toolsOfOwnApp } from "./botSpec.ts";
import { classifyBundlePath } from "./files.ts";
import { PERSONA_MAX, TAG_MAX } from "./limits.ts";
import {
  Audience,
  BotSlug,
  defaultArray,
  Id,
  Integrity,
  IsoDateTime,
  Line,
  relativePathProblem,
  RoomSlug,
  SemVer,
  SpecId,
  Text,
  ToolClass,
  uniqueBy,
} from "./primitives.ts";
import { EnvironmentId, ProjectId, ScheduledTaskId, ThreadId } from "./t3.ts";

export const BOT_STATE_VERSION = 1 as const;

export const BotUsage = Schema.Struct({
  windowStartedAt: IsoDateTime,
  runs: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  tokens: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
});
export type BotUsage = typeof BotUsage.Type;

export const RosterPlacement = Schema.Struct({
  /**
   * New values are one line of at most SECTION_MAX (bot-kit `placementIssue`, the launcher's
   * validator); decoding stays lenient so a longer one an older launcher stored still reads,
   * and the Edit form shortens it (B11).
   */
  section: Schema.NullOr(Schema.String),
  pinned: Schema.Boolean,
  hidden: Schema.Boolean,
  /**
   * The roster chip next to the name ("Kyoto, Nov", "SF infra role"): what the owner uses this
   * Bot for right now. Local, so it never travels; the portable role is BotSpec.label.
   */
  label: Schema.optional(Schema.NullOr(Line(TAG_MAX))),
});
export type RosterPlacement = typeof RosterPlacement.Type;

/** Sources whose install went through an install plan and the owner's consent. */
export const IMPORTED_SOURCES = ["file", "url", "git", "registry", "import"] as const;
const isImportedSource = (kind: string) => (IMPORTED_SOURCES as ReadonlyArray<string>).includes(kind);

export const InstallSource = Schema.Struct({
  /** authored: made here; template: a first-party template; the rest are imports. */
  kind: Schema.Literals(["authored", "template", ...IMPORTED_SOURCES]),
  uri: Schema.optional(Schema.String),
  commit: Schema.optional(Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/, { expected: "a full 40-character git commit id" }))),
});
export type InstallSource = typeof InstallSource.Type;

/** A template's revision number (bots/templateHistory.json): 1, 2, 3… */
export const TemplateRevisionNumber = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(10_000));

export const InstallSigner = Schema.Struct({
  kind: Schema.Literals(["ssh", "sigstore"]),
  /** e.g. "github:ana". */
  identity: Line(200),
  fingerprint: Line(200),
  verifiedAt: IsoDateTime,
});
export type InstallSigner = typeof InstallSigner.Type;

/**
 * How the Bot got here. `specId` + `version` let an update match "the same Bot" even when the
 * local slug differs. Imports also record what was consented to.
 */
export const InstallReceipt = Schema.Struct({
  source: InstallSource,
  specId: SpecId,
  version: SemVer,
  /** Digest of the canonical bot.json as installed (required for imports). */
  integrity: Schema.optional(Integrity),
  signer: Schema.optional(InstallSigner),
  /** The install plan the owner consented to (required for imports). */
  planDigest: Schema.optional(Integrity),
  consentedAt: Schema.optional(IsoDateTime),
  installedAt: IsoDateTime,
  /** Bot-relative path → digest as installed: the 3-way merge base for updates. */
  baseFiles: Schema.Record(Schema.String, Integrity).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  /**
   * A template Bot (`source.kind` "template"): the template's revision its soul, rules and routine
   * prompts came from, or were last updated to (bots/templateUpdate.ts, templateHistory.json).
   * Absent on Bots made before it was recorded: their revision is read off the texts, exact
   * matches only.
   */
  templateRevision: Schema.optional(TemplateRevisionNumber),
}).check(
  Schema.makeFilter(
    (receipt) => {
      if (!isImportedSource(receipt.source.kind)) return undefined;
      const issues: Array<Schema.FilterIssue> = (["integrity", "planDigest", "consentedAt"] as const)
        .filter((key) => receipt[key] === undefined)
        .map((key) => ({ path: [key], issue: `an imported Bot (${receipt.source.kind}) records its ${key}` }));
      // A git install is pinned to the commit that was reviewed, never to a moving branch.
      if (receipt.source.kind === "git" && receipt.source.commit === undefined) {
        issues.push({ path: ["source", "commit"], issue: "a Bot installed from git records the commit it was installed from" });
      }
      return issues;
    },
    { expected: "a complete install receipt" },
  ),
);
export type InstallReceipt = typeof InstallReceipt.Type;

export const BotTrust = Schema.Struct({
  origin: Schema.Literals(["authored", "imported"]),
  /** Set when the owner promotes an imported Bot (removes the "Imported" badge). */
  promotedAt: Schema.optional(IsoDateTime),
});
export type BotTrust = typeof BotTrust.Type;

/** A starter routine as applied: T3 owns enabled / next run. */
export const RoutineBinding = Schema.Struct({ scheduledTaskId: ScheduledTaskId });
export type RoutineBinding = typeof RoutineBinding.Type;

/** What the owner granted for one app; becomes the adapter's `--apps` entry. At most the spec's ceiling. */
export const ConnectorGrant = Schema.Struct({
  app: AppSlug,
  /** Pins one Executor account id. */
  account: Schema.optional(Schema.String),
  classes: Schema.Array(ToolClass).check(Schema.isMinLength(1), Schema.isUnique()),
  tools: Schema.optional(Schema.Array(ConnectorToolName).check(Schema.isUnique())),
  grantedAt: IsoDateTime,
}).check(toolsOfOwnApp);
export type ConnectorGrant = typeof ConnectorGrant.Type;

/**
 * Bot-relative memory path → audience. Keys are plain relative paths (no '..', hidden names).
 * USER.md, MEMORY.md, DREAMS.md and memory/** are always private: sharing from them is per
 * snippet ("Share with room" / "Remember privately"), never by relabelling the file
 * (research 15 §4.5). Unlisted files are private too.
 */
export const MemoryAudiences = Schema.Record(Schema.String, Audience).check(
  Schema.makeFilter(
    (audiences: Readonly<Record<string, Audience>>) =>
      Object.entries(audiences).flatMap(([path, audience]): Array<Schema.FilterIssue> => {
        const problem = relativePathProblem(path);
        if (problem !== undefined) return [{ path: [path], issue: problem }];
        if (classifyBundlePath(path) === "private-memory" && audience !== "private") {
          return [{ path: [path], issue: `"${path}" is always private; share snippets from it instead` }];
        }
        return [];
      }),
    { expected: "relative memory paths, with private memory kept private" },
  ),
);

/**
 * Where this Bot sent before, so a draft card can flag a first send (chat `knownDestinationId`:
 * 16 hex digits of the destination key's SHA-256). Hashes only: no address book in the state.
 */
export const KnownDestinationId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{16}$/, { expected: "16 lowercase hex digits" }));
/** chat `MAX_KNOWN_DESTINATIONS` (the launcher checks the same cap). */
export const MAX_KNOWN_DESTINATION_IDS = 500;

/** This Bot's membership in one room: its own member project and thread, never the home thread. */
export const BotRoomMembership = Schema.Struct({
  room: RoomSlug,
  memberProjectId: ProjectId,
  memberThreadId: Schema.NullOr(ThreadId),
});
export type BotRoomMembership = typeof BotRoomMembership.Type;

/** How a new Bot's chat opens (bot-kit `bots/intro.ts`). */
export const INTRO_STATUSES = ["pending", "sent", "skipped"] as const;

/**
 * How a new Bot's home chat opens. "pending": on OpenBots' own hello (`introHello`; no model turn,
 * nothing is ever sent for it). "skipped": empty (the owner turned the hello off at creation).
 * "sent": an intro turn T3 took, from Bots made before the hello (it may be restarted once cut
 * off). Absent on Bots made before any intro (and on duplicates and imports): no hello.
 */
export const BotIntro = Schema.Struct({
  status: Schema.Literals(INTRO_STATUSES),
  /** When it was sent or skipped. */
  at: Schema.optional(IsoDateTime),
  /** The intro's T3 message id, once sent. */
  messageId: Schema.optional(Line(128)),
  /**
   * The highest intro attempt whose ids were used (bots/intro.ts `introIds`): sent, or refused by
   * T3, which refuses that command id for good after. The next send takes the next attempt.
   */
  attempt: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(9999))),
});
export type BotIntro = typeof BotIntro.Type;

/** Where OpenBot's scripted first run is (bot-kit `bots/firstRun.ts`). */
/** What the owner said to an offer OpenBots made in a Bot's chat (bots/primary.ts): Not now, or Dismiss. */
export const OFFER_OUTCOMES = ["not-now", "dismissed"] as const;
export const MAX_OFFER_MARKS = 64;

/**
 * One offer the owner turned down (the primary Bot's Look ahead, later ones too), so the same offer
 * doesn't come back: `not-now` until the Bot is made primary again, `dismissed` for good.
 */
export const BotOfferMark = Schema.Struct({
  /** The offer's id ("look-ahead"). */
  offer: Id,
  outcome: Schema.Literals(OFFER_OUTCOMES),
  at: IsoDateTime,
});
export type BotOfferMark = typeof BotOfferMark.Type;

/** A Bot's chosen reading voice (BotState `voice`). */
export const BotVoiceChoice = Schema.Struct({ name: Line(200), lang: Line(35) });
export type BotVoiceChoice = typeof BotVoiceChoice.Type;

/** One model of a Bot's fallback list (bot-kit fallback `ModelRef`): an instance, a model, its effort options. */
export const BotFallbackModel = Schema.Struct({
  instanceId: Line(128),
  model: Line(200),
  options: Schema.optional(Schema.Array(Schema.Struct({ id: Line(64), value: Schema.Union([Line(64), Schema.Boolean]) })).check(Schema.isMaxLength(8))),
});
/**
 * The fallback models the owner picked for a Bot, in order (docs/design/fallback.md): 1 to 5,
 * distinct by instance and model. Absent: None, no fallback. bot-kit fallback decodes it leniently.
 */
export const BotFallbackSetting = Schema.Struct({
  kind: Schema.Literal("list"),
  models: Schema.Array(BotFallbackModel).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(5),
    uniqueBy((entry: typeof BotFallbackModel.Type) => `${entry.instanceId} ${entry.model}`, "model"),
  ),
});
export type BotFallbackSetting = typeof BotFallbackSetting.Type;

export const FIRST_RUN_STEPS = ["name", "bot-name", "done"] as const;
/** The longest `noticed` line kept (the launcher's check takes the same). */
export const FIRST_RUN_NOTICED_MAX = 400;

/**
 * OpenBot's first run (bots/firstRun.ts): OpenBots' own scripted rows (no model turn), a hello, what
 * the Bot sees on this install and a card of starter jobs. The steps keep the old name script's
 * spellings, which the launcher's check accepts: `name` = nothing shown yet, `bot-name` = the card
 * was shown, `done` = a job was picked or the owner wrote first (`skipped`); it never plays again.
 * `ownerName` and `botName` are only on installs that answered the old script. `noticed` is the
 * second bubble's words as they first showed, so a sent line never changes. Only on OpenBot.
 */
export const BotFirstRun = Schema.Struct({
  script: Schema.Literal("openbot"),
  step: Schema.Literals(FIRST_RUN_STEPS),
  /** The old script's answer to the owner's name. */
  ownerName: Schema.optional(Line(80)),
  /** The old script's answer to the Bot's name. */
  botName: Schema.optional(Line(80)),
  skipped: Schema.optional(Schema.Boolean),
  /** What the Bot said it saw on this install, word for word as it first showed (bots/firstRun.ts `keepFirstRunNoticed`). */
  noticed: Schema.optional(Line(FIRST_RUN_NOTICED_MAX)),
  /** When it finished. */
  at: Schema.optional(IsoDateTime),
});
export type BotFirstRun = typeof BotFirstRun.Type;

/** One routine as a template update found it (bots/templateUpdate.ts): its task's prompt and the spec's copy. */
export const TemplateUpdateRoutine = Schema.Struct({
  /** The T3 scheduled task (BotState.routines' binding when the update ran). */
  taskId: Line(128),
  /** The task's prompt before the update, byte for byte. */
  prompt: Text(8_000),
  /** bot.json's `starterRoutines` prompt before the update, when it had that routine. */
  spec: Schema.optional(Text(8_000)),
});
export type TemplateUpdateRoutine = typeof TemplateUpdateRoutine.Type;

/**
 * The last template update the owner applied (bots/templateUpdate.ts), kept for its Undo: what each
 * changed part held before (byte for byte) and the digest of what the update wrote, so Undo is only
 * offered while every part still holds what the update wrote. One at a time: a new update replaces
 * it, an Undo removes it. Only parts the update changed are listed.
 */
export const TemplateUpdateRecord = Schema.Struct({
  at: IsoDateTime,
  /** install.templateRevision before the update (null: not recorded then). */
  from: Schema.NullOr(TemplateRevisionNumber),
  to: TemplateRevisionNumber,
  previous: Schema.Struct({
    soul: Schema.optional(Text(PERSONA_MAX)),
    rules: Schema.optional(Text(PERSONA_MAX)),
    /** RoutineSpec.id → what the routine held before. */
    routines: Schema.optional(Schema.Record(Schema.String, TemplateUpdateRoutine)),
  }),
  applied: Schema.Struct({
    soul: Schema.optional(Integrity),
    rules: Schema.optional(Integrity),
    /** RoutineSpec.id → digest of the task's prompt as the update wrote it. */
    routines: Schema.optional(Schema.Record(Schema.String, Integrity)),
  }),
});
export type TemplateUpdateRecord = typeof TemplateUpdateRecord.Type;

/** Whether the Bot's Computer (its own browser) is on, and when that last changed (the launcher writes both). */
export const BotComputer = Schema.Struct({ enabled: Schema.Boolean, changedAt: Schema.optional(Schema.String) });
export type BotComputer = typeof BotComputer.Type;

const BotStateFields = Schema.Struct({
  stateVersion: Schema.Literal(BOT_STATE_VERSION),
  /** Local folder name; may differ from spec.id (uniqueSlug on collision). */
  slug: BotSlug,
  environmentId: EnvironmentId,
  projectId: ProjectId,
  /** Absolute path of the Bot folder on the T3 host. */
  workspaceRoot: Schema.String,
  /** The pinned home thread the Bot chat lives in. */
  homeThreadId: Schema.NullOr(ThreadId),
  /** Earlier home threads (oldest first); bot-web stitches them into one timeline. */
  previousThreadIds: defaultArray(ThreadId, 1_000),
  /**
   * Side chats bot-web made (docs/hld/side-chats.md), oldest first: the Bot's delete sweep takes
   * their T3 logs too (the launcher trusts thread ids from the stored state, never a request).
   */
  chatThreadIds: defaultArray(ThreadId, 1_000),
  placement: RosterPlacement,
  /**
   * The owner's primary Bot (the roster's star; bots/primary.ts): at most one at a time, it offers
   * a daily Look ahead.
   */
  primary: Schema.Boolean,
  providerInstanceId: Schema.NullOr(Schema.String),
  model: Schema.NullOr(Schema.String),
  install: InstallReceipt,
  trust: BotTrust,
  /** RoutineSpec.id → the T3 scheduled task created from it. */
  routines: Schema.Record(Schema.String, RoutineBinding).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  grants: defaultArray(
    ConnectorGrant,
    64,
    uniqueBy((grant: ConnectorGrant) => `${grant.app}\u0000${grant.account ?? ""}`, "app/account grant"),
  ),
  /** Bot-relative path → digest of each generated file (SOUL.md, CLAUDE.md, .mcp.json…), for drift detection. */
  generated: Schema.Record(Schema.String, Integrity).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  /** Audiences of memory files (see MemoryAudiences). The file list itself comes from the folder. */
  memory: Schema.Struct({ audiences: MemoryAudiences.pipe(Schema.withDecodingDefault(Effect.succeed({}))) }).pipe(
    Schema.withDecodingDefault(Effect.succeed({ audiences: {} })),
  ),
  rooms: defaultArray(
    BotRoomMembership,
    256,
    uniqueBy((membership: BotRoomMembership) => membership.room, "room"),
  ),
  usage: Schema.optional(BotUsage),
  /**
   * Optional, never defaulted: a state without it encodes without it, so a launcher that predates
   * the field keeps accepting every other write.
   */
  knownDestinations: Schema.optional(Schema.Array(KnownDestinationId).check(Schema.isMaxLength(MAX_KNOWN_DESTINATION_IDS), Schema.isUnique())),
  intro: Schema.optional(BotIntro),
  firstRun: Schema.optional(BotFirstRun),
  /**
   * The Bot's own browser (docs/hld/computer-use.md). The launcher owns it (`PUT
   * /v1/bots/:bot/computer`); a state write keeps the stored value. Optional, never defaulted:
   * absent means off, and a state without it encodes without it.
   */
  computer: Schema.optional(BotComputer),
  /**
   * Offers the owner turned down (bots/primary.ts). Optional, never defaulted, like
   * knownDestinations: a state without it encodes without it.
   */
  offers: Schema.optional(
    Schema.Array(BotOfferMark).check(
      Schema.isMaxLength(MAX_OFFER_MARKS),
      uniqueBy((mark: BotOfferMark) => mark.offer, "offer"),
    ),
  ),
  /**
   * The Bot's reading voice for Read aloud (bot-kit voice/voices.ts): a device voice's name and
   * language, as the browser names them. Voices differ per device; where this one is missing the
   * default voice reads. Optional, never defaulted (like offers): absent means the default voice.
   */
  voice: Schema.optional(BotVoiceChoice),
  /** The last template update, for its Undo (TemplateUpdateRecord). Optional, never defaulted. */
  templateUpdate: Schema.optional(TemplateUpdateRecord),
  /**
   * The fallback models the owner picked (BotFallbackSetting). Optional, never defaulted: absent
   * means None (off), and a state without it encodes without it.
   */
  fallback: Schema.optional(BotFallbackSetting),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});

export const BotState = BotStateFields.check(
  Schema.makeFilter(
    (state) =>
      isImportedSource(state.install.source.kind) && state.trust.origin !== "imported"
        ? { path: ["trust", "origin"], issue: `a Bot installed from a ${state.install.source.kind} is "imported" until promoted` }
        : undefined,
    { expected: "a consistent BotState" },
  ),
);
export type BotState = typeof BotState.Type;

export const decodeBotState = Schema.decodeUnknownSync(BotState);
export const encodeBotState = Schema.encodeSync(BotState);
