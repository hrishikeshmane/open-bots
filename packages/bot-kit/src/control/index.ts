/**
 * Client for the openbots launcher's control API (apps/openbots/src/control):
 * a loopback, bearer-protected helper for the writes bot-web cannot do over
 * T3 because they live outside project roots (the bots provider config dir,
 * connector allowlists, manifests and rules bundles, BotState, deleting a Bot
 * folder). Framework-agnostic: pass `fetch` on platforms without a global one.
 * Schema-free: BotState bodies are `unknown` here; decode them with
 * `@open-bots/bot-kit/domain` (decodeBotState).
 */
import { revealText } from "../bots/hidden.ts";
import { normalizeCodexApprovalCheck, normalizeCodexBotsInfo, normalizeCodexCallResult, normalizeCodexCallResults, type CodexApprovalCheckResult, type CodexBotsInfo, type CodexCallResult } from "./codexBots.ts";
import type { BrowserRequest, BrowserView, DeviceClaim, DeviceCode, DeviceRevoked, DeviceSelf, DeviceView, RemoteSetup, RemoteStatus } from "./devices.ts";
import type { BotLimitsPatch, BotLimitsResponse, LimitsOverview, LimitValues } from "../limits/index.ts";
import type { RoutineClockEntry } from "../routines/clock.ts";
import type { ProactiveView } from "../proactive/store.ts";
import { parsePermissions, type PermissionLevel, type PermissionsView } from "../permissions/index.ts";
import type { BotEvents, EventDelivery, EventDeliverySummary, EventRoutineInput, EventSources, SavedEventRoutine } from "../events/types.ts";
import type { FileArea, FileEntry } from "../files/index.ts";
import type { ImportLedger, ImportRun, ImportScan } from "../importer/types.ts";
import { normalizeHandoffRecords, type HandoffRecord } from "../handoffs/record.ts";
import { normalizeHandoffSettings, type HandoffSettings } from "../handoffs/policy.ts";
import { normalizeRoomLines, normalizeRoomView, type RoomLine, type RoomView } from "./rooms.ts";
import { normalizeChannelHeld, normalizeChannelMessages, normalizeChannelPairing, normalizeChannelPairingCode, normalizeChannelSessionResult, normalizeChannelsList, normalizeChannelView, type ChannelDisconnected, type ChannelHeldChoice, type ChannelPatch, type ChannelSurface, type ChannelTokens, type SlackManifest, type SlackProfile } from "./channels.ts";
import { normalizeClaudeSetup, type ClaudeSetupState } from "./claudeSetup.ts";
import { frameFromHeaders, normalizeBrowserInstall, normalizeComputerInfo, type ComputerBrowserInstall, type ComputerController, type ComputerFrame, type ComputerInfo, type ComputerOwnerInput } from "./computer.ts";
import type { ComputerStreamInput } from "@open-bots/t3-adapter/types";

export * from "./rooms.ts";

import type { NotificationsInfo, NotificationsSaved, PushConfigInput, PushTestResult, WebPushSubscribeInput, WebPushSubscriptionView } from "../notify/config.ts";

export type { NotificationsInfo, NotificationsSaved, PushConfigInput, PushTestResult, WebPushSubscribeInput, WebPushSubscriptionView } from "../notify/config.ts";

/** One of a Bot's Pages (GET /v1/bots/:bot/pages, launcher control/pages.mjs): the latest html_render page with this title. */
export interface PageEntry {
  /** T3's attachment id of the page. */
  readonly id: string;
  readonly title: string;
  /** The chat that rendered it. */
  readonly threadId: string;
  readonly updatedAt: string | null;
  /** How many pages with this title the Bot's newest chats hold. */
  readonly versions: number;
}

/** `GET /v1/handoffs?bot=` (bot-kit handoffs): the ledger's records for one Bot, or with `?open=1` every Bot's open ones, the settings, the install's zone. */
export interface HandoffList {
  readonly status: "ok" | "broken";
  readonly problem: string | null;
  readonly records: ReadonlyArray<HandoffRecord>;
  /** The chats the ledger names (security review B1: they outlive their records): every run in one is handoff-class. */
  readonly chats: ReadonlyArray<{ readonly threadId: string; readonly botId: string; readonly recordId: string }>;
  readonly settings: HandoffSettings;
  readonly timeZone: string | null;
}

export const CONTROL_API_VERSION = 1 as const;

export interface ControlHealth {
  readonly ok: true;
  /** The launcher's control API version (CONTROL_API_VERSION today); 0 when its answer has none. */
  readonly api: number;
  readonly launcher: string;
  readonly t3Version: string | null;
  readonly dev: boolean;
  /** When the supervisor last started T3 (ISO); null or absent when not known (older launchers). */
  readonly t3StartedAt?: string | null;
  /**
   * The launcher's last word as it stops: "restart" when `openbots restart` will start it again,
   * "stop" otherwise (ISO `at`); null while it runs, absent from older launchers.
   */
  readonly stopping?: { readonly for: "restart" | "stop"; readonly at: string } | null;
}

/** The server's links to other machines and guest sharing (`GET /v1/bots-provider` `pinnedOff`). */
export interface BotsPinnedOff {
  readonly on: ReadonlyArray<string>;
  readonly warning: string | null;
  /** When the launcher last turned one back off while it ran (ISO), in the last day; null: not in the last day. */
  readonly lastTurnedOffAt: string | null;
  readonly lastKeys: ReadonlyArray<string>;
  readonly turnedOffLastHour: number;
  /** Since when the launcher's pin keeps failing (ISO; the setting may still be on), else null. */
  readonly pinFailingSince: string | null;
}

/** The "bots" provider instance's CLAUDE_CONFIG_DIR, as the launcher manages it. */
export interface BotsProviderInfo {
  readonly instanceId: string;
  readonly configDir: string;
  readonly settingsPath: string;
  readonly settingsPresent: boolean;
  /**
   * A `.credentials.json` exists in the dir (presence only; never read). Not the login
   * state: an API key or inherited Bedrock also authenticate. Ask T3 (the adapter's
   * `bots.providerStatusAtom`), which is authoritative.
   */
  readonly credentialsFile: boolean;
  /** What the user runs once, then `/login` inside Claude, when T3 reports no login. */
  readonly loginCommand: string;
  /** Connector tools the launcher keeps on `permissions.ask` (merged with the user's own). */
  readonly managedAskRules: ReadonlyArray<string>;
  /**
   * The installed Bots' connector rules (recomputed on every ensure from their bundles): `ask`
   * for non-read tools, `allow` for read tools by exact name. Empty from an older launcher.
   */
  readonly connectorRules: {
    readonly bots: ReadonlyArray<string>;
    readonly ask: ReadonlyArray<string>;
    readonly allow: ReadonlyArray<string>;
    /** Bots whose acting grant is paused: Bash runs unsandboxed and there is no opt-in (they start without apps). */
    readonly suspended: ReadonlyArray<string>;
    /** Bots whose folder's .mcp.json entry is not the one the launcher installed (not pinned, does not start). */
    readonly mismatched: ReadonlyArray<string>;
    /** Imported Bots whose installed grant is above what their spec allows now (paused). */
    readonly aboveCap: ReadonlyArray<string>;
  };
  /** Whether connector grants may write, send or delete now. */
  readonly connectors: ConnectorSandboxPolicy;
  /**
   * The T3 guard (launcher t3Guard/): `ok` while Claude Bots may save routines, start helpers and
   * show Pages; `missing` otherwise, and from an older launcher, which has none.
   */
  readonly t3Guard?: "ok" | "missing";
  readonly options: BotsProviderOptions;
  /** Can Claude's Bash sandbox run on this host (Linux: bwrap and socat on PATH)? */
  readonly sandbox: {
    readonly available: boolean;
    readonly missing: ReadonlyArray<string>;
    readonly required: boolean;
    /** False when the launcher sent no `sandbox` (an older openbots): availability is then unknown. */
    readonly reported: boolean;
    /** The launcher's own bwrap/socat dir when it is first on the Bots' PATH (FOUNDATION.md §5a), else null. */
    readonly toolsBin?: string | null;
    /** What works but should change (a bwrap older than 0.12.0, CVE-2026-87766); empty from an older launcher. */
    readonly warnings?: ReadonlyArray<string>;
    /**
     * The one step that makes the sandbox work on the computer, when AppArmor's user-namespace rule
     * (Ubuntu 23.10+) is what stops it: a command the person runs with sudo, its undo, and why.
     * Null otherwise, and from an older launcher.
     */
    readonly fix?: SandboxFix | null;
  };
  /**
   * The bots T3 instance's launcher-managed variables: `PATH`, built by the launcher (its checked
   * sandbox tools, root-owned system dirs, node's and claude's dirs only). Pass them to the
   * adapter's `ensureProviderInstance`.
   */
  readonly providerEnvironment: ReadonlyArray<{ readonly name: string; readonly value: string }>;
  /**
   * A dev launcher's `--with-claude`: false when it keeps the bots instance off (Bots on the fake
   * agent), so Set up registers the instance off instead of turning real Claude on; null in prod or
   * from an older launcher. Always set by `normalizeBotsProviderInfo`.
   */
  readonly devWithClaude?: boolean | null;
  /** A dev launcher's QA instances whose cards get "Always allow" offers too (dock-e2e); empty otherwise. */
  readonly devRuleOfferInstances?: ReadonlyArray<string>;
  /** A dev launcher's QA instances that get Tidy up too (fresh-start-e2e); empty otherwise. */
  readonly devCompactInstances?: ReadonlyArray<string>;
  /** The Bots sign in through inherited Amazon Bedrock (`CLAUDE_CODE_USE_BEDROCK`); false or absent otherwise. */
  readonly bedrock?: boolean;
  /**
   * Whether every Bot's temp dir (task outputs, shell home) is denied to every other Bot's shell, as
   * of the last ensure: `notDenied` > 0 when there are more than `cap` and some stay readable. Always
   * set by `normalizeBotsProviderInfo` (an older launcher: 0).
   */
  readonly tempIsolation?: { readonly cap: number; readonly notDenied: number };
  /** Bots whose saved approval rules answer nothing right now, and why (a broken store, an altered audit). */
  readonly savedRules?: { readonly broken: ReadonlyArray<{ readonly botId: string; readonly reason: string }> };
  /** MCP servers: always allowed plus opted in; denied (seen or known-seeded); removed by the last ensure. */
  readonly mcpServers: {
    /** What settings.json allowlists (Claude refuses every other server): t3-code, connectors, the opt-ins. */
    readonly allowed: ReadonlyArray<string>;
    /** Names denied on top (learned, or known to be injected: `$OPEN_BOTS_DENY_MCP`). */
    readonly denied: ReadonlyArray<string>;
    /** Servers the last ensure stripped from the dir's .claude.json. */
    readonly removedLastEnsure: ReadonlyArray<string>;
    /** Where the host configures servers Bots would otherwise inherit (e.g. ~/.mcp.json), as of the last ensure. */
    readonly configuredElsewhere: ReadonlyArray<McpConfiguredSource>;
    /** Bot-folder settings that widen the allowlist, and parent-folder files that define an allowed name (`shadowsAllowed`). */
    readonly widening: ReadonlyArray<McpWidening>;
    /** Servers a Bot session got despite the policy (transcript audit): should stay empty. Denied from the next session on. */
    readonly unexpected: ReadonlyArray<McpUnexpectedServer>;
    /** Denied names that cannot be `mcp__` permission rules (they contain `__`): denied by name only. */
    readonly unsafeNames: ReadonlyArray<string>;
    /**
     * `serverCommand` pins: with any Bot's connectors installed, Claude starts a stdio server only
     * when its exact command line is one of these (each installed Bot's `connectors`, opted-in ones).
     */
    readonly pinned: ReadonlyArray<ReadonlyArray<string>>;
    /** `serverUrl` pins (same condition): T3's own `t3-code` endpoint and opted-in remote servers. */
    readonly pinnedUrls: ReadonlyArray<string>;
    /** When the last ensure audited the transcripts, if ever. */
    readonly auditedAt: string | null;
  };
  /**
   * Where T3 runs its own text generation (thread titles, title regeneration, git texts): the
   * launcher pins it to the bots instance. Always set by `normalizeBotsProviderInfo` (an older
   * launcher: everything null).
   */
  readonly textGeneration?: BotsTextGeneration;
  /**
   * The models that resolve for Bots on this host (`restricted`: only `available`; Claude replaces
   * any other with its own default, silently). Always set by `normalizeBotsProviderInfo` (an older
   * launcher: unrestricted).
   */
  readonly models?: BotsModels;
  /**
   * The Bots' browser (the "computer"): `allowed: false` while the preview tools are denied (MVP).
   * Always set by `normalizeBotsProviderInfo` (an older launcher: allowed, nothing known about T3).
   */
  readonly agentBrowser?: BotsAgentBrowser;
  /**
   * T3's linked environments and guest sharing, which the launcher keeps off: `on` names any that are on; when its
   * supervisor last turned one back off (the last day: `lastTurnedOffAt`, `lastKeys`) and how often in the last hour
   * (an older launcher sends none of it).
   */
  readonly pinnedOff?: BotsPinnedOff;
  /**
   * T3's built-in `codex` and `claudeAgent` instances, which the launcher keeps off and on empty homes
   * of their own (never the user's ~/.codex or ~/.claude). Always set by `normalizeBotsProviderInfo`
   * (an older launcher: nothing known).
   */
  readonly builtInInstances?: BotsBuiltInInstances;
  /**
   * The `$HOME` OpenBots' T3 and every Bot session run with: `dedicated` (`<state>/home`), or the
   * user's own (macOS by default). Always set by `normalizeBotsProviderInfo` (an older launcher:
   * `{ path: null, dedicated: null }`, not known).
   */
  readonly serverHome?: { readonly path: string | null; readonly dedicated: boolean | null };
  /** Top-level keys in the dir's settings.json the launcher does not manage (e.g. a wrapper's statusLine). */
  readonly unmanagedSettingsKeys: ReadonlyArray<string>;
  /** Unmanaged keys whose shape the launcher cannot check: one invalid value there voids the whole file for Claude. */
  readonly unvalidatedSettingsKeys: ReadonlyArray<string>;
  /** What the last ensure could not do cleanly (reset state, rewritten settings, dropped keys…), as sentences. */
  readonly problems: ReadonlyArray<string>;
  /** Preserved settings keys an ensure dropped because Claude would void the file over them. Permanent: restore by hand. Last 20. */
  readonly droppedSettings: ReadonlyArray<DroppedSetting>;
}

/** One of T3's built-in instances (`codex`, `claudeAgent`) as OpenBots' T3 settings have it. */
export interface BotsBuiltInInstance {
  readonly instanceId: string;
  /** T3 runs it (no entry counts: T3 runs both by default), probing its home. */
  readonly enabled: boolean;
  /** Its settings have an entry for it. */
  readonly configured: boolean;
  /** It points at the launcher's empty home for it, not the user's ~/.codex or ~/.claude. */
  readonly isolated: boolean;
}

/** T3's built-in instances in OpenBots' T3: off, isolated, and the projects that turn one back on. */
export interface BotsBuiltInInstances {
  readonly instances: ReadonlyArray<BotsBuiltInInstance>;
  readonly projectOverrides: ReadonlyArray<{ readonly projectId: string; readonly instanceId: string }>;
  readonly warning: string | null;
}

/** Whether Bots may drive T3's preview browser, and what T3's own setting says. */
export interface BotsAgentBrowser {
  readonly allowed: boolean;
  /** T3's `enableAgentBrowserAccess` (null: no settings file yet). */
  readonly t3Enabled: boolean | null;
  /** Projects whose own override turns T3's agent browser access back on. */
  readonly projectOverrides: ReadonlyArray<string>;
  readonly warning: string | null;
}

/** Which model slugs the bots instance can really run here (the host's Bedrock `modelOverrides`). */
export interface BotsModels {
  readonly restricted: boolean;
  /** T3 model slugs (as in `modelOverrides`, e.g. "claude-sonnet-5-5", "claude-opus-5-5[1m]"); empty when unrestricted. */
  readonly available: ReadonlyArray<string>;
  readonly source: string | null;
  /**
   * The host's own default Haiku (ANTHROPIC_DEFAULT_HAIKU_MODEL, as a listed slug), or null: T3's
   * titles run on it, and a model switch prefers it after a model that ran here (FI-02).
   */
  readonly hostHaiku?: string | null;
}

