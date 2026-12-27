/**
 * What the launcher reports about the codex-bots instance (`GET /v1/codex-bots`,
 * apps/openbots/src/control/codexBotsConfig.mjs codexBotsInfo) and its approval check
 * (`POST /v1/codex-bots/approval-check`). docs/hld/codex-bots.md.
 */
import { arrayOf, decodeWith, shape, str as isString } from "./decode.ts";
import type { ControlResult, Transport } from "./transport.ts";


export interface CodexBotsEnvironmentEntry {
  readonly name: string;
  readonly value: string;
}

export interface CodexBotsInfo {
  readonly instanceId: string;
  /** CODEX_HOME of the instance (<state>/codex-bots), never ~/.codex. */
  readonly codexHome: string;
  readonly configPath: string;
  /** config.toml exists (the launcher writes it before the instance is registered). */
  readonly configPresent: boolean;
  /** Changed since the launcher's last write (Codex adds trust entries, a wrapper may rewrite keys). */
  readonly configChanged: boolean;
  /** An auth.json exists in CODEX_HOME (never read), the Bots' own or the person's. Whether it is logged in is T3's call. */
  readonly authFilePresent: boolean;
  /** It is the person's own Codex sign-in, shared (the launcher's codexSignIn.mjs). False from an older launcher. */
  readonly sharedSignIn: boolean;
  /** The person's own sign-in is there and can't be shared: OpenBots can't keep the Bots' commands out of its folder. */
  readonly signInUnshareable: boolean;
  /** `CODEX_HOME=<dir> codex login`; the person's own `codex login` while their sign-in is shared. */
  readonly loginCommand: string;
  /** The instance's managed `launchArgs`. */
  readonly launchArgs: string;
  /** The instance's managed T3 `environment` entries (PATH, the home pointers, the host's extra environment, TMPDIR). */
  readonly providerEnvironment: ReadonlyArray<CodexBotsEnvironmentEntry>;
  /** An ensure's answer only, as BotsProviderInfo's: the launcher writes this instance's environment once its replies are done. */
  readonly instanceWaits?: boolean;
  /**
   * A dev launcher's `--with-codex`: false when it keeps codex-bots off, so Set up registers the
   * instance off instead of turning real Codex on; null in prod or from an older launcher.
   */
  readonly devWithCodex?: boolean | null;
  /** The `codex` T3 will run, as the last ensure found it (`wrapper`: not the native binary `$OPEN_BOTS_CODEX_NATIVE` names). */
  readonly codex: { readonly path: string; readonly realpath: string; readonly wrapper: boolean } | null;
  /**
   * The host's native Codex setting (`OPEN_BOTS_CODEX_NATIVE`) gone stale, e.g. a version manager
   * removed the version it names: `found` (OpenBots uses the newest one it could find; `note` says
   * which) or not (`note` names the setting to fix). Null or absent while it runs or is unset.
   */
  readonly native?: CodexNativeSetting | null;
  /**
   * The Codex the last ensure found is older than Codex Bots need (the launcher's codexFloor.mjs):
   * it refuses their config.toml, so every turn would fail. Null or absent while new enough or unknown.
   */
  readonly tooOld?: { readonly version: string; readonly floor: string } | null;
  /**
   * The offline suite's last pass vs the installed Codex binary (launcher codexVerify.mjs):
   * `verified`, `changed` (an update since) or `unverified` (never passed here). Only `verified`
   * allows "Allow this session" on a Codex Bot's command.
   */
  readonly verified: {
    readonly state: "verified" | "changed" | "unverified";
    readonly reason: string | null;
    readonly codexVersion: string | null;
    readonly passedAt: string | null;
    /** The command that stamps this computer's Codex (the launcher's: an install's names its folder), or null from an older launcher. */
    readonly command: string | null;
  };
  /**
   * Codex's own sandbox with the generated profile (`codex sandbox … true`, no model): null while
   * untried. `refused`: the bubblewrap Codex would run is one OpenBots does not take, so the launcher
   * stops every Codex Bot, whatever starts it, until that changes. `wrapperStuck`: the `codex` found
   * is a wrapper that doesn't start at all with the Bots' own home, so the sandbox was never reached.
   */
  readonly sandbox: { readonly available: boolean | null; readonly problem: string | null; readonly refused?: boolean; readonly wrapperStuck?: boolean };
  readonly readDenies: ReadonlyArray<string>;
  readonly hiddenSkills: number;
  /** Bot folders holding what Codex would load (`.codex/`, `.agents/`, AGENTS.override.md, `.git`): those Bots cannot run on Codex. */
  readonly codexConfigInFolder: ReadonlyArray<{ readonly folder: string; readonly names: ReadonlyArray<string> }>;
  readonly keptConfigKeys: ReadonlyArray<string>;
  readonly droppedConfigKeys: ReadonlyArray<string>;
  readonly problems: ReadonlyArray<string>;
  readonly ensuredAt: string | null;
  /**
   * Approval lookups since the launcher started: `read` found the model's call in the rollout,
   * `unread` did not (the card was then Deny only). A recent unread with no read after it means
   * Codex Bots can only deny commands and file changes (a Codex update changed its rollouts?).
   */
  readonly approvalChecks: {
    readonly read: number;
    readonly unread: number;
    readonly lastReadAt: string | null;
    readonly lastUnread: { readonly at: string; readonly kind: string; readonly reason: string } | null;
  };
}

