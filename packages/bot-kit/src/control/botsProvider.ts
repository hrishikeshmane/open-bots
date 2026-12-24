/** The "bots" provider instance as the launcher manages it (`/v1/bots-provider`). */
import { record, records, strings, text } from "./shape.ts";
import type { ControlResult, Transport } from "./transport.ts";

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
  /**
   * A turn of the Bots ended with Claude refusing their sign-in (Claude Code's
   * `authentication_failed`), newer than their last sign-in and than the last turn that worked: when
   * (ISO). T3's own probe still says signed in then (the login file is there). Null otherwise, and
   * from an older launcher. Always set by `normalizeBotsProviderInfo`.
   */
  readonly signInRefused?: { readonly at: string } | null;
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
    /** True when all that is wrong is a check that ran out of time (nothing known to be missing); absent from an older launcher. */
    readonly timedOut?: boolean;
  };
  /**
   * The bots T3 instance's launcher-managed variables: `PATH`, built by the launcher (its checked
   * sandbox tools, root-owned system dirs, node's and claude's dirs only). Pass them to the
   * adapter's `ensureProviderInstance`.
   */
  readonly providerEnvironment: ReadonlyArray<{ readonly name: string; readonly value: string }>;
  /**
   * An ensure's answer only: the launcher holds this instance's environment until the replies under
   * way are done, and writes it then (a write ends them). Pass it to `ensureProviderInstance`.
   */
  readonly instanceWaits?: boolean;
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
  /**
   * The bots settings' size against what Claude reads, as of the last ensure (null: an older launcher,
   * or no ensure yet). `locked`: the full settings would be larger than `limit`, so every Bot is
   * locked down (no tools) until Bots are deleted; `full`: `bytes` passed `createLimit`, so a new Bot
   * is refused; `lockedFolders`: Bots locked down by their own folder's settings.
   */
  readonly settingsLimit?: { readonly bytes: number; readonly limit: number; readonly createLimit: number; readonly locked: boolean; readonly full: boolean; readonly lockedFolders: number } | null;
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
  /**
   * The server's settings a start found cut off and kept beside the new ones (`settings.json.cut-<time>`,
   * `file` as the launcher shows it, `~/` for the home; `at` ISO, or null), until the person deletes them.
   */
  readonly setAside?: ReadonlyArray<{ readonly file: string; readonly at: string | null }>;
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
/**
 * The launcher's one step with sudo for the sandbox (sandbox.mjs sandboxFix): "apparmor" lets
 * OpenBots' own sandbox tool through AppArmor's rule; "root-copy" puts it ahead of a distribution's
 * that is too old, or doesn't say its version, and changes nothing else.
 */
export interface SandboxFix {
  readonly id: "apparmor" | "root-copy";
  /** Run once by the person, on the computer, with sudo (OpenBots never runs sudo). */
  readonly command: string;
  readonly undo: string;
  readonly why: string;
}

/** A SandboxFix from the launcher's answer, or null for anything else (an older launcher sends none). */
export function sandboxFixOf(value: unknown): SandboxFix | null {
  if (value === null || typeof value !== "object") return null;
  const fix = value as Record<string, unknown>;
  if ((fix.id !== "apparmor" && fix.id !== "root-copy") || typeof fix.command !== "string" || !/^sudo sh \S/.test(fix.command) || /[\n\r]/.test(fix.command)) return null;
  return { id: fix.id, command: fix.command, undo: typeof fix.undo === "string" ? fix.undo : "", why: typeof fix.why === "string" ? fix.why : "" };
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
    signInRefused: typeof record(info.signInRefused).at === "string" ? { at: record(info.signInRefused).at as string } : null,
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
      timedOut: sandbox.timedOut === true && sandbox.available !== true,
    },
    providerEnvironment: records(info.providerEnvironment)
      .filter((entry) => typeof entry.name === "string" && typeof entry.value === "string")
      .map((entry) => ({ name: text(entry.name), value: text(entry.value) })),
    instanceWaits: info.instanceWaits === true,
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
    settingsLimit: (() => {
      if (info.settingsLimit === null || typeof info.settingsLimit !== "object") return null;
      const size = record(info.settingsLimit);
      const count = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0);
      const bytes = count(size.bytes);
      const createLimit = count(size.createLimit);
      return { bytes, limit: count(size.limit), createLimit, locked: size.locked === true, full: size.locked === true || (createLimit > 0 && bytes > createLimit), lockedFolders: count(size.lockedFolders) };
    })(),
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
    setAside: records(info.setAside)
      .filter((entry) => typeof entry.file === "string" && entry.file !== "")
      .map((entry) => ({ file: text(entry.file), at: typeof entry.at === "string" ? entry.at : null })),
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

/** The control client's calls for this area (`makeControlClient` composes them). */
export function botsProviderCalls({ call }: Transport) {
  const botsInfo = async (pending: Promise<ControlResult<unknown>>): Promise<ControlResult<BotsProviderInfo>> => {
    const result = await pending;
    return result.ok ? { ok: true, value: normalizeBotsProviderInfo(result.value) } : result;
  };

  return {
    botsProvider: () => botsInfo(call("GET", "/v1/bots-provider")),
    /** Creates the dir if needed and (re)writes its settings.json; idempotent. */
    ensureBotsProvider: () => botsInfo(call("POST", "/v1/bots-provider/ensure", { json: {} })),
    /** Replaces the launcher-managed connector ask rules (`mcp__<server>__<tool>`); user rules stay. */
    setConnectorAskRules: (rules: ReadonlyArray<string>) =>
      botsInfo(call("PUT", "/v1/bots-provider/ask-rules", { json: { rules } })),
    /** Patches the super-user options and rewrites the settings. */
    setBotsProviderOptions: (options: Partial<Pick<BotsProviderOptions, "sandbox" | "userMcpServers" | "unsandboxedConnectors">> & { readonly confirm?: string }) =>
      botsInfo(call("PUT", "/v1/bots-provider/options", { json: options })),
  };
}