const TEXT_GENERATION_REASONS: ReadonlySet<TextGenerationReason> = new Set(["unhardened", "missing", "disabled", "falls-back", "unresolved", "project-overrides"]);

/** What a text-generation warning is about (readiness titles it by this). */
export type TextGenerationReason = "unhardened" | "missing" | "disabled" | "falls-back" | "unresolved" | "project-overrides";

/** T3's text generation as the launcher reads it from T3's settings.json (null: no file yet). */
export interface BotsTextGeneration {
  readonly instanceId: string | null;
  readonly model: string | null;
  /** The selection is a bots instance (null: unknown). */
  readonly botsInstance: boolean | null;
  /** Exactly the launcher's pin. */
  readonly pinned: boolean;
  /** Projects whose own override moves it to another instance. */
  readonly projectOverrides: ReadonlyArray<{ readonly projectId: string; readonly instanceId: string }>;
  /** Bot text could reach an instance OpenBots does not harden: the sentence to show. */
  readonly warning: string | null;
  /** What `warning` is about; null without one (or from an older launcher). */
  readonly reason?: TextGenerationReason | null;
}

/**
 * The line every surface that offers an acting grant without the sandbox shows (the launcher
 * sends the same text; this is the fallback for an older one).
 */
/** The launcher's one step for a sandbox AppArmor blocks (sandbox.mjs sandboxFix). */
export interface SandboxFix {
  readonly id: "apparmor";
  /** Run once by the person, on the computer, with sudo (OpenBots never runs sudo). */
  readonly command: string;
  readonly undo: string;
  readonly why: string;
}

/** A SandboxFix from the launcher's answer, or null for anything else (an older launcher sends none). */
export function sandboxFixOf(value: unknown): SandboxFix | null {
  if (value === null || typeof value !== "object") return null;
  const fix = value as Record<string, unknown>;
  if (fix.id !== "apparmor" || typeof fix.command !== "string" || !/^sudo sh \S/.test(fix.command) || /[\n\r]/.test(fix.command)) return null;
  return { id: "apparmor", command: fix.command, undo: typeof fix.undo === "string" ? fix.undo : "", why: typeof fix.why === "string" ? fix.why : "" };
}

export const UNSANDBOXED_CONNECTORS_WARNING = "Without the sandbox, approving any shell command can give this Bot full access to every connected app.";

/**
 * Connector grants that write, send or delete need Bash in a required, available sandbox, or the
 * explicit `unsandboxedConnectors` opt-in (set with `confirm`). Read-only grants always work.
 */
export interface ConnectorSandboxPolicy {
  readonly nonReadAllowed: boolean;
  readonly sandboxed: boolean;
  readonly unsandboxedOptIn: boolean;
  /**
   * bwrap and socat are on the server host, and whether the sandbox is required: available but
   * not required means the remedy is "require it again", not "install them". Absent from an
   * older launcher.
   */
  readonly available?: boolean;
  readonly required?: boolean;
  /**
   * Bots settings keys that run commands outside the sandbox (`sandbox.excludedCommands`,
   * `…allowUnixSockets`, `…allowAllUnixSockets`, `sandbox.enableWeakerNestedSandbox`): with any,
   * the sandbox does not count as on for connectors. The remedy is removing them.
   */
  readonly escapes?: ReadonlyArray<string>;
  readonly warning: string;
  /** The `confirm` value the opt-in needs (`setBotsProviderOptions({ unsandboxedConnectors: true, confirm })`). */
  readonly confirm: string;
}

/** A file that configures MCP servers where Bot sessions would pick them up. */
export interface McpConfiguredSource {
  readonly file: string;
  /** "ancestor" (a parent folder's .mcp.json), "bot" (a Bot folder's .mcp.json) or "bot-settings" today. */
  readonly scope: string;
  readonly servers: ReadonlyArray<string>;
  /** Allowed names this file defines too: they cannot be denied by name (see `widening` `shadowsAllowed`). */
  readonly allowedNames?: ReadonlyArray<string>;
}

/**
 * A settings file that widens what Bots may connect to. `keys`: "allowedMcpServers" (adds names),
 * "allowedMcpServers (command/url)" (entries a name deny cannot cover), "enableAllProjectMcpServers",
 * or "shadowsAllowed" (a parent folder's .mcp.json defines an allowed name such as `connectors`, which
 * Claude would start in every Bot folder without its own .mcp.json).
 */
export interface McpWidening {
  readonly file: string;
  readonly keys: ReadonlyArray<string>;
  readonly names?: ReadonlyArray<string>;
}

/** One MCP server a Bot session's transcript shows it got despite the policy. */
export interface McpUnexpectedServer {
  readonly name: string;
  /** Transcript path relative to the bots dir's `projects/`. */
  readonly session: string;
  /** What the transcript showed: "instructions", "tools", "pending", "needs-auth", "failed"… */
  readonly signals: ReadonlyArray<string>;
  readonly at: string;
}

export interface DroppedSetting {
  readonly key: string;
  /** The shape Claude requires, e.g. "an object with a string command". */
  readonly expected: string;
  readonly at: string;
}

/** Letters, digits, `_` and `-`: the only MCP server names Claude's allowlist accepts (and the options endpoint). */
export const MCP_SERVER_NAME = /^[A-Za-z0-9_-]{1,64}$/;

const strings = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
const records = (value: unknown): ReadonlyArray<Record<string, unknown>> =>
  Array.isArray(value) ? value.filter((entry): entry is Record<string, unknown> => entry !== null && typeof entry === "object" && !Array.isArray(entry)) : [];
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const text = (value: unknown, fallback = ""): string => (typeof value === "string" ? value : fallback);

/**
 * `GET /v1/health` decoded: every client reads it first and on every reconnect, so a launcher one
 * version off (a phone, a second computer, a window left open across an update) or anything else
 * answering on the port gives fields of the right types, never a shape the UI trips over. A field
 * of the wrong type reads as absent; `stopping` is kept only whole.
 */
export function normalizeControlHealth(raw: unknown): ControlHealth {
  const health = record(raw);
  const stopping = record(health.stopping);
  const startedAt = typeof health.t3StartedAt === "string" && !Number.isNaN(Date.parse(health.t3StartedAt)) ? health.t3StartedAt : null;
  return {
    ok: true,
    api: typeof health.api === "number" && Number.isInteger(health.api) ? health.api : 0,
    launcher: text(health.launcher),
    t3Version: typeof health.t3Version === "string" ? health.t3Version : null,
    dev: health.dev === true,
    t3StartedAt: startedAt,
    stopping: (stopping.for === "restart" || stopping.for === "stop") && typeof stopping.at === "string" ? { for: stopping.for, at: stopping.at } : null,
  };
}

/** `GET`/`PUT /v1/owner`: the owner's name, null when none is set (or the answer has no string). */
function ownerResult(result: ControlResult<unknown>): ControlResult<{ readonly name: string | null; readonly openBotMade: boolean }> {
  if (!result.ok) return result;
  const { name, openBotMade } = record(result.value);
  return { ok: true, value: { name: typeof name === "string" && name.trim() !== "" ? name : null, openBotMade: openBotMade === true } };
}

/** `GET /v1/handoffs` as a `HandoffList` (a malformed record is dropped; anything but "ok" is broken); its stream topic reads the same. */
export function handoffList(result: ControlResult<unknown>): ControlResult<HandoffList> {
  if (!result.ok) return result;
  const value = record(result.value);
  return {
    ok: true,
    value: {
      status: value.status === "ok" ? "ok" : "broken",
      problem: typeof value.problem === "string" ? value.problem : null,
      records: normalizeHandoffRecords(value.records),
      chats: (Array.isArray(value.chats) ? value.chats : []).flatMap((chat: unknown) => {
        const entry = record(chat);
        return typeof entry.threadId === "string" && typeof entry.botId === "string" && typeof entry.recordId === "string" ? [{ threadId: entry.threadId, botId: entry.botId, recordId: entry.recordId }] : [];
      }),
      settings: normalizeHandoffSettings(value.settings),
      timeZone: typeof value.timeZone === "string" ? value.timeZone : null,
    },
  };
}

/** `GET /v1/handoffs/settings` (and its stream topic) as the settings. */
export function handoffSettingsOf(result: ControlResult<unknown>): ControlResult<HandoffSettings> {
  return result.ok ? { ok: true, value: normalizeHandoffSettings(record(result.value).settings) } : result;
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

/**
 * The launcher's answer as a complete `BotsProviderInfo`: every list present (empty when an
 * older launcher does not send it), wrong-typed entries dropped. The control client applies it
 * to every bots-provider response, so UI code can read the fields without guards.
 */
export function normalizeBotsProviderInfo(raw: unknown): BotsProviderInfo {
  const info = record(raw);
  const options = record(info.options);
  const sandbox = record(info.sandbox);
  const mcp = record(info.mcpServers);
  const connectors = record(info.connectors);
  const sandboxed = connectors.sandboxed === true || (connectors.sandboxed === undefined && sandbox.available === true && options.sandbox !== "optional");
  const optIn = connectors.unsandboxedOptIn === true || options.unsandboxedConnectors === true;
  return {
    instanceId: text(info.instanceId, "claude-bots"),
    configDir: text(info.configDir),
    settingsPath: text(info.settingsPath),
    settingsPresent: info.settingsPresent === true,
    credentialsFile: info.credentialsFile === true,
    loginCommand: text(info.loginCommand),
    managedAskRules: strings(info.managedAskRules),
    connectorRules: {
      bots: strings(record(info.connectorRules).bots),
      ask: strings(record(info.connectorRules).ask),
      allow: strings(record(info.connectorRules).allow),
      suspended: strings(record(info.connectorRules).suspended),
      mismatched: strings(record(info.connectorRules).mismatched),
      aboveCap: strings(record(info.connectorRules).aboveCap),
    },
    connectors: {
      // An older launcher sends no policy: derive it the same way (fail closed without a sandbox).
      nonReadAllowed: typeof connectors.nonReadAllowed === "boolean" ? connectors.nonReadAllowed : sandboxed || optIn,
      sandboxed,
      unsandboxedOptIn: optIn,
      available: typeof connectors.available === "boolean" ? connectors.available : sandbox.available === true,
      required: typeof connectors.required === "boolean" ? connectors.required : options.sandbox !== "optional",
      escapes: strings(connectors.escapes),
      warning: text(connectors.warning, UNSANDBOXED_CONNECTORS_WARNING),
      confirm: text(connectors.confirm),
    },
    options: {
      version: 1,
      sandbox: options.sandbox === "optional" ? "optional" : "required",
      userMcpServers: strings(options.userMcpServers),
      unsandboxedConnectors: options.unsandboxedConnectors === true,
    },
    sandbox: {
      available: sandbox.available === true,
      missing: strings(sandbox.missing),
      required: typeof sandbox.required === "boolean" ? sandbox.required : options.sandbox !== "optional",
      reported: typeof sandbox.available === "boolean",
      toolsBin: typeof sandbox.toolsBin === "string" ? sandbox.toolsBin : null,
      warnings: strings(sandbox.warnings),
      fix: sandboxFixOf(sandbox.fix),
    },
    providerEnvironment: records(info.providerEnvironment)
      .filter((entry) => typeof entry.name === "string" && typeof entry.value === "string")
      .map((entry) => ({ name: text(entry.name), value: text(entry.value) })),
    devWithClaude: typeof info.devWithClaude === "boolean" ? info.devWithClaude : null,
    devRuleOfferInstances: (Array.isArray(info.devRuleOfferInstances) ? info.devRuleOfferInstances : []).filter((entry): entry is string => typeof entry === "string"),
    devCompactInstances: (Array.isArray(info.devCompactInstances) ? info.devCompactInstances : []).filter((entry): entry is string => typeof entry === "string"),
    bedrock: info.bedrock === true,
    t3Guard: info.t3Guard === "ok" ? "ok" : "missing",
    savedRules: {
      broken: records(record(info.savedRules).broken)
        .filter((entry) => typeof entry.botId === "string" && typeof entry.reason === "string")
        .map((entry) => ({ botId: text(entry.botId), reason: text(entry.reason) })),
    },
    tempIsolation: (() => {
      const temp = record(info.tempIsolation);
      const count = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0);
      return { cap: count(temp.cap), notDenied: count(temp.notDenied) };
    })(),
    mcpServers: {
      allowed: strings(mcp.allowed),
      denied: strings(mcp.denied),
      removedLastEnsure: strings(mcp.removedLastEnsure),
      configuredElsewhere: records(mcp.configuredElsewhere).map((source) => ({
        file: text(source.file),
        scope: text(source.scope),
        servers: strings(source.servers),
        ...(Array.isArray(source.allowedNames) ? { allowedNames: strings(source.allowedNames) } : {}),
      })),
      widening: records(mcp.widening).map((entry) => ({
        file: text(entry.file),
        keys: strings(entry.keys),
        ...(Array.isArray(entry.names) ? { names: strings(entry.names) } : {}),
      })),
      unexpected: records(mcp.unexpected)
        .filter((entry) => typeof entry.name === "string")
        .map((entry) => ({ name: text(entry.name), session: text(entry.session), signals: strings(entry.signals), at: text(entry.at) })),
      unsafeNames: strings(mcp.unsafeNames),
      pinned: (Array.isArray(mcp.pinned) ? mcp.pinned : []).filter((command): command is unknown[] => Array.isArray(command)).map(strings).filter((command) => command.length > 0),
      pinnedUrls: strings(mcp.pinnedUrls),
      auditedAt: typeof mcp.auditedAt === "string" ? mcp.auditedAt : null,
    },
    textGeneration: (() => {
      const generation = record(info.textGeneration);
      return {
        instanceId: typeof generation.instanceId === "string" ? generation.instanceId : null,
        model: typeof generation.model === "string" ? generation.model : null,
        botsInstance: typeof generation.botsInstance === "boolean" ? generation.botsInstance : null,
        pinned: generation.pinned === true,
        projectOverrides: records(generation.projectOverrides)
          .filter((entry) => typeof entry.projectId === "string" && typeof entry.instanceId === "string")
          .map((entry) => ({ projectId: text(entry.projectId), instanceId: text(entry.instanceId) })),
        warning: typeof generation.warning === "string" && generation.warning !== "" ? generation.warning : null,
        reason: TEXT_GENERATION_REASONS.has(generation.reason as TextGenerationReason) ? (generation.reason as TextGenerationReason) : null,
      };
    })(),
    models: (() => {
      const models = record(info.models);
      const available = strings(models.available);
      // Restricted with nothing listed would hide every model: treat it as unknown (unrestricted).
      const hostHaiku = typeof models.hostHaiku === "string" && models.hostHaiku !== "" ? models.hostHaiku : null;
      return models.restricted === true && available.length > 0
        ? { restricted: true, available, source: typeof models.source === "string" ? models.source : null, hostHaiku: hostHaiku !== null && available.includes(hostHaiku) ? hostHaiku : null }
        : { restricted: false, available: [], source: null, hostHaiku };
    })(),
    agentBrowser: (() => {
      const browser = record(info.agentBrowser);
      return {
        allowed: typeof browser.allowed === "boolean" ? browser.allowed : true,
        t3Enabled: typeof browser.t3Enabled === "boolean" ? browser.t3Enabled : null,
        projectOverrides: strings(browser.projectOverrides),
        warning: typeof browser.warning === "string" && browser.warning !== "" ? browser.warning : null,
      };
    })(),
    pinnedOff: (() => {
      const pinned = record(info.pinnedOff);
      const last = typeof pinned.lastTurnedOffAt === "string" && Number.isFinite(Date.parse(pinned.lastTurnedOffAt)) ? pinned.lastTurnedOffAt : null;
      return {
        on: strings(pinned.on),
        warning: typeof pinned.warning === "string" && pinned.warning !== "" ? pinned.warning : null,
        lastTurnedOffAt: last,
        lastKeys: last === null ? [] : strings(pinned.lastKeys),
        turnedOffLastHour: typeof pinned.turnedOffLastHour === "number" && Number.isInteger(pinned.turnedOffLastHour) && pinned.turnedOffLastHour > 0 ? pinned.turnedOffLastHour : 0,
        pinFailingSince: typeof pinned.pinFailingSince === "string" && Number.isFinite(Date.parse(pinned.pinFailingSince)) ? pinned.pinFailingSince : null,
      };
    })(),
    serverHome: (() => {
      const home = record(info.serverHome);
      return { path: typeof home.path === "string" && home.path !== "" ? home.path : null, dedicated: typeof home.dedicated === "boolean" ? home.dedicated : null };
    })(),
    builtInInstances: (() => {
      const builtIns = record(info.builtInInstances);
      return {
        instances: records(builtIns.instances)
          .filter((entry) => typeof entry.instanceId === "string")
          .map((entry) => ({ instanceId: text(entry.instanceId), enabled: entry.enabled === true, configured: entry.configured === true, isolated: entry.isolated === true })),
        projectOverrides: records(builtIns.projectOverrides)
          .filter((entry) => typeof entry.projectId === "string" && typeof entry.instanceId === "string")
          .map((entry) => ({ projectId: text(entry.projectId), instanceId: text(entry.instanceId) })),
        warning: typeof builtIns.warning === "string" && builtIns.warning !== "" ? builtIns.warning : null,
      };
    })(),
    unmanagedSettingsKeys: strings(info.unmanagedSettingsKeys),
    unvalidatedSettingsKeys: strings(info.unvalidatedSettingsKeys),
    problems: strings(info.problems),
    droppedSettings: records(info.droppedSettings)
      .filter((entry) => typeof entry.key === "string")
      .map((entry) => ({ key: text(entry.key), expected: text(entry.expected), at: text(entry.at) })),
  };
}