/** A stale native-binary setting, as the launcher resolved it (codexVerify.mjs codexNativeResolution). */
export interface CodexNativeSetting {
  readonly setting: string;
  readonly found: boolean;
  /** The version found, and the one the setting names (or its path), when known. */
  readonly version: string | null;
  readonly configured: string | null;
  /** "Codex: using 0.166.0 (the configured 0.165.0 is gone)", or what to fix. */
  readonly note: string;
}

/** What accepting a codex-bots approval would do (the adapter's gate refuses all but sandboxed / allowed). */
export interface CodexApprovalCheckResult {
  readonly verdict: string;
  readonly reason: string;
  readonly paths?: ReadonlyArray<string>;
  /** "Allow this session" may be offered (a command: only on the binary the offline suite passed on). */
  readonly sessionAllowed: boolean;
}

/** The T3 instance Codex Bots run on (the adapter's CODEX_BOTS_INSTANCE_ID; a bot-web test compares them). */
export const CODEX_BOTS_INSTANCE_ID = "codex-bots";

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const str = (value: unknown, fallback = ""): string => (typeof value === "string" ? value : fallback);
const strs = (value: unknown): ReadonlyArray<string> => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []);

/** A launcher answer read defensively: missing or odd fields get their fail-closed defaults. */
export function normalizeCodexBotsInfo(raw: unknown): CodexBotsInfo {
  const value = isRecord(raw) ? raw : {};
  const codex = isRecord(value.codex) ? value.codex : null;
  const sandbox = isRecord(value.sandbox) ? value.sandbox : {};
  return {
    instanceId: str(value.instanceId, CODEX_BOTS_INSTANCE_ID),
    codexHome: str(value.codexHome),
    configPath: str(value.configPath),
    configPresent: value.configPresent === true,
    configChanged: value.configChanged === true,
    authFilePresent: value.authFilePresent === true,
    sharedSignIn: value.sharedSignIn === true,
    signInUnshareable: value.signInUnshareable === true,
    loginCommand: str(value.loginCommand),
    launchArgs: str(value.launchArgs),
    providerEnvironment: (Array.isArray(value.providerEnvironment) ? value.providerEnvironment : [])
      .filter((entry): entry is { name: string; value: string } => isRecord(entry) && typeof entry.name === "string" && typeof entry.value === "string")
      .map((entry) => ({ name: entry.name, value: entry.value })),
    instanceWaits: value.instanceWaits === true,
    devWithCodex: typeof value.devWithCodex === "boolean" ? value.devWithCodex : null,
    codex: codex === null ? null : { path: str(codex.path), realpath: str(codex.realpath), wrapper: codex.wrapper === true },
    native: (() => {
      const native = isRecord(value.native) ? value.native : null;
      if (native === null || typeof native.note !== "string" || native.note === "") return null;
      return {
        setting: str(native.setting, "OPEN_BOTS_CODEX_NATIVE"),
        found: native.found === true,
        version: typeof native.version === "string" ? native.version : null,
        configured: typeof native.configured === "string" ? native.configured : null,
        note: native.note,
      };
    })(),
    tooOld: (() => {
      const old = isRecord(value.tooOld) ? value.tooOld : null;
      return old !== null && typeof old.version === "string" && old.version !== "" && typeof old.floor === "string" && old.floor !== "" ? { version: old.version, floor: old.floor } : null;
    })(),
    verified: (() => {
      const verified = isRecord(value.verified) ? value.verified : {};
      const stamp = isRecord(verified.stamp) ? verified.stamp : {};
      const state = verified.state === "verified" || verified.state === "changed" ? verified.state : "unverified";
      return {
        state,
        reason: typeof verified.reason === "string" ? verified.reason : null,
        codexVersion: typeof stamp.codexVersion === "string" ? stamp.codexVersion : null,
        passedAt: typeof stamp.passedAt === "string" ? stamp.passedAt : null,
        command: typeof verified.command === "string" && verified.command.startsWith("npm run verify:codex-bots-offline") ? verified.command : null,
      };
    })(),
    sandbox: {
      available: typeof sandbox.available === "boolean" ? sandbox.available : null,
      problem: typeof sandbox.problem === "string" ? sandbox.problem : null,
      ...(sandbox.refused === true ? { refused: true } : {}),
      ...(sandbox.wrapperStuck === true ? { wrapperStuck: true } : {}),
    },
    readDenies: strs(value.readDenies),
    hiddenSkills: typeof value.hiddenSkills === "number" ? value.hiddenSkills : 0,
    codexConfigInFolder: (Array.isArray(value.codexConfigInFolder) ? value.codexConfigInFolder : [])
      .filter((entry): entry is { folder: string; names: unknown } => isRecord(entry) && typeof entry.folder === "string")
      .map((entry) => ({ folder: entry.folder, names: strs(entry.names) })),
    keptConfigKeys: strs(value.keptConfigKeys),
    droppedConfigKeys: strs(value.droppedConfigKeys),
    problems: strs(value.problems),
    ensuredAt: typeof value.ensuredAt === "string" ? value.ensuredAt : null,
    approvalChecks: (() => {
      const checks = isRecord(value.approvalChecks) ? value.approvalChecks : {};
      const last = isRecord(checks.lastUnread) ? checks.lastUnread : null;
      return {
        read: typeof checks.read === "number" ? checks.read : 0,
        unread: typeof checks.unread === "number" ? checks.unread : 0,
        lastReadAt: typeof checks.lastReadAt === "string" ? checks.lastReadAt : null,
        lastUnread: last === null ? null : { at: str(last.at), kind: str(last.kind), reason: str(last.reason) },
      };
    })(),
  };
}