/**
 * Super-user choices. `sandbox: "optional"` lets Bots run where the sandbox cannot (Bash then
 * runs unsandboxed: show a warning). `userMcpServers` opts user-scope MCP servers back in.
 */
export interface BotsProviderOptions {
  readonly version: 1;
  readonly sandbox: "required" | "optional";
  readonly userMcpServers: ReadonlyArray<string>;
  /**
   * Connector grants may write, send or delete while Bash runs unsandboxed. Turning it on needs
   * `confirm` (ConnectorSandboxPolicy.confirm) in the same request; off needs nothing.
   */
  readonly unsandboxedConnectors: boolean;
}

export type ToolClassName = "read" | "write" | "outbound" | "destructive" | "financial";

/** A Bot's connector apps; mirrors connectors-mcp `--apps` (`slug[@account]:classes`). */
export interface ConnectorAllowlist {
  readonly version: 1;
  readonly apps: ReadonlyArray<{
    readonly slug: string;
    readonly account?: string;
    readonly classes: ReadonlyArray<ToolClassName>;
    /** Executor tool names (`CatalogTool.appTool`) turned off for this Bot: never listed to it. */
    readonly off?: ReadonlyArray<string>;
  }>;
}

// ---------------------------------------------------------------- Executor (GET /v1/executor…)

export type ExecutorMode = "managed" | "external" | "fake";

/** `GET /v1/executor`: never the key, only whether its file is sound and denied to Bots. */
export interface ExecutorStatus {
  readonly configured: boolean;
  /** Not set up because the owner turned apps off (`openbots executor off`, `setup --no-apps`); absent on an older launcher. Apps are on otherwise. */
  readonly off?: boolean;
  readonly mode: ExecutorMode | null;
  readonly url: string | null;
  /** The pinned Executor release (managed mode). */
  readonly version: string | null;
  readonly reachable: boolean;
  readonly error: string | null;
  readonly keyFile: { readonly path: string; readonly ok: boolean; readonly problem: string | null } | null;
  readonly dataDir: string | null;
  /** The bots settings deny Bots the key file and data dir (Read and Edit, every spelling). */
  readonly protection: { readonly ok: boolean; readonly uncovered: ReadonlyArray<string>; readonly settings: string | null } | null;
  /** Managed mode: the sidecar the launcher supervises. */
  readonly sidecar: {
    readonly running: boolean;
    readonly pid: number | null;
    readonly restarts: number;
    /** Exits in a row, each right after it started (it keeps crashing); `gaveUp`: the sidecar stopped restarting it. */
    readonly quickFailures?: number;
    readonly gaveUp?: boolean;
    readonly lastExit?: { readonly code: number | null; readonly signal: string | null; readonly at: string } | null;
    readonly log: string;
    /** Where Executor keeps its keys: `file` (keys.json), `env` (a legacy data dir, with a problem), `new`. */
    readonly keys?: { readonly storage: "file" | "env" | "new" | null; readonly problem: string | null } | null;
  } | null;
  /** connectors-mcp check-host (Codex next to the vault, a readable keys.json…), ok ones left out. */
  readonly findings: ReadonlyArray<{ readonly id: string; readonly level: "info" | "warn"; readonly message: string }>;
  readonly problems: ReadonlyArray<string>;
  /**
   * Why this computer can't run a managed Executor ("Connected apps need a newer system (glibc
   * 2.35+); this machine has glibc 2.26"), or null; absent on an older launcher. Connect apps
   * shows "Use another computer" instead.
   */
  readonly hostProblem?: string | null;
  /** A managed Executor on OpenBots' own system libraries (an old glibc): the one line to show. */
  readonly compat?: { readonly glibc: string; readonly line: string } | null;
  /** Getting apps ready this launcher run: as it starts (apps are on by default), or after `POST /v1/executor/turn-on`; absent on an older launcher. */
  readonly turnOn?: ExecutorTurnOn;
  /**
   * Apps held back from every Bot: Executor made one under a slug a Bot's grant names and OpenBots
   * couldn't remove it. Until the owner removes it in Executor, that slug reaches no Bot.
   */
  readonly heldApps?: ReadonlyArray<{ readonly slug: string; readonly appId: string; readonly name: string; readonly at: string | null }>;
}

/** Getting apps ready, as the launcher runs it: in the background, one at a time. */
export interface ExecutorTurnOn {
  readonly state: "idle" | "starting" | "on" | "failed";
  readonly error: string | null;
  readonly at: string | null;
  /** How far setting up is (0-100) while `starting`: the pinned release's download is most of it. */
  readonly progress?: number | null;
  /**
   * Why it failed: `host` (this computer can't run apps), `install` (the download or its check),
   * `start`, `port` (another program on this computer uses the apps' port; `error` names it).
   */
  readonly reason?: "host" | "install" | "start" | "port" | null;
}

/** Apps on another computer (`POST /v1/executor/remote`): not built yet, so `coming_soon`. */
export interface RemoteExecutorResult {
  readonly state: "coming_soon";
  readonly host: string;
  readonly message: string;
}

/** An app's icon: OpenBots' own icon route (`/v1/executor/icons/<file>`, read with the bearer) or an installed app's `data:` image. */
export interface AppIcon {
  readonly url: string;
  readonly theme: "light" | "dark" | null;
}

/** One app Executor's own catalog offers (`GET /v1/executor/available`). */
export interface AvailableAppEntry {
  readonly id: string;
  readonly package: string;
  readonly name: string;
  readonly description: string;
  /** The feed's free-text category ("email", "developer tools"); bot-kit `appGroup` maps it to a chip. */
  readonly category: string | null;
  /** Its place in the feed: the first 45 are hand-picked (research 22 §3). */
  readonly rank?: number;
  readonly auth: ReadonlyArray<{ readonly method?: string; readonly kind: "oauth2" | "secrets"; readonly label: string | null }>;
  readonly icons?: ReadonlyArray<AppIcon>;
  /** Executor has an app made from it already. */
  readonly added: boolean;
}

export interface AvailableApps {
  readonly version: 1;
  readonly configured: boolean;
  readonly mode: ExecutorMode | null;
  readonly entries: ReadonlyArray<AvailableAppEntry>;
  /** Custom sources Executor adds by URL: `mcp` (an MCP server), `openapi` (an OpenAPI 3 spec). */
  readonly custom: ReadonlyArray<CustomApiKind>;
  /** The owner turned on local apps where OpenBots runs: addresses on that computer and its private network may be added. Absent on an older launcher. */
  readonly allowLocal?: boolean;
  readonly at: string;
}

/** What "Add your own API" adds: an MCP server, or an API from its OpenAPI spec. */
export type CustomApiKind = "mcp" | "openapi";

/** An app just added to Executor; it reaches no Bot until a grant names it (`granted` stays empty). */
export interface AddedApp {
  readonly app: { readonly id: string; readonly slug: string; readonly name: string; readonly needsAccount: boolean };
  readonly granted: ReadonlyArray<string>;
  /** A server on this computer: the one local address Executor may now reach (`http://127.0.0.1:<port>`). */
  readonly localOrigin?: string;
}

/**
 * `POST /v1/executor/apps/custom`: the app made from your own API and what adding it found (each
 * field absent on an older launcher). The key itself never comes back.
 */
export interface AddedCustomApp extends AddedApp {
  readonly kind?: CustomApiKind;
  /** How many tools the API offered right after adding; null for an MCP server added without a key (it may sign in with a browser next). */
  readonly tools?: number | null;
  /** Where the key goes on each call (`Authorization` for a bearer token), or null without one. */
  readonly keySent?: { readonly in: "header" | "query"; readonly name: string; readonly host?: string } | null;
  /** The service confirmed the key. An OpenAPI key can't be checked until a Bot uses it. */
  readonly keyChecked?: boolean;
}

export type CatalogAppState = "connected" | "not_connected" | "unhealthy" | "not_installed" | "blocked";

export interface CatalogTool {
  /** connectors-mcp's MCP tool name, `<app>_<tool>`. */
  readonly name: string;
  /** As Claude names it: `mcp__connectors__<name>`. */
  readonly qualifiedName: string;
  /** Executor's own name, e.g. `users.messages.send`. */
  readonly appTool: string;
  readonly title: string;
  readonly class: ToolClassName;
  readonly kind: "query" | "mutation";
}

/** One field of a key or credentials form (a `secrets` method's schema). */
export interface SignInField {
  readonly name: string;
  readonly label: string;
  /** A password input, never shown again. */
  readonly secret: boolean;
  readonly required: boolean;
  readonly hint: string | null;
  readonly pattern?: string;
}

export interface SignInMethod {
  readonly method: string;
  readonly type: "oauth2" | "secrets";
  readonly label: string;
  /** A key's fields (`secrets`). */
  readonly fields?: ReadonlyArray<SignInField>;
  /** Whose sign-in key an OAuth method needs (apps-v2 §2.2): `google`, `microsoft`. */
  readonly family?: "google" | "microsoft";
  readonly issuer?: string;
  /** `client_credentials`: the id and secret are the credential. */
  readonly grant?: "client_credentials";
}

export interface CatalogRequirement {
  readonly name: string;
  readonly scope: "app" | "user";
  readonly provider: string;
  /** "Google", "Slack": what the user signs in to. */
  readonly providerName: string;
  /** `many`: several accounts may be linked (each sign-in adds one). */
  readonly cardinality?: "one" | "many";
  readonly methods: ReadonlyArray<SignInMethod>;
}

export interface CatalogAccount {
  readonly requirement: string;
  readonly id: string;
  /** Executor's account label (often the email). */
  readonly label: string;
  readonly method: string | null;
  /** `reconnect`: signed out (sign in again). */
  readonly signIn?: "saved" | "reconnect" | "unavailable" | null;
  /** The last check: `credentials_rejected`/`forbidden` (sign in again), `upstream_unavailable` (its server is down). */
  readonly health?: "healthy" | "credentials_rejected" | "forbidden" | "upstream_unavailable" | "check_failed" | null;
}

/** One status per app (the launcher's `appStatus`, research 22 §5). */
export type AppStatus = "connected" | "not_signed_in" | "signed_out" | "down" | "not_deployed" | "no_sign_in" | "blocked";

/** One app a Bot could be granted, as connectors-mcp catalogues it (names and classes a Bot would see). */
export interface CatalogApp {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly state: CatalogAppState;
  /** The launcher's status (absent on an older launcher: read `state`). */
  readonly status?: AppStatus;
  readonly icons?: ReadonlyArray<AppIcon>;
  /** The catalog package it was added from (`@executor.sh/gmail`), or null (a custom app). */
  readonly copiedFrom?: string | null;
  readonly reason?: string;
  readonly requirements: ReadonlyArray<CatalogRequirement>;
  readonly accounts: ReadonlyArray<CatalogAccount>;
  readonly tools: ReadonlyArray<CatalogTool>;
  readonly filtered: ReadonlyArray<{ readonly name: string; readonly appTool: string; readonly class: ToolClassName; readonly reason: string }>;
  readonly classes: Readonly<Record<ToolClassName, number>>;
}

/** POST /v1/executor/apps/remove: the app gone, the Bots that lost it (`failed`: their adapter refuses every call until re-granted). */
export interface RemovedApp {
  readonly removed: { readonly id: string; readonly slug: string; readonly name: string };
  readonly bots: ReadonlyArray<string>;
  readonly failed: ReadonlyArray<{ readonly botId: string; readonly error: string }>;
  /** The saved keys removed with the app (your own API's key); absent on an older launcher. */
  readonly accounts?: number;
}

export interface ExecutorCatalog {
  readonly version: 1;
  /** False without Executor (no apps, mode null): a state, not an error. */
  readonly configured: boolean;
  readonly mode: ExecutorMode | null;
  readonly apps: ReadonlyArray<CatalogApp>;
  readonly error?: string;
  readonly at: string;
}

/** `POST /v1/executor/sign-in`: what signing in to one app requirement needs next (apps-v2 §2). */
export type SignInStart =
  /** Open the service's sign-in page (the popup); it returns to `/apps/callback`. */
  | { readonly kind: "redirect"; readonly connection: string; readonly authorizationUrl: string; readonly expiresAt: string | null; readonly redirectUri: string }
  /** Done already (the fake, or a service that needs no page). */
  | { readonly kind: "completed"; readonly connection: string; readonly account: { readonly id: string; readonly label: string } }
  /** The key or credentials form. */
  | { readonly kind: "fields"; readonly connection: string; readonly method: string; readonly label: string; readonly fields: ReadonlyArray<SignInField>; readonly providerName: string; readonly expiresAt: string | null }
  /** The owner's own sign-in key is needed first (Google, Microsoft: the guided card, §2.2). */
  | { readonly kind: "client-required"; readonly connection: string; readonly method: string; readonly family: "google" | "microsoft" | null; readonly issuer: string | null; readonly redirectUri: string; readonly providerName: string };

/** `POST /v1/executor/sign-in/complete` and `…/submit`: the account now linked. */
export interface SignInDone {
  readonly account: { readonly id: string; readonly label: string };
  readonly app?: string | null;
  readonly appName?: string | null;
}

/** The owner's sign-in key for a family (`GET /v1/executor/sign-in-keys`): never its secret. */
export interface SignInKey {
  readonly family: "google" | "microsoft";
  readonly clientId: string;
  readonly issuers: ReadonlyArray<string>;
  readonly ids: ReadonlyArray<string>;
  readonly hasSecret: boolean;
  readonly createdAt: string | null;
}

export interface ConnectionState {
  readonly connection: string;
  readonly state: "pending" | "completed" | "expired" | "cancelled";
  readonly app?: string | null;
  readonly requirement?: string | null;
  readonly account?: { readonly id: string; readonly label: string };
  readonly failure?: string;
}

export interface DisconnectResult {
  readonly unlinked: boolean;
  /** Also removed from Executor's vault (nothing else used it). */
  readonly deleted: boolean;
  /** "manual": the service keeps the grant until the user revokes it there. */
  readonly revocation: "automatic" | "manual" | null;
  readonly problem?: string;
}

/** `PUT /v1/connectors/:botId/grants`: what was installed. */
export interface GrantResult {
  readonly botId: string;
  readonly allowlist: ConnectorAllowlist;
  readonly snapshot: string;
  /** Per app, as connectors-mcp saw it when generating (connected, not_connected…). */
  readonly apps: ReadonlyArray<{ readonly app: string; readonly name?: string; readonly state: CatalogAppState; readonly tools: number; readonly reason?: string }>;
  readonly tools: { readonly read: number; readonly ask: number };
  /** The Bot folder's .mcp.json the launcher wrote. */
  readonly mcpJson: string;
  /** Other servers that file has (kept). */
  readonly otherServers: ReadonlyArray<string>;
  /** Paths the bundle's own rules deny that the bots settings do not (should stay empty). */
  readonly uncoveredDenies: ReadonlyArray<string>;
  readonly rules: { readonly ask: number; readonly allow: number; readonly pins: number };
}

export interface RevokeResult {
  readonly deleted: boolean;
  readonly uninstalled: boolean;
  readonly mcpJson: string | null;
  /** Where the Bot's audit was archived (it stays readable through `connectorAudit`), or null. */
  readonly archivedAudit?: string | null;
}

export interface ConnectorsOverview {
  readonly bots: ReadonlyArray<{
    readonly botId: string;
    readonly allowlist: ConnectorAllowlist | null;
    readonly installed: boolean;
    readonly snapshot: string | null;
    readonly installedAt: string | null;
    readonly problem: string | null;
    /**
     * Its sessions start without apps until fixed: `sandbox` (the grant can send, change or
     * delete and Bash runs unsandboxed), `mcp_json_changed` (its .mcp.json entry was edited).
     */
    readonly paused?: "sandbox" | "mcp_json_changed" | "above_ceiling" | "app_held" | null;
  }>;
  /** From a current launcher: whether acting grants are allowed now (and what the sandbox lacks). */
  readonly policy?: ConnectorSandboxPolicy & { readonly missing?: ReadonlyArray<string> };
  /** Executor tool names turned off for every Bot, by app slug (absent on an older launcher). */
  readonly toolsOff?: Readonly<Record<string, ReadonlyArray<string>>>;
}

/** One line of the connectors-mcp audit (inputs are never in it: a hash only). */
export interface ConnectorAuditEntry {
  readonly ts: string;
  readonly bot?: string;
  readonly mode?: string;
  readonly tool: string;
  readonly app?: string;
  readonly appTool?: string;
  readonly class?: ToolClassName;
  readonly inputHash?: string;
  /** The owner edited the call's text before it went: the hash of the Bot's original arguments (`inputHash` is what went). */
  readonly editedFrom?: string;
  /** auto (read), approved (asked first), proposed, refused. */
  readonly decision: "auto" | "approved" | "proposed" | "refused";
  /** ok, tool_error, error, denied, proposal, refused; pending: an intent line with no outcome (it may have been sent). */
  readonly result: "ok" | "tool_error" | "error" | "denied" | "proposal" | "refused" | "pending";
  /** `intent` (written before an acting call is sent) or `outcome`; the pair shares `callId`. */
  readonly phase?: "intent" | "outcome";
  readonly callId?: string;
  /** The MCP client that asked (intent lines). */
  readonly client?: string;
  readonly backendApproval?: "none" | "accepted" | "declined";
  readonly errorCode?: string;
  readonly durationMs?: number;
}

export interface ConnectorAuditPage {
  readonly entries: ReadonlyArray<ConnectorAuditEntry>;
  readonly total: number;
  readonly truncated: boolean;
  /** Where the full log lives on the server host. */
  readonly file: string;
  /** The Bot's apps were revoked: this is its archived audit (only ever the same Bot's: slug and identity). */
  readonly archived?: boolean;
  /** When it was archived (the apps were removed), for "earlier activity". */
  readonly archivedAt?: string | null;
  /**
   * The whole log checked against its hash chain and the heads the launcher recorded: `verified`,
   * `altered` (with what broke), `unchained` (from before chaining), `too_large` (not checked).
   * It catches edits by an agent or by accident, not by a process of the same Unix user.
   */
  readonly chain?: { readonly status: "verified" | "altered" | "unchained" | "too_large"; readonly breaks: ReadonlyArray<string>; readonly chained: number; readonly unchained: number };
}

export interface ConnectorsState {
  readonly botId: string;
  readonly allowlist: ConnectorAllowlist | null;
  readonly manifest: unknown;
  /** Files of the rules bundle (`connectors-mcp rules --out`). */
  readonly bundle: ReadonlyArray<{ readonly name: string; readonly size: number }>;
}

/** One Bot on this install: a stored state, a Bot folder (`<root>/<botId>` with a bot.json), or both. */
export interface BotFolderEntry {
  readonly botId: string;
  /** `<root>/<botId>` is a plain directory holding a regular-file bot.json. */
  readonly folder: boolean;
  /** The stored BotState, undecoded (never read from the Bot folder). */
  readonly state: unknown | null;
  /** Why `state` is null although something is there (a broken stored file, an ignored `.openbots/state.json`). */
  readonly problem: string | null;
  /** The stored state's revision, for `putBotState(…, { ifMatch })`. */
  readonly revision: string | null;
  /**
   * The Bot's delete started (and its folder is still there): once the server has no project for
   * it, what is left is the folder and the launcher's records, and bot-web finishes the delete.
   */
  readonly deleting?: boolean;
}

/** What deleting a Bot folder would remove, and whether it may be (`GET /v1/bots/:botId/folder`). */
export interface BotFolderInfo {
  readonly exists: boolean;
  /** Holds a regular bot.json. */
  readonly bot: boolean;
  /** Created by this API for a Bot that was never saved (a failed create may remove it). */
  readonly createdHere: boolean;
  readonly entries: number;
  readonly bytes: number;
  /** Every `.git` inside: the folder is not deleted while there is one. */
  readonly checkouts: ReadonlyArray<string>;
  /** Subfolders or files the launcher may not read: the folder is not deleted while there are any. Older launchers omit it. */
  readonly unreadable?: ReadonlyArray<string>;
  readonly truncated: boolean;
  /**
   * The Bot's conversation outside the folder, which the delete removes with it: Claude's
   * transcripts of its sessions (`sessions`, `files`: transcript dirs and per-session files),
   * Codex's session logs (`codexSessions`) and T3's logs of its threads (`providerLogs`), `bytes`
   * in all; `kept`: what would stay, and why.
   * Null when the launcher couldn't list it; older launchers omit it.
   */
  readonly transcripts?: BotTranscriptsInfo | null;
}

export interface BotTranscriptsInfo {
  readonly sessions: number;
  readonly files: number;
  readonly providerLogs: number;
  /** Codex's session logs (rollouts) of sessions that ran in the folder; older launchers omit it. */
  readonly codexSessions?: number;
  readonly bytes: number;
  readonly kept: ReadonlyArray<string>;
}

/** What a folder delete removed outside the folder (launcher transcripts.mjs); `kept`: what it couldn't, and why. */
export interface BotTranscriptsRemoval {
  readonly sessions: number;
  readonly removed: number;
  readonly providerLogs: number;
  /** Codex's session logs removed; older launchers omit it. */
  readonly codexSessions?: number;
  readonly bytes: number;
  readonly kept: ReadonlyArray<string>;
}

export interface BotsListing {
  /** Where Bot folders live: bot-web creates `<root>/<slug>`. */
  readonly root: string;
  /** `root` as configured and resolved (a symlinked home has two spellings). */
  readonly roots: ReadonlyArray<string>;
  /** Every name directly under `root`, every stored botId and every connector botId: a new slug must avoid these. */
  readonly taken: ReadonlyArray<string>;
  readonly bots: ReadonlyArray<BotFolderEntry>;
  /** This install's salt for known-destination ids (64 hex), made once by the launcher; absent from an older one. */
  readonly destinationSalt?: string;
}

/**
 * The 404 error of a missing memory file. A launcher that predates the memory API answers its
 * routes with the router's plain "not found" instead (`memoryApiMissing`).
 */
export const MISSING_MEMORY_FILE = "no such memory file";

/**
 * A memory-file call's 404 came from the router: this launcher has no memory API (older than
 * this client). The memory handlers never answer "not found" themselves.
 */
export const memoryApiMissing = (result: { readonly ok: false; readonly status: number; readonly error: string }) => result.status === 404 && result.error === "not found";

/** A memory file as the control API read it (`GET /v1/bots/:botId/memory/<path>`). */
export interface MemoryFileRead {
  readonly path: string;
  readonly contents: string;
  readonly size: number;
  /** For `putMemoryFile(…, { ifMatch })`. */
  readonly revision: string;
}

export interface MemoryFileWrite {
  readonly path: string;
  readonly size: number;
  readonly revision: string;
}

/** A card, by its ids (the launcher reads it from T3 itself). */
export interface RuleCardRef {
  readonly threadId: string;
  readonly requestId: string;
}

/** One saved approval rule (launcher rules.mjs): exact, narrow, from one card. */
export interface SavedRule {
  readonly id: string;
  /** "edit", "command", "web-host" or "destination" (docs/hld/saved-rules.md). */
  readonly kind: string;
  /** The exact bytes it matches, e.g. `{ path: "/…/notes/plan.md" }`: shown verbatim, never summarized. */
  readonly match: Readonly<Record<string, string | number>>;
  /** A destination rule's line as its card showed it ("mcp__connectors__slack_chat_post_message → #team-ops"); its match is only a salted id. */
  readonly label: string | null;
  readonly createdAt: string;
  readonly origin: RuleCardRef;
  readonly uses: number;
  readonly lastUsedAt: string | null;
  readonly suspended: { readonly at: string; readonly reason: string } | null;
}

export interface BotRulesView {
  readonly status: "ok" | "broken";
  readonly problem: string | null;
  readonly rules: ReadonlyArray<SavedRule>;
}

/** Most uses one rule gets in any 24 hours where the body or URL is unmatched (destination sends; web-host fetches in routines): the launcher's ruleDestination.mjs RULE_DAILY_CAP. Past it the card asks. */
export const RULE_DAILY_CAP = 20;

export interface RuleOffer {
  readonly offered: boolean;
  readonly kind: string | null;
  /** e.g. "Edit notes/plan.md". */
  readonly summary: string | null;
  /** The exact bytes the rule would match (an edit rule: the file's absolute path): shown verbatim. */
  readonly exact: string | null;
  /**
   * The card can't be answered any more (its session ended, or T3 closed it with nobody's answer: a
   * Stop, a restart): the offer is "Allow next time" (the rule only, nothing is answered).
   */
  readonly next: boolean;
  /** An "Allow next time" whose rule is already saved (and active): the card says so instead of offering it. */
  readonly saved: boolean;
  /** A web card's tool as Claude's own record names it ("WebFetch", "WebSearch"; T3 shows both alike), else null. */
  readonly tool: string | null;
  /** Why this tool and place never get a rule (a channel, a DM, an outside address…), for the card to say; null otherwise. */
  readonly note: string | null;
  /** Why not, when not offered. */
  readonly reason: string | null;
}

/** Who closed a card, when the launcher knows: the away decliner, a saved rule, `openbots answer`. */
export type CardCloser = "away" | "rule" | "terminal";

export interface RuleUse {
  readonly ruleId: string;
  readonly requestId: string;
  readonly summary: string | null;
  readonly at: string | null;
}

/**
 * A rule's exact bytes for display: hidden characters (bidi controls, zero-width, tags) spelled out
 * as ⟦U+202E⟧, and every control character (C0, DEL, C1) too, so what is shown is never reordered
 * or hidden from what is matched (step 2 review).
 */
export function visibleRuleBytes(text: string): string {
  return revealText(text).replace(/[\u0000-\u001f\u007f-\u009f]/g, (char) => `⟦U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟧`);
}

/** A launcher rule as bot-web keeps it (anything malformed is dropped). */
export function normalizeSavedRule(raw: unknown): ReadonlyArray<SavedRule> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return [];
  const rule = raw as Record<string, unknown>;
  const origin = (rule.origin ?? {}) as Record<string, unknown>;
  const match = rule.match !== null && typeof rule.match === "object" && !Array.isArray(rule.match) ? (rule.match as Record<string, unknown>) : null;
  if (typeof rule.id !== "string" || typeof rule.kind !== "string" || match === null || typeof origin.threadId !== "string" || typeof origin.requestId !== "string") return [];
  const suspended = rule.suspended !== null && typeof rule.suspended === "object" ? (rule.suspended as Record<string, unknown>) : null;
  return [
    {
      id: rule.id,
      kind: rule.kind,
      match: Object.fromEntries(Object.entries(match).filter((entry): entry is [string, string | number] => typeof entry[1] === "string" || typeof entry[1] === "number")),
      label: typeof rule.label === "string" ? rule.label : null,
      createdAt: typeof rule.createdAt === "string" ? rule.createdAt : "",
      origin: { threadId: origin.threadId, requestId: origin.requestId },
      uses: typeof rule.uses === "number" ? rule.uses : 0,
      lastUsedAt: typeof rule.lastUsedAt === "string" ? rule.lastUsedAt : null,
      suspended: suspended !== null && typeof suspended.at === "string" && typeof suspended.reason === "string" ? { at: suspended.at, reason: suspended.reason } : null,
    },
  ];
}

export type ControlResult<A> =
  | {
      readonly ok: true;
      readonly value: A;
      readonly etag?: string | null;
      /** A download's type as the launcher sniffed it from the bytes (`X-OpenBots-Mime`). */
      readonly mime?: string | null;
    }
  | {
      readonly ok: false;
      readonly status: number;
      readonly error: string;
      /** A machine-readable reason, e.g. `sandbox_required` (a grant that acts while Bash runs unsandboxed). */
      readonly code?: string;
      /** Which refusal of that code, when the launcher says (push: `metadata`, `launcher_port`, `loopback`…). */
      readonly reason?: string;
      /** What was done before the refusal, when the launcher says (Remove's `{ app, bots, failed }`). */
      readonly detail?: Readonly<Record<string, unknown>>;
    };

export interface ControlClientOptions {
  /** e.g. http://127.0.0.1:4779 */
  readonly url: string;
  readonly token: string;
  readonly fetch?: typeof globalThis.fetch;
}

/** `GET /v1/routines/clock`. */
export interface RoutineClockInfo {
  readonly version: 1;
  /** The server's (this launcher host's) zone: T3 runs fixed-time routines on its wall clock. */
  readonly serverTimeZone: string;
  /** The install's zone (the owner's), null until a browser sets it. */
  readonly timeZone: string | null;
  readonly routines: Readonly<Record<string, RoutineClockEntry>>;
}

/** What bot-web posts with a routine (the launcher stamps `savedAt` and settles `state`; `catchUp` is off unless sent). */
export type RoutineClockInput = Pick<RoutineClockEntry, "botId" | "timeZone" | "when" | "source" | "baseRunCount" | "wrote"> & { readonly catchUp?: boolean };