/**
 * A readiness problem when the launcher's last approval lookup could not read the model's call
 * and none succeeded after it (the gate then offers only Deny); null otherwise.
 */
export function codexApprovalLookupProblem(info: Pick<CodexBotsInfo, "approvalChecks">): string | null {
  const last = info.approvalChecks.lastUnread;
  if (last === null) return null;
  if (info.approvalChecks.lastReadAt !== null && info.approvalChecks.lastReadAt >= last.at) return null;
  return `OpenBots couldn't read a Codex Bot's ${last.kind === "file-change" ? "file change" : "command"} from Codex's session log (${last.reason}), so it could only offer Deny. If this repeats, Codex may have changed its log format: run \`npm run verify:codex-bots-offline\`.`;
}

/** A launcher approval-check answer read defensively: anything odd is `unknown` (the gate then refuses). */
export function normalizeCodexApprovalCheck(raw: unknown): CodexApprovalCheckResult {
  const value = isRecord(raw) ? raw : {};
  const verdict = str(value.verdict, "unknown");
  return {
    verdict: verdict === "" ? "unknown" : verdict,
    reason: str(value.reason, "OpenBots gave no reason"),
    ...(Array.isArray(value.paths) ? { paths: strs(value.paths) } : {}),
    sessionAllowed: value.sessionAllowed === true,
  };
}

/**
 * What a Codex Bot's call did, read by the launcher from the rollout (`POST /v1/codex-bots/call-result`):
 * every file of a patch (T3's item keeps only the first, CP-03/CP-06), or a command's exit code and
 * the end of its output (null while unknown: Codex never closes an approved command its read-only
 * sandbox refused, RC3-03). Null when the launcher found no such call of the asking Bot.
 */