export function makeControlClient(options: ControlClientOptions) {
  const base = options.url.replace(/\/+$/, "");
  // A plain fetch client on purpose: bot-web and scripts call it from event handlers, not Effect code.
  // @effect-diagnostics-next-line globalFetch:off
  const doFetch = options.fetch ?? ((input: string, init?: RequestInit) => globalThis.fetch(input, init));
  const segment = (value: string) => encodeURIComponent(value);

  async function handoffAction(id: string, action: "decline" | "answer" | "stop"): Promise<ControlResult<HandoffRecord | null>> {
    const result = await call<unknown>("POST", `/v1/handoffs/${encodeURIComponent(id)}/${action}`, { json: {} });
    return result.ok ? { ok: true, value: normalizeHandoffRecords([record(result.value).record])[0] ?? null } : result;
  }

  async function failure(response: Response, method: string, path: string): Promise<Extract<ControlResult<never>, { ok: false }>> {
    const type = response.headers.get("content-type") ?? "";
    const body = type.includes("json") ? ((await response.json().catch(() => null)) as { error?: string; code?: string; reason?: string; detail?: unknown } | null) : null;
    return {
      ok: false,
      status: response.status,
      error: body?.error ?? `${method} ${path} failed (${response.status})`,
      ...(typeof body?.code === "string" ? { code: body.code } : {}),
      ...(typeof body?.reason === "string" ? { reason: body.reason } : {}),
      ...(body?.detail !== null && typeof body?.detail === "object" && !Array.isArray(body.detail) ? { detail: body.detail as Record<string, unknown> } : {}),
    };
  }

  /**
   * `GET /v1/bots/:bot/computer/frame?after=N`: a long-poll (the launcher holds it up to 25 s) for a
   * frame newer than `after`: the frame, or null when nothing newer came (204). `signal` drops it.
   */
  async function computerFrame(botId: string, after: number, init: { readonly signal?: AbortSignal } = {}): Promise<ControlResult<ComputerFrame | null>> {
    const path = `/v1/bots/${segment(botId)}/computer/frame?after=${Math.max(-1, Math.trunc(after))}`;
    let response: Response;
    try {
      response = await doFetch(`${base}${path}`, { method: "GET", headers: { authorization: `Bearer ${options.token}` }, ...(init.signal ? { signal: init.signal } : {}) });
    } catch {
      return { ok: false, status: 0, error: "Can't reach your computer right now.", code: "unreachable" };
    }
    if (response.status === 204) return { ok: true, value: null };
    if (!response.ok) return failure(response, "GET", path);
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch {
      return { ok: false, status: 0, error: "Can't reach your computer right now.", code: "unreachable" };
    }
    const frame = frameFromHeaders(response.headers, bytes);
    return frame === null ? { ok: false, status: 502, error: "Couldn't read what your computer sent." } : { ok: true, value: frame };
  }

  const computerInfo = async (pending: Promise<ControlResult<unknown>>): Promise<ControlResult<ComputerInfo>> => {
    const result = await pending;
    return result.ok ? { ok: true, value: normalizeComputerInfo(result.value) } : result;
  };

  async function call<A>(
    method: string,
    path: string,
    body?: { json: unknown } | { bytes: Uint8Array },
    extraHeaders: Readonly<Record<string, string>> = {},
  ): Promise<ControlResult<A>> {
    const headers: Record<string, string> = { authorization: `Bearer ${options.token}`, ...extraHeaders };
    let payload: string | Uint8Array | undefined;
    if (body && "json" in body) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body.json);
    } else if (body) {
      headers["content-type"] = "application/octet-stream";
      payload = body.bytes;
    }
    let response: Response;
    try {
      response = await doFetch(`${base}${path}`, {
        method,
        headers,
        ...(payload === undefined ? {} : { body: payload as NonNullable<RequestInit["body"]> }),
      });
    } catch {
      // Nothing answered (offline, the computer asleep, the launcher stopped). Never the fetch's own
      // text ("TypeError: Failed to fetch"): it says nothing a person can act on (QA pass 2, B6).
      return { ok: false, status: 0, error: "Can't reach your computer right now.", code: "unreachable" };
    }
    const type = response.headers.get("content-type") ?? "";
    if (!response.ok) return failure(response, method, path);
    if (type.includes("json")) return { ok: true, value: (await response.json()) as A, etag: response.headers.get("etag") };
    return { ok: true, value: new Uint8Array(await response.arrayBuffer()) as A, mime: response.headers.get("x-openbots-mime") };
  }

  const roomResult = (result: ControlResult<unknown>): ControlResult<RoomView> => {
    if (!result.ok) return result;
    const room = normalizeRoomView(record(result.value).room);
    return room === null ? { ok: false, status: 502, error: "Couldn't read what your computer sent." } : { ok: true, value: room };
  };

  const botsInfo = async (pending: Promise<ControlResult<unknown>>): Promise<ControlResult<BotsProviderInfo>> => {
    const result = await pending;
    return result.ok ? { ok: true, value: normalizeBotsProviderInfo(result.value) } : result;
  };

  const mapped = async <A>(pending: Promise<ControlResult<unknown>>, normalize: (raw: unknown) => A): Promise<ControlResult<A>> => {
    const result = await pending;
    return result.ok ? { ok: true, value: normalize(result.value) } : result;
  };

  const codexInfo = async (pending: Promise<ControlResult<unknown>>): Promise<ControlResult<CodexBotsInfo>> => {
    const result = await pending;
    return result.ok ? { ok: true, value: normalizeCodexBotsInfo(result.value) } : result;
  };

  return {
    health: () => mapped(call<unknown>("GET", "/v1/health"), normalizeControlHealth),
    /** Any GET path's raw answer (a watched topic read without the stream: bot-web `launcherEvents`). */
    read: (path: string) => call<unknown>("GET", path),
    /** `GET /v1/stream?topic=…`: the launcher's event stream (docs/design/launcher-events.md), its body to read. */
    stream: async (topics: ReadonlyArray<string>, init: { readonly signal: AbortSignal }): Promise<ControlResult<NonNullable<Response["body"]>>> => {
      const path = `/v1/stream?${topics.map((topic) => `topic=${encodeURIComponent(topic)}`).join("&")}`;
      let response: Response;
      try {
        response = await doFetch(`${base}${path}`, { method: "GET", headers: { authorization: `Bearer ${options.token}`, accept: "text/event-stream" }, cache: "no-store", signal: init.signal });
      } catch {
        return { ok: false, status: 0, error: "Can't reach your computer right now.", code: "unreachable" };
      }
      if (!response.ok) return failure(response, "GET", "/v1/stream");
      return response.body === null ? { ok: false, status: 502, error: "Couldn't read what your computer sent." } : { ok: true, value: response.body };
    },
    /** The codex-bots instance's CODEX_HOME and config as the launcher keeps them (docs/hld/codex-bots.md). */
    codexBots: () => codexInfo(call<unknown>("GET", "/v1/codex-bots")),
    /** Creates CODEX_HOME and (re)writes its config.toml; run it before registering the instance. */
    /** `retrySandbox`: run Codex's sandbox trial again even if one just failed (Re-check, RC3-04). */
    ensureCodexBots: (options: { readonly retrySandbox?: boolean } = {}) => codexInfo(call<unknown>("POST", "/v1/codex-bots/ensure", { json: options.retrySandbox === true ? { retrySandbox: true } : {} })),
    /** What Codex would load by itself from a Bot's folder (`.codex/`, `.agents/`, AGENTS.override.md, `.git`): checked before a send. */
    codexFolderCheck: (botId: string) => call<{ readonly botId: string; readonly names: ReadonlyArray<string> }>("GET", `/v1/codex-bots/folder/${segment(botId)}`),
    /** What accepting a codex-bots approval would do: the model's own call, read from the session's rollout. */
    /** `folder`: the asking thread's Bot folder; the launcher answers only for a call its own session made. */
    codexApprovalCheck: async (input: { readonly callId: string; readonly kind: "command" | "file-change"; readonly folder: string; readonly prepare?: boolean }): Promise<ControlResult<CodexApprovalCheckResult>> => {
      const result = await call<unknown>("POST", "/v1/codex-bots/approval-check", { json: input });
      return result.ok ? { ok: true, value: normalizeCodexApprovalCheck(result.value) } : result;
    },
    /** What a Codex Bot's call did (a patch's files, a command's exit code), from its rollout; null: no such call of this Bot. */
    codexCallResult: async (input: { readonly callId: string; readonly folder: string }): Promise<ControlResult<CodexCallResult | null>> => {
      const result = await call<unknown>("POST", "/v1/codex-bots/call-result", { json: input });
      return result.ok ? { ok: true, value: normalizeCodexCallResult(result.value) } : result;
    },
    /** Several calls in one request on one scan budget (at most 20): null for an id the launcher found nothing for. */
    codexCallResults: async (input: { readonly callIds: ReadonlyArray<string>; readonly folder: string }): Promise<ControlResult<Readonly<Record<string, CodexCallResult | null>>>> => {
      const result = await call<unknown>("POST", "/v1/codex-bots/call-result", { json: input });
      return result.ok ? { ok: true, value: normalizeCodexCallResults(result.value) } : result;
    },
    /**
     * May a Claude session's edit grant allow this file edit (RC3-08)? The launcher resolves each
     * file (links followed) and allows it only inside `folder`, a known Bot folder, and never a
     * persona or protected path. Anything else (or no answer) is a refusal: the card asks.
     */
    editGrantCheck: async (input: { readonly folder: string; readonly files: ReadonlyArray<string> }): Promise<ControlResult<{ readonly allowed: boolean; readonly reason: string | null }>> => {
      const result = await call<unknown>("POST", "/v1/bots/edit-check", { json: input });
      if (!result.ok) return result;
      const value = record(result.value);
      return { ok: true, value: { allowed: value.allowed === true, reason: typeof value.reason === "string" ? value.reason : null } };
    },
    /**
     * Saved approval rules ("Always allow", docs/hld/saved-rules.md). The launcher makes a rule
     * only from a card it reads from T3 itself: these calls name the card, never the rule.
     */
    /**
     * Handoffs (docs/hld/handoffs-rooms.md §2.12): the ledger's records for a Bot (both directions),
     * and the owner's taps. `status: "broken"` (with `problem`): the ledger can't be read, nothing
     * is delivered, and every run counts as a handoff run (fail closed).
     */
    handoffs: {
      list: async (botId: string): Promise<ControlResult<HandoffList>> => handoffList(await call<unknown>("GET", `/v1/handoffs?bot=${encodeURIComponent(botId)}`)),
      /** Every Bot's open records in one read (`?open=1`): the roster's lines and the needs-you badge. */
      listOpen: async (): Promise<ControlResult<HandoffList>> => handoffList(await call<unknown>("GET", "/v1/handoffs?open=1")),
      /** Send once, or Always allow (`always`: the pair's rule for this direction, owner-started chains only). */
      send: async (id: string, options: { readonly always?: boolean } = {}): Promise<ControlResult<{ readonly record: HandoffRecord | null; readonly ruleId: string | null }>> => {
        const result = await call<unknown>("POST", `/v1/handoffs/${encodeURIComponent(id)}/send`, { json: options.always === true ? { always: true } : {} });
        if (!result.ok) return result;
        const value = record(result.value);
        return { ok: true, value: { record: normalizeHandoffRecords([value.record])[0] ?? null, ruleId: typeof value.ruleId === "string" ? value.ruleId : null } };
      },
      /** Don't send (a waiting handoff), or Keep here (a waiting answer). */
      decline: (id: string): Promise<ControlResult<HandoffRecord | null>> => handoffAction(id, "decline"),
      /** Send the waiting answer back. */
      sendAnswer: (id: string): Promise<ControlResult<HandoffRecord | null>> => handoffAction(id, "answer"),
      stop: (id: string): Promise<ControlResult<HandoffRecord | null>> => handoffAction(id, "stop"),
      settings: async (): Promise<ControlResult<HandoffSettings>> => handoffSettingsOf(await call<unknown>("GET", "/v1/handoffs/settings")),
      /** The settings, and the launcher's note when the handoff ledger nears what it can read (null otherwise, and from an older launcher). */
      settingsView: async (): Promise<ControlResult<{ readonly settings: HandoffSettings; readonly ledgerWarning: string | null }>> => {
        const result = await call<unknown>("GET", "/v1/handoffs/settings");
        if (!result.ok) return result;
        const value = record(result.value);
        return { ok: true, value: { settings: normalizeHandoffSettings(value.settings), ledgerWarning: typeof value.ledgerWarning === "string" && value.ledgerWarning !== "" ? value.ledgerWarning : null } };
      },
      saveSettings: async (patch: { readonly paused?: boolean; readonly caps?: Partial<HandoffSettings["caps"]> }): Promise<ControlResult<HandoffSettings>> => {
        const result = await call<unknown>("PUT", "/v1/handoffs/settings", { json: patch });
        return result.ok ? { ok: true, value: normalizeHandoffSettings(record(result.value).settings) } : result;
      },
      /** Stop all (and a roster Stop): pause handoffs until the owner turns them back on in Settings (a phone may: it only narrows). */
      /** `stopRuns` (Stop all): every run in a handoff's chat is interrupted too (security review M2). */
      pause: async (options: { readonly stopRuns?: boolean } = {}): Promise<ControlResult<HandoffSettings>> => {
        const result = await call<unknown>("POST", "/v1/handoffs/pause", { json: options.stopRuns === true ? { stopRuns: true } : {} });
        return result.ok ? { ok: true, value: normalizeHandoffSettings(record(result.value).settings) } : result;
      },
    },
    /**
     * The owner's name (Settings › General › Your name): one for the install, kept by the launcher
     * so the phone and the computer agree. null: none set. `set` sends it as typed; the launcher
     * trims it, makes blank null and refuses one over 60 characters or with a control character.
     * `openBotMade`: the install's first Bot was made once (false from a launcher that doesn't say).
     */
    owner: {
      get: async (): Promise<ControlResult<{ readonly name: string | null; readonly openBotMade: boolean }>> => ownerResult(await call<unknown>("GET", "/v1/owner")),
      set: async (name: string | null): Promise<ControlResult<{ readonly name: string | null; readonly openBotMade: boolean }>> => ownerResult(await call<unknown>("PUT", "/v1/owner", { json: { name } })),
    },
    /**
     * Bring in from Claude Code and Codex (docs/design/import.md; the computer only). `scan` reads
     * the agent homes once, on the owner's tap; the ledger records what each run made, for a second
     * run and for Undo; notes are memory files the launcher writes into a Bot with their MEMORY.md line.
     */
    importer: {
      scan: () => call<ImportScan>("POST", "/v1/import/scan", { json: {} }),
      ledger: () => call<ImportLedger>("GET", "/v1/import/ledger"),
      record: (run: ImportRun) => call<ImportLedger>("POST", "/v1/import/runs", { json: run }),
      forget: (runId: string) => call<ImportLedger>("DELETE", `/v1/import/runs/${segment(runId)}`),
      forgetMade: (runId: string, keys: ReadonlyArray<string>) => call<ImportLedger>("DELETE", `/v1/import/runs/${segment(runId)}/made`, { json: { keys } }),
      writeNote: (note: { readonly slug: string; readonly path: string; readonly contents: string; readonly line: string }) =>
        call<{ readonly path: string; readonly integrity: string }>("POST", "/v1/import/notes", { json: note }),
      removeNote: (note: { readonly slug: string; readonly path: string; readonly integrity: string; readonly line: string }) =>
        call<{ readonly removed: boolean; readonly reason?: "changed" | "missing" }>("POST", "/v1/import/notes/remove", { json: note }),
    },
    /** Rooms (docs/hld/handoffs-rooms.md "Rooms phase 1 (v0.5)", R11). */
    rooms: {
      list: async (): Promise<ControlResult<RoomsListValue>> => roomsListOf(await call<unknown>("GET", "/v1/rooms")),
      get: async (slug: string): Promise<ControlResult<RoomView>> => roomResult(await call<unknown>("GET", `/v1/rooms/${segment(slug)}`)),
      create: async (input: { readonly name: string; readonly purpose?: string; readonly bots: ReadonlyArray<string>; readonly lead: string; readonly budget?: number }): Promise<ControlResult<RoomView>> =>
        roomResult(await call<unknown>("POST", "/v1/rooms", { json: input })),
      update: async (slug: string, patch: { readonly name?: string; readonly purpose?: string; readonly budget?: number }): Promise<ControlResult<RoomView>> =>
        roomResult(await call<unknown>("PUT", `/v1/rooms/${segment(slug)}`, { json: patch })),
      remove: async (slug: string): Promise<ControlResult<unknown>> => call<unknown>("DELETE", `/v1/rooms/${segment(slug)}`),
      /** Room settings › Members: add a Claude Bot (its seat is made first), or take one out (never below two). */
      addMember: async (slug: string, bot: string): Promise<ControlResult<RoomView>> => roomResult(await call<unknown>("POST", `/v1/rooms/${segment(slug)}/members`, { json: { bot } })),
      removeMember: async (slug: string, bot: string): Promise<ControlResult<RoomView>> => roomResult(await call<unknown>("DELETE", `/v1/rooms/${segment(slug)}/members/${segment(bot)}`)),
      log: async (slug: string, since: string | null = null): Promise<ControlResult<ReadonlyArray<RoomLine>>> => {
        const result = await call<unknown>("GET", `/v1/rooms/${segment(slug)}/log${since === null ? "" : `?since=${encodeURIComponent(since)}`}`);
        return result.ok ? { ok: true, value: normalizeRoomLines(result.value) } : result;
      },
      /** `replyTo`: the member's reply this answers (Reply): with no mention, only its Bot wakes. */
      post: async (slug: string, message: { readonly id: string; readonly text: string; readonly replyTo?: string | undefined }): Promise<ControlResult<{ readonly unknown: ReadonlyArray<{ readonly name: string; readonly reason: string }> }>> => {
        const result = await call<unknown>("POST", `/v1/rooms/${segment(slug)}/messages`, { json: message });
        if (!result.ok) return result;
        const value = record(result.value);
        const unknown = (Array.isArray(value.unknown) ? value.unknown : []).filter((entry): entry is { name: string; reason: string } => typeof entry?.name === "string" && typeof entry?.reason === "string");
        return { ok: true, value: { unknown } };
      },
      stop: async (slug: string): Promise<ControlResult<RoomView>> => roomResult(await call<unknown>("POST", `/v1/rooms/${segment(slug)}/stop`, { json: {} })),
      resume: async (slug: string): Promise<ControlResult<RoomView>> => roomResult(await call<unknown>("POST", `/v1/rooms/${segment(slug)}/resume`, { json: {} })),
      /** Stop all (the roster's): every room stops (a phone may: it only narrows). */
      stopAll: async (): Promise<ControlResult<unknown>> => call<unknown>("POST", "/v1/rooms/stop-all", { json: {} }),
    },
    /**
     * "Describe a Bot" (research 23 §3(c)): the launcher runs ONE model turn on the server's text
     * generation, in a throwaway chat it deletes, and returns the reply as the model wrote it (turn
     * it into a draft with bots `parseDescribeReply`). 400/413 for the text (bots
     * `describeTextProblem`), 409 while another draft is being written, 502 when the model didn't
     * answer, 503 when the launcher can't reach the server's text generation. Computer only.
     */
    drafts: {
      write: async (text: string): Promise<ControlResult<{ readonly reply: string; readonly model: { readonly instanceId: string; readonly model: string } }>> => {
        const result = await call<unknown>("POST", "/v1/drafts", { json: { text } });
        if (!result.ok) return result;
        const value = record(result.value);
        const model = record(value.model);
        if (typeof value.reply !== "string" || value.reply.trim() === "") return { ok: false, status: 502, error: "The model didn't answer: the reply was empty.", code: "no_answer" };
        return { ok: true, value: { reply: value.reply, model: { instanceId: typeof model.instanceId === "string" ? model.instanceId : "", model: typeof model.model === "string" ? model.model : "" } } };
      },
    },
    rules: {
      /** The Bot's rules for its Rules page; `status: "broken"` (with `problem`) answers nothing. */
      list: async (botId: string): Promise<ControlResult<BotRulesView>> => {
        const result = await call<unknown>("GET", `/v1/bots/${encodeURIComponent(botId)}/rules`);
        if (!result.ok) return result;
        const value = record(result.value);
        return { ok: true, value: { status: value.status === "ok" ? "ok" : "broken", problem: typeof value.problem === "string" ? value.problem : null, rules: (Array.isArray(value.rules) ? value.rules : []).flatMap((rule) => normalizeSavedRule(rule)) } };
      },
      /** May this card be "Always allow"? */
      check: async (botId: string, card: RuleCardRef): Promise<ControlResult<RuleOffer>> => {
        const result = await call<unknown>("POST", `/v1/bots/${encodeURIComponent(botId)}/rules/check`, { json: card });
        if (!result.ok) return result;
        const value = record(result.value);
        return { ok: true, value: { offered: value.offered === true && typeof value.exact === "string", kind: typeof value.kind === "string" ? value.kind : null, summary: typeof value.summary === "string" ? value.summary : null, exact: typeof value.exact === "string" ? value.exact : null, next: value.next === true, saved: value.next === true && value.saved === true, tool: typeof value.tool === "string" ? value.tool : null, note: typeof value.note === "string" ? value.note : null, reason: typeof value.reason === "string" ? value.reason : null } };
      },
      /**
       * "Always allow": the rule from the card, and Allow once for the card. `exact`: the bytes the
       * card showed (the offer's `exact`); the launcher refuses unless they are the rule's now.
       * `nextTime`: "Allow next time" on a card whose session ended (the offer's `next`): the rule only.
       */
      create: async (botId: string, card: RuleCardRef, exact: string, options: { readonly nextTime?: boolean } = {}): Promise<ControlResult<{ readonly rule: SavedRule | null; readonly answered: boolean; readonly summary: string | null }>> => {
        const result = await call<unknown>("POST", `/v1/bots/${encodeURIComponent(botId)}/rules`, { json: { ...card, exact, ...(options.nextTime ? { nextTime: true } : {}) } });
        if (!result.ok) return result;
        const value = record(result.value);
        return { ok: true, value: { rule: normalizeSavedRule(value.rule)[0] ?? null, answered: value.answered === true, summary: typeof value.summary === "string" ? value.summary : null } };
      },
      revoke: async (botId: string, ruleId: string): Promise<ControlResult<null>> => {
        const result = await call<unknown>("DELETE", `/v1/bots/${encodeURIComponent(botId)}/rules/${encodeURIComponent(ruleId)}`);
        return result.ok ? { ok: true, value: null } : result;
      },
      /** The user's Deny lost the race to the rule (`deny-race`), or the user pauses it. */
      suspend: async (botId: string, ruleId: string, input: { readonly reason: "deny-race" | "paused"; readonly requestId?: string }): Promise<ControlResult<null>> => {
        const result = await call<unknown>("POST", `/v1/bots/${encodeURIComponent(botId)}/rules/${encodeURIComponent(ruleId)}/suspend`, { json: input });
        return result.ok ? { ok: true, value: null } : result;
      },
      resume: async (botId: string, ruleId: string): Promise<ControlResult<null>> => {
        const result = await call<unknown>("POST", `/v1/bots/${encodeURIComponent(botId)}/rules/${encodeURIComponent(ruleId)}/resume`, { json: {} });
        return result.ok ? { ok: true, value: null } : result;
      },
      /** The cards rules allowed in a thread: the feed's "Allowed by rule". */
      uses: async (botId: string, threadId: string): Promise<ControlResult<ReadonlyArray<RuleUse>>> => {
        const result = await call<unknown>("GET", `/v1/bots/${encodeURIComponent(botId)}/rules/uses?thread=${encodeURIComponent(threadId)}`);
        if (!result.ok) return result;
        const uses = record(result.value).uses;
        return {
          ok: true,
          value: (Array.isArray(uses) ? uses : []).flatMap((use) => {
            const entry = record(use);
            return typeof entry.ruleId === "string" && typeof entry.requestId === "string"
              ? [{ ruleId: entry.ruleId, requestId: entry.requestId, summary: typeof entry.summary === "string" ? entry.summary : null, at: typeof entry.at === "string" ? entry.at : null }]
              : [];
          }),
        };
      },
      /** Who closed each card of a thread, when the launcher knows (closers.mjs): the feed's "Declined while you were away". */
      closers: async (botId: string, threadId: string): Promise<ControlResult<Readonly<Record<string, CardCloser>>>> => {
        const result = await call<unknown>("GET", `/v1/bots/${encodeURIComponent(botId)}/rules/closers?thread=${encodeURIComponent(threadId)}`);
        if (!result.ok) return result;
        const closers: Record<string, CardCloser> = {};
        for (const [requestId, closer] of Object.entries(record(record(result.value).closers))) if (closer === "away" || closer === "rule" || closer === "terminal") closers[requestId] = closer;
        return { ok: true, value: closers };
      },
      /** Claims a card: the user has it on screen (`user`, always granted), or a tab's edit grant would answer it (`grant`). */
      claim: async (card: RuleCardRef, owner: "user" | "grant"): Promise<ControlResult<{ readonly claimed: boolean; readonly holder: string | null }>> => {
        const result = await call<unknown>("POST", "/v1/rules/claims", { json: { ...card, owner } });
        if (!result.ok) return result;
        const value = record(result.value);
        return { ok: true, value: { claimed: value.claimed === true, holder: typeof value.holder === "string" ? value.holder : null } };
      },
      release: async (card: RuleCardRef, owner: "user" | "grant"): Promise<ControlResult<null>> => {
        const result = await call<unknown>("DELETE", "/v1/rules/claims", { json: { ...card, owner } });
        return result.ok ? { ok: true, value: null } : result;
      },
    },
    /** Per-Bot permission levels (Settings › Permissions): the default and each Bot's own level. */
    permissions: {
      get: async (): Promise<ControlResult<PermissionsView>> => {
        const result = await call<unknown>("GET", "/v1/permissions");
        return result.ok ? { ok: true, value: parsePermissions(result.value) } : result;
      },
      setDefault: async (defaultLevel: PermissionLevel): Promise<ControlResult<PermissionsView>> => {
        const result = await call<unknown>("PUT", "/v1/permissions", { json: { defaultLevel } });
        return result.ok ? { ok: true, value: parsePermissions(result.value) } : result;
      },
      /** `level: null` puts the Bot back on the default. */
      setBot: async (bot: string, level: PermissionLevel | null): Promise<ControlResult<PermissionsView>> => {
        const result = await call<unknown>("PUT", "/v1/permissions", { json: { bot, level } });
        return result.ok ? { ok: true, value: parsePermissions(result.value) } : result;
      },
    },
    botsProvider: () => botsInfo(call<unknown>("GET", "/v1/bots-provider")),
    /** The always-on service (`/v1/service`, admin): whether OpenBots starts by itself after a restart. A launcher from before answers 404. */
    service: {
      get: (): Promise<ControlResult<ServiceStatus>> => mapped(call<unknown>("GET", "/v1/service"), normalizeServiceStatus),
      /** Settings' switch: on or off for restarts; nothing running is stopped. Answers what is true afterwards (and `failure`). */
      set: (on: boolean): Promise<ControlResult<ServiceStatus>> => mapped(call<unknown>("PUT", "/v1/service", { json: { on } }), normalizeServiceStatus),
    },
    /** Connect Claude (`/v1/providers/claude`): install Claude Code into OpenBots' own folder, sign the Bots in. */
    claudeSetup: {
      get: (): Promise<ControlResult<ClaudeSetupState>> => mapped(call<unknown>("GET", "/v1/providers/claude"), normalizeClaudeSetup),
      install: (): Promise<ControlResult<ClaudeSetupState>> => mapped(call<unknown>("POST", "/v1/providers/claude/install", { json: {} }), normalizeClaudeSetup),
      signIn: (): Promise<ControlResult<ClaudeSetupState>> => mapped(call<unknown>("POST", "/v1/providers/claude/sign-in", { json: {} }), normalizeClaudeSetup),
      /** Types the code Claude's sign-in page shows into the sign-in. */
      code: (code: string): Promise<ControlResult<ClaudeSetupState>> => mapped(call<unknown>("POST", "/v1/providers/claude/sign-in/code", { json: { code } }), normalizeClaudeSetup),
      cancel: (): Promise<ControlResult<ClaudeSetupState>> => mapped(call<unknown>("POST", "/v1/providers/claude/sign-in/cancel", { json: {} }), normalizeClaudeSetup),
    },
    /** Creates the dir if needed and (re)writes its settings.json; idempotent. */
    ensureBotsProvider: () => botsInfo(call<unknown>("POST", "/v1/bots-provider/ensure", { json: {} })),
    /** Replaces the launcher-managed connector ask rules (`mcp__<server>__<tool>`); user rules stay. */
    setConnectorAskRules: (rules: ReadonlyArray<string>) =>
      botsInfo(call<unknown>("PUT", "/v1/bots-provider/ask-rules", { json: { rules } })),
    /** Patches the super-user options and rewrites the settings. */
    setBotsProviderOptions: (options: Partial<Pick<BotsProviderOptions, "sandbox" | "userMcpServers" | "unsandboxedConnectors">> & { readonly confirm?: string }) =>
      botsInfo(call<unknown>("PUT", "/v1/bots-provider/options", { json: options })),
    connectors: (botId: string) => call<ConnectorsState>("GET", `/v1/connectors/${segment(botId)}`),
    /** Revokes every app of a Bot: its `.mcp.json` entry, rules bundle and connector state; the rules are recomputed. */
    removeConnectors: (botId: string) => call<RevokeResult>("DELETE", `/v1/connectors/${segment(botId)}`),
    /**
     * A draft edited in place: hands the owner's text to the launcher BEFORE the card's Allow, bound
     * to the Bot, the tool and the call's original arguments (one-shot, 2 minutes). The Bot's
     * connectors adapter sends it when exactly that call arrives (connectors-mcp edits.ts).
     */
    handOverDraftEdit: (botId: string, edit: { readonly tool: string; readonly input: Readonly<Record<string, unknown>>; readonly fields: Readonly<Record<string, string>> }) =>
      call<{ readonly expiresAt: string; readonly fields: ReadonlyArray<string> }>("POST", `/v1/connectors/${segment(botId)}/edits`, { json: edit }),
    /** Drops a handed-over edit again (the Allow after it failed). */
    dropDraftEdit: (botId: string, edit: { readonly tool: string; readonly input: Readonly<Record<string, unknown>> }) =>
      call<{ readonly deleted: boolean }>("DELETE", `/v1/connectors/${segment(botId)}/edits`, { json: edit }),
    /**
     * Applies a Bot's grant end to end (the launcher writes the allowlist, generates the rules
     * bundle, installs the `.mcp.json` entry and the managed rules). An empty `apps` revokes all.
     */
    applyGrants: (botId: string, allowlist: ConnectorAllowlist) =>
      call<GrantResult | RevokeResult>("PUT", `/v1/connectors/${segment(botId)}/grants`, { json: allowlist }),
    /** Every Bot's grant and whether it is installed. */
    connectorsOverview: () => call<ConnectorsOverview>("GET", "/v1/connectors"),
    /** Turns an app's tools off for every Bot (`off`: Executor tool names; empty turns all on), then regenerates its Bots. */
    setToolsOff: (slug: string, off: ReadonlyArray<string>) =>
      call<{ readonly slug: string; readonly off: ReadonlyArray<string>; readonly refreshed: ReadonlyArray<string>; readonly failed: ReadonlyArray<{ readonly botId: string; readonly error: string }> }>("PUT", "/v1/connectors/tools-off", { json: { slug, off } }),
    /** Regenerates installed Bots (granted `app`, or all), e.g. after an account changed. */
    refreshConnectors: (app?: string) =>
      call<{ readonly refreshed: ReadonlyArray<string>; readonly failed: ReadonlyArray<{ readonly botId: string; readonly error: string }> }>("POST", "/v1/connectors/refresh", { json: app === undefined ? {} : { app } }),
    /** The Bot's connector audit, newest first. */
    connectorAudit: (botId: string, limit = 50) => call<ConnectorAuditPage>("GET", `/v1/connectors/${segment(botId)}/audit?limit=${Math.max(1, Math.min(500, Math.trunc(limit)))}`),
    /** Executor as the launcher sees it (never its key). */
    executor: () => call<ExecutorStatus>("GET", "/v1/executor"),
    /** Every grantable app with requirements, linked accounts and classed tools. */
    executorCatalog: (options: { readonly fresh?: boolean } = {}) => call<ExecutorCatalog>("GET", `/v1/executor/catalog${options.fresh ? "?fresh=1" : ""}`),
    /** Starts signing in to an app requirement (`account`: that account again; `method`: a key instead of the browser). */
    signIn: (input: { readonly app: string; readonly requirement: string; readonly method?: string; readonly account?: string; readonly label?: string; readonly origin?: string }) =>
      call<SignInStart>("POST", "/v1/executor/sign-in", { json: input }),
    /** Our return page's URL (`/apps/callback?code=…&state=…`) → the account. */
    completeSignIn: (callbackUrl: string) => call<SignInDone>("POST", "/v1/executor/sign-in/complete", { json: { callbackUrl } }),
    /** A key or credentials for a `fields` sign-in (`check: false`: Connect anyway, unchecked). */
    submitSignIn: (input: { readonly connection: string; readonly method: string; readonly fields: Readonly<Record<string, string>>; readonly label?: string; readonly check?: boolean }) =>
      call<SignInDone>("POST", "/v1/executor/sign-in/submit", { json: input }),
    signInKeys: () => call<{ readonly keys: ReadonlyArray<SignInKey> }>("GET", "/v1/executor/sign-in-keys"),
    saveSignInKey: (family: "google" | "microsoft", input: { readonly clientId: string; readonly clientSecret: string }) =>
      call<{ readonly keys: ReadonlyArray<SignInKey> }>("PUT", `/v1/executor/sign-in-keys/${family}`, { json: input }),
    removeSignInKey: (family: "google" | "microsoft") => call<{ readonly keys: ReadonlyArray<SignInKey> }>("DELETE", `/v1/executor/sign-in-keys/${family}`),
    renameAccount: (id: string, label: string) => call<{ readonly account: { readonly id: string; readonly label: string } }>("POST", `/v1/executor/accounts/${segment(id)}/rename`, { json: { label } }),
    connection: (id: string) => call<ConnectionState>("GET", `/v1/executor/connections/${segment(id)}`),
    cancelConnection: (id: string) => call<ConnectionState>("POST", `/v1/executor/connections/${segment(id)}/cancel`, { json: {} }),
    /** Unlinks an account from an app (and deletes it from Executor's vault when nothing else uses it). */
    disconnectAccount: (input: { readonly app: string; readonly requirement: string; readonly account: string; readonly scope?: "app" | "user" }) =>
      call<DisconnectResult>("POST", "/v1/executor/disconnect", { json: input }),
    /** Turn on apps: the launcher sets up (managed) and starts Executor in the background; poll `executor()` for `turnOn`. */
    turnOnExecutor: () => call<ExecutorTurnOn>("POST", "/v1/executor/turn-on", { json: {} }),
    /** Apps on another computer (user@host): coming soon. */
    remoteExecutor: (host: string) => call<RemoteExecutorResult>("POST", "/v1/executor/remote", { json: { host } }),
    /** Executor's own catalog of apps to add (empty when Executor has no catalog feed). */
    availableApps: () => call<AvailableApps>("GET", "/v1/executor/available"),
    /** An app icon's bytes (`/v1/executor/icons/<file>`, an `AppIcon.url`), read with the bearer: bot-web shows it from a blob. */
    executorIcon: (url: string) => (/^\/v1\/executor\/icons\/[0-9a-f]{16}\.(svg|png|webp)$/.test(url) ? call<Uint8Array>("GET", url) : Promise.resolve({ ok: false as const, status: 400, error: "not an app icon" })),
    /** Adds an app from Executor's catalog (grants it to no Bot). */
    addCatalogApp: (input: { readonly entry: string; readonly name?: string }) => call<AddedApp>("POST", "/v1/executor/apps", { json: input }),
    /** Adds your own API: an OpenAPI spec or an MCP server by its address, with its key if it needs one (grants it to no Bot). */
    addCustomApp: (input: { readonly name: string; readonly url: string; readonly kind?: CustomApiKind; readonly key?: string; readonly keyHost?: string }) => call<AddedCustomApp>("POST", "/v1/executor/apps/custom", { json: input }),
    /** Removes an app from Executor; every Bot granted it loses it first (a failed delete: 502 `delete_failed`, `detail` names them). */
    removeApp: (id: string) => call<RemovedApp>("POST", "/v1/executor/apps/remove", { json: { id } }),
    /** Gives a held-back slug back once its app is gone from Executor (409 `still_there` before). */
    releaseHeldApp: (slug: string) => call<{ readonly released: string }>("POST", "/v1/executor/held/release", { json: { slug } }),
    getBundleFile: (botId: string, name: string) =>
      call<Uint8Array>("GET", `/v1/connectors/${segment(botId)}/bundle/${segment(name)}`),
    removeBundleFile: (botId: string, name: string) =>
      call<{ readonly deleted: boolean }>("DELETE", `/v1/connectors/${segment(botId)}/bundle/${segment(name)}`),
    /** Push notifications (ntfy) as the launcher keeps them: config (never the token), worker state, last delivery. */
    notifications: () => call<NotificationsInfo>("GET", "/v1/notifications"),
    /**
     * Patches the push config (absent fields stay; `token: null` removes the token). The server URL
     * is checked against the SSRF rules: 400 `private_address` (allow servers on your own network),
     * `blocked_address`, `https_required`, `bad_url`; `no_topic` when turning on without a topic.
     */
    saveNotifications: (input: PushConfigInput) => call<NotificationsSaved>("PUT", "/v1/notifications", { json: input }),
    /** One test push with the saved config (works while push is off); 429 after 5 a minute, 502 when ntfy refuses. */
    testNotification: () => call<PushTestResult>("POST", "/v1/notifications/test", { json: {} }),
    /**
     * Registers this browser's Web Push subscription (its `PushSubscription.toJSON()`): the same
     * endpoint replaces its earlier entry. 400 `push_service_unknown` for a push service the launcher
     * doesn't know, `bad_subscription` for keys that aren't a P-256 point and a 16-byte secret.
     */
    /** The launcher's VAPID public key (the browser's `applicationServerKey`), minted on first use. */
    webPushKey: () => call<{ readonly vapidPublicKey: string }>("POST", "/v1/notifications/webpush/key", { json: {} }),
    subscribeWebPush: (input: WebPushSubscribeInput) => call<WebPushSubscriptionView>("PUT", "/v1/notifications/webpush/subscriptions", { json: input }),
    /** Removes one device's subscription (this browser's, or a device revoked from Settings). */
    unsubscribeWebPush: (id: string) => call<{ readonly removed: boolean }>("DELETE", `/v1/notifications/webpush/subscriptions/${segment(id)}`),
    /** One test push to that device only; 429 after 5 a minute, 502 when its push service refuses. */
    testWebPush: (id: string) => call<PushTestResult>("POST", `/v1/notifications/webpush/subscriptions/${segment(id)}/test`, { json: {} }),
    /** Every Bot (stored state and/or folder) and the names a new slug must avoid. */
    listBots: () => call<BotsListing>("GET", "/v1/bots"),
    /** The stored BotState (404 when there is none), with its revision as `etag`; botId is the Bot's local slug. */
    botState: (botId: string) => call<unknown>("GET", `/v1/bots/${segment(botId)}/state`),
    /**
     * Stores an encoded BotState (its `slug` must equal botId); returns what was stored, with the
     * new revision as `etag`. A stored state is only replaced over the revision it was read at:
     * `ifMatch` (412 when it changed since, 428 without one). `create`: only when there is no
     * stored state yet (412 for an `ifMatch` then: nothing to match).
     */
    putBotState: (botId: string, state: unknown, conditions: { readonly ifMatch?: string | null; readonly create?: boolean } = {}) =>
      call<unknown>("PUT", `/v1/bots/${segment(botId)}/state`, { json: state }, {
        ...(conditions.ifMatch ? { "if-match": conditions.ifMatch.startsWith('"') ? conditions.ifMatch : `"${conditions.ifMatch}"` } : {}),
        ...(conditions.create ? { "if-none-match": "*" } : {}),
      }),
    /** Removes the stored state. */
    removeBotState: (botId: string) => call<{ readonly deleted: boolean }>("DELETE", `/v1/bots/${segment(botId)}/state`),
    /**
     * Creates `<root>/<botId>` exclusively (409 when the name is in use) for a new Bot, after
     * removing an earlier Bot's Claude transcripts filed under that path (`leftovers`). 409 with
     * `code: "transcripts_kept"` (and nothing created) when some of them can't be removed: the new
     * Bot would see them (another folder's sessions that Claude names alike, a symlink…).
     */
    createBotFolder: (botId: string) =>
      call<{ readonly created: true; readonly path: string; readonly leftovers?: BotTranscriptsRemoval }>("POST", `/v1/bots/${segment(botId)}/folder`, { json: {} }),
    /** What deleting `<root>/<botId>` would remove (git checkouts inside block it). */
    botFolder: (botId: string) => call<BotFolderInfo>("GET", `/v1/bots/${segment(botId)}/folder`),
    /**
     * Deletes `<root>/<botId>`: a plain folder with a bot.json (or made here for a create that
     * failed), no .git anywhere; then, with no folder left there, Claude's transcripts of its
     * sessions and T3's logs of the threads its stored state names (`transcripts`; older
     * launchers omit it). Call it before removing the state.
     */
    removeBotFolder: (botId: string) => call<{ readonly deleted: boolean; readonly transcripts?: BotTranscriptsRemoval }>("DELETE", `/v1/bots/${segment(botId)}/folder`),
    /**
     * Deletes one of the Bot's side chats (docs/hld/side-chats.md): the launcher reads the thread
     * from the server (it must be in the Bot's folder, and not its home chat or an earlier one),
     * deletes it, then removes its sessions' transcripts and its log (`transcripts`).
     */
    /**
     * Right before a Bot's delete: the launcher lists every thread of its project from the server
     * (side chats, routines' fresh-chat runs, archived ones) for the folder delete to sweep.
     */
    captureBotChats: (botId: string) => call<{ readonly threads: number }>("POST", `/v1/bots/${segment(botId)}/chats/capture`, { json: {} }),
    /**
     * Before a send to a Claude Bot's chat whose last Claude run failed (CP-05): an empty transcript
     * for each native session T3 would resume that Claude never saved, so T3 starts a fresh one.
     */
    repairClaudeSession: (botId: string, threadId: string) => call<{ readonly repaired: ReadonlyArray<string>; readonly restarted: string }>("POST", `/v1/bots/${segment(botId)}/chats/${segment(threadId)}/claude-session`, { json: {} }),
    deleteBotChat: (botId: string, threadId: string) =>
      call<{ readonly deleted: boolean; readonly transcripts: BotTranscriptsRemoval }>("DELETE", `/v1/bots/${segment(botId)}/chats/${segment(threadId)}`),
    /**
     * A memory file of the Bot's folder (`MEMORY.md`, `memory/…/<name>.md`), never through a
     * symlink: its contents and revision (404 when missing, 403 when a link is on the way).
     */
    /** The Bot's bot.json as the launcher reads it (a phone's server session can't read files). */
    botSpec: (botId: string) => call<{ readonly contents: string }>("GET", `/v1/bots/${segment(botId)}/spec`),
    /** The Bot's memory files (MEMORY.md, USER.md, memory/**.md), for a phone. */
    memoryFiles: (botId: string) => call<{ readonly files: ReadonlyArray<{ readonly path: string; readonly size: number }> }>("GET", `/v1/bots/${segment(botId)}/memory`),
    memoryFile: (botId: string, file: string) => call<MemoryFileRead>("GET", `/v1/bots/${segment(botId)}/memory/${file.split("/").map(segment).join("/")}`),
    /**
     * Writes a memory file atomically. Over an existing file it needs the `ifMatch` revision it
     * was read at (412 when it changed since, 428 without); a new file takes none.
     */
    putMemoryFile: (botId: string, file: string, contents: string, conditions: { readonly ifMatch?: string | null } = {}) =>
      call<MemoryFileWrite>("PUT", `/v1/bots/${segment(botId)}/memory/${file.split("/").map(segment).join("/")}`, { json: { contents } }, {
        ...(conditions.ifMatch ? { "if-match": conditions.ifMatch.startsWith('"') ? conditions.ifMatch : `"${conditions.ifMatch}"` } : {}),
      }),
    /** The cap on automatic work for every Bot: defaults, today's counts, pauses, the launcher's zone and worker. */
    limits: () => call<LimitsOverview>("GET", "/v1/limits"),
    /** Changes the default caps (`{ defaults: { runsPerDay?, weightedTokensPerDay? } }`). */
    putLimits: (body: { readonly defaults: Partial<LimitValues> }) => call<LimitsOverview>("PUT", "/v1/limits", { json: body }),
    /** The morning brief and check-ins (docs/design/proactive.md): the switches, the day window, who speaks, today, the routines and their cost. */
    proactive: () => call<ProactiveView>("GET", "/v1/proactive"),
    /** Turns the brief and check-ins on or off (409 `no_primary`: no Bot is primary; 403 on a phone turning one on). */
    putProactive: (body: { readonly brief?: boolean; readonly checkIns?: boolean; readonly checkInHours?: 1 | 2 | 4 }) => call<ProactiveView>("PUT", "/v1/proactive", { json: body }),
    /** One Bot's caps, today's automatic runs and tokens, today's pause (if the limit paused it) and its events. */
    botLimits: (botId: string) => call<BotLimitsResponse>("GET", `/v1/bots/${segment(botId)}/limits`),
    /**
     * Changes one Bot's caps; `resume: true` is "Raise and resume" (409 `still_over_cap` while the
     * cap is at or below today's count, 503 when the launcher can't reach T3), `acknowledge: true`
     * is "Keep paused" (the card goes; routines still resume at midnight).
     */
    putBotLimits: (botId: string, body: BotLimitsPatch) => call<BotLimitsResponse>("PUT", `/v1/bots/${segment(botId)}/limits`, { json: body }),
    /** GET /v1/routines/clock: the server's zone, the install's, and each routine's record (docs/hld/routine-proposals.md). */
    routineClock: () => call<RoutineClockInfo>("GET", "/v1/routines/clock"),
    /** PUT /v1/routines/clock: the install's time zone (the owner's). */
    setRoutineZone: (timeZone: string) => call<RoutineClockInfo>("PUT", "/v1/routines/clock", { json: { timeZone } }),
    /** PUT /v1/routines/clock/:taskId: a routine's wall time, zone and source, saved with the routine. */
    putRoutineClock: (taskId: string, entry: RoutineClockInput) => call<RoutineClockInfo>("PUT", `/v1/routines/clock/${segment(taskId)}`, { json: entry }),
    /** DELETE /v1/routines/clock/:taskId: the routine was deleted. */
    deleteRoutineClock: (taskId: string) => call<RoutineClockInfo>("DELETE", `/v1/routines/clock/${segment(taskId)}`),
    /**
     * POST /v1/routines/clock/claims: a proposal card claimed before its routine is created (one tab
     * at a time). 409 `claimed` (another tab is on it), 409 `created` (its routine exists; `reason` is its id).
     */
    claimProposal: (source: string) => call<{ readonly claimed: true; readonly expiresInMs: number }>("POST", "/v1/routines/clock/claims", { json: { source } }),
    /** POST /v1/routines/clock/claims/release: a create that failed gives the card back. */
    releaseProposal: (source: string) => call<{ readonly released: true }>("POST", "/v1/routines/clock/claims/release", { json: { source } }),
    /**
     * PUT /v1/bots/:botId/files/inbox/:name: one upload (25 MB at most) into the Bot's inbox/. The
     * launcher makes the name (a taken one gets " (2)") and answers the entry; 413 `inbox_full`.
     */
    uploadFile: (botId: string, name: string, bytes: Uint8Array) =>
      call<FileEntry>("PUT", `/v1/bots/${segment(botId)}/files/inbox/${segment(uploadSegment(name))}`, { bytes }),
    /**
     * GET /v1/bots/:botId/files/inbox|out: newest first, at most 500 under one work budget
     * (`truncated`: there is more). `paths` (at most 50, `out/…` or `inbox/…`): just those files.
     */
    listFiles: (botId: string, area: FileArea, options: { readonly paths?: ReadonlyArray<string> } = {}) =>
      call<{ readonly files: ReadonlyArray<FileEntry>; readonly truncated?: boolean }>(
        "GET",
        `/v1/bots/${segment(botId)}/files/${area}${options.paths && options.paths.length > 0 ? `?${options.paths.map((path) => `path=${encodeURIComponent(path)}`).join("&")}` : ""}`,
      ),
    /** GET /v1/bots/:botId/files/<path>: the bytes and the type the launcher sniffed (`mime`). */
    downloadFile: (botId: string, path: string) => call<Uint8Array>("GET", `/v1/bots/${segment(botId)}/files/${path.split("/").map(segment).join("/")}`),
    /** A Bot's Pages: the latest per title, and a short-lived link that shows one with no network. */
    pages: {
      list: (botId: string) => call<{ readonly pages: ReadonlyArray<PageEntry> }>("GET", `/v1/bots/${segment(botId)}/pages`),
      viewUrl: async (botId: string, pageId: string): Promise<ControlResult<string>> => {
        const result = await call<{ readonly path?: unknown }>("POST", `/v1/bots/${segment(botId)}/pages/${segment(pageId)}/view`, { json: {} });
        if (!result.ok) return result;
        return typeof result.value.path === "string" && result.value.path.startsWith("/v1/page-view/") ? { ok: true, value: `${base}${result.value.path}` } : { ok: false, status: 502, error: "The launcher's page link didn't read." };
      },
    },
    /** DELETE /v1/bots/:botId/files/inbox/:name. */
    removeUpload: (botId: string, name: string) => call<{ readonly removed: string }>("DELETE", `/v1/bots/${segment(botId)}/files/inbox/${segment(name)}`),
    /** Drops a deleted Bot's caps and counts (the delete flow), so a new Bot on its slug starts on the defaults. */
    removeBotLimits: (botId: string) => call<{ readonly removed: { readonly config: boolean; readonly ledger: boolean } }>("DELETE", `/v1/bots/${segment(botId)}/limits`),
    /** A Bot's own browser (./computer.ts; docs/hld/computer-use.md). */
    computer: {
      /** GET: on or off, the site, who holds control, signed-in sites, pending asks, the last steps. 503: no computer in this launcher. */
      status: (botId: string) => computerInfo(call<unknown>("GET", `/v1/bots/${segment(botId)}/computer`)),
      /** PUT {enabled}: On/Off (the computer only: 403 `local_only` on a phone). */
      setEnabled: (botId: string, enabled: boolean) => computerInfo(call<unknown>("PUT", `/v1/bots/${segment(botId)}/computer`, { json: { enabled } })),
      frame: computerFrame,
      /**
       * POST input: Take over (it starts the browser when it isn't running), Give back, and the owner's pointer,
       * keys, text and address while holding control (409 `not_in_control` otherwise; 409 `refused` for an
       * address it never opens); which tab to watch, and closing one.
       */
      input: (botId: string, input: ComputerStreamInput | ComputerOwnerInput) => call<{ readonly controller: ComputerController }>("POST", `/v1/bots/${segment(botId)}/computer/input`, { json: input }),
      /** GET shots/:name: a chat screenshot's JPEG bytes (404: none). */
      shot: (botId: string, name: string) => call<Uint8Array>("GET", `/v1/bots/${segment(botId)}/computer/shots/${segment(name)}`),
      /**
       * DELETE profile: Sign out of every site (the Bot's browser closes and forgets its cookies and downloads);
       * `forgetSites`: also the sites it may use (its browser-site rules; `forgotSites` says how many).
       */
      signOut: (botId: string, options: { readonly forgetSites?: boolean } = {}) =>
        call<{ readonly signedIn: ReadonlyArray<string>; readonly forgotSites?: number }>("DELETE", `/v1/bots/${segment(botId)}/computer/profile${options.forgetSites ? "?sites=forget" : ""}`),
      /** POST downloads/:id/save: copies a downloaded file into the Bot's folder (`saved`: "downloads/<name>"). */
      saveDownload: (botId: string, id: string) => call<{ readonly saved: string }>("POST", `/v1/bots/${segment(botId)}/computer/downloads/${segment(id)}/save`, { json: {} }),
      /** DELETE downloads/:id: forgets a downloaded file. */
      deleteDownload: (botId: string, id: string) => call<{ readonly ok: boolean }>("DELETE", `/v1/bots/${segment(botId)}/computer/downloads/${segment(id)}`),
      /** POST /v1/computer/browser/install: installs the browser every Bot's computer runs, or joins the install under way (the computer only: 403 `local_only` on a phone). */
      installBrowser: (): Promise<ControlResult<ComputerBrowserInstall | null>> => mapped(call<unknown>("POST", "/v1/computer/browser/install", { json: {} }), (body) => normalizeBrowserInstall((body as { readonly install?: unknown } | null)?.install)),
    },
    /** Phones over remote access (./devices.ts; docs/hld/phone-loop.md §7.6). */
    devices: {
      /** This credential: its scopes, and its device when it is a phone's. */
      self: () => call<DeviceSelf>("GET", "/v1/devices/self"),
      /** Sign out this phone: its launcher token, server session and pushes go. */
      signOut: () => call<DeviceRevoked>("DELETE", "/v1/devices/self"),
      /** A fresh 2-minute server pairing and a rotated launcher token (the phone renews before its session ends). */
      renew: () => call<DeviceClaim>("POST", "/v1/devices/self/renew", { json: {} }),
      /** After the new pairing was exchanged: the server sessions from before go. */
      renewed: () => call<{ readonly revoked: number }>("POST", "/v1/devices/self/renewed", { json: {} }),
      /** The computer only: every paired phone. */
      list: () => call<{ readonly devices: ReadonlyArray<DeviceView>; readonly openCodes: number }>("GET", "/v1/devices"),
      /** The computer only: a one-time code and link for Add a phone (409 `remote_off` while remote access is off). */
      code: (label?: string) => call<DeviceCode>("POST", "/v1/devices/codes", { json: label === undefined ? {} : { label } }),
      revoke: (id: string) => call<DeviceRevoked>("DELETE", `/v1/devices/${segment(id)}`),
      revokeAll: () => call<{ readonly revoked: ReadonlyArray<{ readonly id: string } & DeviceRevoked> }>("DELETE", "/v1/devices"),
    },
    /** This computer's browsers, each with its own launcher token (the computer only; ./devices.ts `BrowserView`). */
    browsers: {
      /** Every one (`current`: this browser); `legacyUntil`: until when a token from before per-browser tokens may still be swapped. */
      list: () => call<{ readonly browsers: ReadonlyArray<BrowserView>; readonly legacyUntil: string | null }>("GET", "/v1/browsers"),
      /** Sign out others: every browser but this one, and the token every browser shared before, for good. */
      signOutOthers: () => call<{ readonly revoked: number; readonly legacyEnded: boolean }>("DELETE", "/v1/browsers"),
      /** This browser's own token (Forget this computer). */
      signOut: () => call<{ readonly revoked: boolean }>("DELETE", "/v1/browsers/self"),
      revoke: (id: string) => call<{ readonly revoked: boolean }>("DELETE", `/v1/browsers/${segment(id)}`),
    },
    /** Browsers on this computer asking to connect (the computer only; ./devices.ts `askToConnectBrowser`). */
    browserRequests: {
      list: () => call<{ readonly requests: ReadonlyArray<BrowserRequest> }>("GET", "/v1/pairing/browser-requests"),
      /** The code the asking browser shows, typed here: 409 `bad_code`, `codes_voided` after five wrong ones. */
      approve: (code: string) => call<{ readonly approved: BrowserRequest }>("POST", "/v1/pairing/browser-requests/approve", { json: { code } }),
      /** Not now: every waiting browser is told no. */
      declineAll: () => call<{ readonly declined: number }>("DELETE", "/v1/pairing/browser-requests"),
    },
    /**
     * Event routines ("When something happens in…" GitHub, Linear or Sentry; bot-kit `events`): the
     * connected apps a trigger can watch, a Bot's triggers, save (create or change the routine and
     * its trigger; 409 `not_connected`), remove a trigger, and what a routine received.
     */
    events: {
      sources: () => call<EventSources>("GET", "/v1/events/sources"),
      list: (botId: string) => call<BotEvents>("GET", `/v1/bots/${segment(botId)}/events`),
      save: (botId: string, input: EventRoutineInput) => call<SavedEventRoutine>("PUT", `/v1/bots/${segment(botId)}/events`, { json: input }),
      remove: (botId: string, routineId: string) => call<{ readonly removed: string }>("DELETE", `/v1/bots/${segment(botId)}/events/${segment(routineId)}`),
      deliveries: (botId: string, routineId: string) => call<{ readonly deliveries: ReadonlyArray<EventDeliverySummary> }>("GET", `/v1/bots/${segment(botId)}/events/${segment(routineId)}/deliveries`),
      delivery: (botId: string, routineId: string, deliveryId: string) => call<{ readonly delivery: EventDelivery }>("GET", `/v1/bots/${segment(botId)}/events/${segment(routineId)}/deliveries/${segment(deliveryId)}`),
    },
    /**
     * Channels (./channels.ts; docs/hld/channels.md §5.1): the owner's DM with a Bot in Slack, or
     * their private chat with it in Telegram. Writes answer with that surface's view. GET
     * reads; `arm` (Continue) needs `approve`; the rest are the computer's (`admin`). Errors keep the
     * launcher's `code` (`bad_app_token`, `bad_bot_token`, `network`, `transit_required`, `no_bot`,
     * `not_paired`, `never_locked_down`, `link_required`, `bad_link`, `held_choice_required`).
     * Telegram: one `botToken` (checked with getMe), no manifest, and the pairing's `startLink`.
     */
    channels: {
      list: () => mapped(call<unknown>("GET", "/v1/channels"), normalizeChannelsList),
      /** The app manifest for a profile, named after the Bot (`name`), with Slack's create link. */
      manifest: (profile: SlackProfile, name?: string | null) =>
        call<SlackManifest>("GET", `/v1/channels/slack/manifest?${new URLSearchParams({ profile, ...(name ? { name } : {}) }).toString()}`),
      /** Checked with the platform before they are kept (422 `bad_app_token` / `bad_bot_token`, 502 `network`). */
      saveTokens: <S extends ChannelSurface>(surface: S, tokens: ChannelTokens<S>) =>
        mapped(call<unknown>("PUT", `/v1/channels/${segment(surface)}/tokens`, { json: tokens }), (raw) => normalizeChannelView(surface, raw)),
      update: <S extends ChannelSurface>(surface: S, patch: ChannelPatch) => mapped(call<unknown>("PUT", `/v1/channels/${segment(surface)}`, { json: patch }), (raw) => normalizeChannelView(surface, raw)),
      /** A fresh 6-digit code (10 minutes, one use) for the owner to DM to the app. */
      startPairing: (surface: ChannelSurface) => mapped(call<unknown>("POST", `/v1/channels/${segment(surface)}/pairing`, { json: {} }), normalizeChannelPairingCode),
      pairing: (surface: ChannelSurface) => mapped(call<unknown>("GET", `/v1/channels/${segment(surface)}/pairing`), normalizeChannelPairing),
      /** Binds the candidate that sent the code (its Slack member id or Telegram user id, as the card showed it). */
      confirmPairing: <S extends ChannelSurface>(surface: S, userId: string) => mapped(call<unknown>("POST", `/v1/channels/${segment(surface)}/pairing/confirm`, { json: { userId } }), (raw) => normalizeChannelView(surface, raw)),
      cancelPairing: <S extends ChannelSurface>(surface: S) => mapped(call<unknown>("DELETE", `/v1/channels/${segment(surface)}/pairing`), (raw) => normalizeChannelView(surface, raw)),
      /** The messages waiting for Continue (read before arming). Without `link` only on the computer (403 `link_required`); 400 `bad_link`. */
      held: (surface: ChannelSurface, link?: string) =>
        mapped(call<unknown>("GET", `/v1/channels/${segment(surface)}/held${link === undefined ? "" : `?${new URLSearchParams({ link }).toString()}`}`), normalizeChannelHeld),
      /**
       * Continue: re-arms the session, and sends or discards what waited (`held`; 409
       * `held_choice_required` on the full profile when some wait and no choice was given). Without
       * `link` only on the computer (403 `link_required`); a used or expired link: 400 `bad_link`.
       * `keys`: the held messages the owner was shown; only those move (`remaining`: the ones since).
       */
      arm: (surface: ChannelSurface, link?: string, held?: ChannelHeldChoice, keys?: ReadonlyArray<string>) =>
        mapped(
          call<unknown>("POST", `/v1/channels/${segment(surface)}/session`, { json: { ...(link === undefined ? {} : { link }), ...(held === undefined ? {} : { held }), ...(keys === undefined ? {} : { keys }) } }),
          normalizeChannelSessionResult,
        ),
      test: (surface: ChannelSurface) => call<{ readonly queued: boolean }>("POST", `/v1/channels/${segment(surface)}/test`, { json: {} }),
      /** "Use this computer": this OpenBots connects and the other one steps aside. */
      takeover: <S extends ChannelSurface>(surface: S) => mapped(call<unknown>("POST", `/v1/channels/${segment(surface)}/takeover`, { json: {} }), (raw) => normalizeChannelView(surface, raw)),
      /** Revokes and wipes here; `steps` are what is left to do at the platform. */
      disconnect: (surface: ChannelSurface) => call<ChannelDisconnected>("DELETE", `/v1/channels/${segment(surface)}`),
      /** The Bot's channel chat: its delivered message ids and the owner's own words ("via Slack", "via Telegram"). */
      messages: (surface: ChannelSurface, bot: string) => mapped(call<unknown>("GET", `/v1/channels/${segment(surface)}/messages?bot=${segment(bot)}`), normalizeChannelMessages),
    },
    /** Remote access (the computer only): status, what Tailscale still needs, a check now, on, off. */
    remote: {
      status: () => call<RemoteStatus>("GET", "/v1/remote"),
      setup: () => call<RemoteSetup>("GET", "/v1/remote/setup"),
      /** Starts the launcher's own turn-on (`turnOn` in the status follows it); 409 `turning_on` while one runs. */
      on: () => call<RemoteStatus>("POST", "/v1/remote/on", { json: {} }),
      check: () => call<RemoteStatus>("POST", "/v1/remote/check", { json: {} }),
      off: () => call<RemoteStatus>("POST", "/v1/remote/off", { json: {} }),
    },
  };
}

export type ControlClient = ReturnType<typeof makeControlClient>;

/** A picked file's name as one path segment (the launcher makes the real name): never a separator or a dot segment. */
export function uploadSegment(name: string): string {
  const plain = name.replace(/[/\\\u0000]/gu, "-").trim();
  return plain === "" || plain === "." || plain === ".." ? "file" : plain;
}

export * from "./channels.ts";
export * from "./claudeSetup.ts";

/** A line the always-on switch shows under it: what is still left, and the command that does it. */
export interface ServiceNote {
  readonly id: string;
  readonly text: string;
  readonly command: string | null;
}

/** Whether OpenBots keeps running after a restart: the always-on service, read from the computer's service manager. */
export interface ServiceStatus {
  /**
   * It starts by itself after a restart. A launcher from before the switch has no `on`: its
   * `installed` stands for it, and `switchable` is false (the command is all it offers).
   */
  readonly on: boolean;
  /** The switch can change it here (a launcher with the write, a service manager, not a dev stack). */
  readonly switchable: boolean;
  /** This computer has a service manager OpenBots can use. */
  readonly available: boolean;
  /** Why it can't be turned on here although there is one (the desktop app run from a disk image), or null. */
  readonly reason: string | null;
  /** A dev stack: it never keeps itself running. */
  readonly dev: boolean;
  readonly installed: boolean;
  readonly kind: "systemd-user" | "launchd" | "cron" | null;
  readonly installedAt: string | null;
  readonly notes: readonly ServiceNote[];
  /** The last change didn't happen: what failed, and the command that does it by hand. */
  readonly failure: { readonly message: string; readonly command: string | null } | null;
  /** The command that turns it on in a terminal. */
  readonly command: string;
}