export type CodexCallResult =
  | { readonly kind: "file-change"; readonly paths: ReadonlyArray<string> }
  | { readonly kind: "command"; readonly exitCode: number | null; readonly output: string | null };

/** A launcher call-result answer read defensively: anything odd is null (the row stays as T3 has it). */
export function normalizeCodexCallResult(raw: unknown): CodexCallResult | null {
  const value = isRecord(raw) ? raw : {};
  if (value.found !== true) return null;
  if (value.kind === "file-change") return { kind: "file-change", paths: strs(value.paths) };
  if (value.kind !== "command") return null;
  return {
    kind: "command",
    exitCode: typeof value.exitCode === "number" && Number.isInteger(value.exitCode) ? value.exitCode : null,
    output: typeof value.output === "string" && value.output !== "" ? value.output : null,
  };
}

/** A batch answer (`{ results: { [callId]: … } }`) read defensively, each entry as `normalizeCodexCallResult`. */
export function normalizeCodexCallResults(raw: unknown): Readonly<Record<string, CodexCallResult | null>> {
  const results = isRecord(raw) && isRecord(raw.results) ? raw.results : {};
  return Object.fromEntries(Object.entries(results).map(([id, value]) => [id, normalizeCodexCallResult(value)]));
}

/** The control client's calls for this area (`makeControlClient` composes them). */
const folderCheck = decodeWith(shape<{ readonly botId: string; readonly names: ReadonlyArray<string> }>()({ botId: isString, names: arrayOf(isString) }));

export function codexBotsCalls({ segment, call, decoded }: Transport) {
  const codexInfo = async (pending: Promise<ControlResult<unknown>>): Promise<ControlResult<CodexBotsInfo>> => {
    const result = await pending;
    return result.ok ? { ok: true, value: normalizeCodexBotsInfo(result.value) } : result;
  };

  return {
    /** The codex-bots instance's CODEX_HOME and config as the launcher keeps them (docs/hld/codex-bots.md). */
    codexBots: () => codexInfo(call("GET", "/v1/codex-bots")),
    /** Creates CODEX_HOME and (re)writes its config.toml; run it before registering the instance. */
    /** `retrySandbox`: run Codex's sandbox trial again even if one just failed (Re-check, RC3-04). */
    ensureCodexBots: (options: { readonly retrySandbox?: boolean } = {}) => codexInfo(call("POST", "/v1/codex-bots/ensure", { json: options.retrySandbox === true ? { retrySandbox: true } : {} })),
    /** What Codex would load by itself from a Bot's folder (`.codex/`, `.agents/`, AGENTS.override.md, `.git`): checked before a send. */
    codexFolderCheck: (botId: string) => decoded(call("GET", `/v1/codex-bots/folder/${segment(botId)}`), folderCheck),
    /** What accepting a codex-bots approval would do: the model's own call, read from the session's rollout. */
    /** `folder`: the asking thread's Bot folder; the launcher answers only for a call its own session made. */
    codexApprovalCheck: async (input: { readonly callId: string; readonly kind: "command" | "file-change"; readonly folder: string; readonly prepare?: boolean }): Promise<ControlResult<CodexApprovalCheckResult>> => {
      const result = await call("POST", "/v1/codex-bots/approval-check", { json: input });
      return result.ok ? { ok: true, value: normalizeCodexApprovalCheck(result.value) } : result;
    },
    /** What a Codex Bot's call did (a patch's files, a command's exit code), from its rollout; null: no such call of this Bot. */
    codexCallResult: async (input: { readonly callId: string; readonly folder: string }): Promise<ControlResult<CodexCallResult | null>> => {
      const result = await call("POST", "/v1/codex-bots/call-result", { json: input });
      return result.ok ? { ok: true, value: normalizeCodexCallResult(result.value) } : result;
    },
    /** Several calls in one request on one scan budget (at most 20): null for an id the launcher found nothing for. */
    codexCallResults: async (input: { readonly callIds: ReadonlyArray<string>; readonly folder: string }): Promise<ControlResult<Readonly<Record<string, CodexCallResult | null>>>> => {
      const result = await call("POST", "/v1/codex-bots/call-result", { json: input });
      return result.ok ? { ok: true, value: normalizeCodexCallResults(result.value) } : result;
    },
  };
}