export function normalizeServiceStatus(raw: unknown): ServiceStatus {
  const value = raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const kind = value.kind === "systemd-user" || value.kind === "launchd" || value.kind === "cron" ? value.kind : null;
  const installed = value.installed === true && kind !== null;
  const modern = typeof value.on === "boolean";
  const dev = value.dev === true;
  const available = modern ? value.available === true : true;
  const text = (item: unknown): string | null => (typeof item === "string" && item !== "" ? item : null);
  const notes = Array.isArray(value.notes)
    ? value.notes.flatMap((item): ServiceNote[] => {
        const note = item !== null && typeof item === "object" ? (item as Record<string, unknown>) : {};
        const line = text(note.text);
        return line === null ? [] : [{ id: text(note.id) ?? "note", text: line, command: text(note.command) }];
      })
    : [];
  const failure = value.failure !== null && typeof value.failure === "object" ? (value.failure as Record<string, unknown>) : null;
  const failed = failure === null ? null : text(failure.message);
  return {
    on: modern ? value.on === true : installed,
    switchable: modern && available && !dev,
    available,
    reason: modern && !available ? text(value.reason) : null,
    dev,
    installed,
    kind,
    installedAt: typeof value.installedAt === "string" ? value.installedAt : null,
    notes,
    failure: failed === null ? null : { message: failed, command: text(failure?.command) },
    command: text(value.command) ?? "openbots service install",
  };
}
export * from "./codexBots.ts";
export * from "./computer.ts";
export * from "./devices.ts";
export * from "./remoteSwitch.ts";
