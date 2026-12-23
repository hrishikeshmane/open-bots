/** Apps for Bots: each Bot's connector grants (`/v1/connectors`) and Executor (`/v1/executor`). */
import type { ConnectorSandboxPolicy } from "./botsProvider.ts";
import { arrayOf, bool, bytes, decodeWith, type Guard, int, literal, nullable, num, optional, or, recordOf, shape, str, unknown } from "./decode.ts";
import type { Transport } from "./transport.ts";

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
  /** The sign-in this was (`SignInStart`'s `connection`). */
  readonly connection?: string;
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

// ---------------------------------------------------------------- decoders (Transport.decoded)

const toolClass = literal("read", "write", "outbound", "destructive", "financial");
const mode = nullable(literal("managed", "external", "fake"));
const accountRef = shape<{ readonly id: string; readonly label: string }>()({ id: str, label: str });
const failedBots = arrayOf(shape<{ readonly botId: string; readonly error: string }>()({ botId: str, error: str }));
const deleted = decodeWith(shape<{ readonly deleted: boolean }>()({ deleted: bool }));

type AllowlistApp = ConnectorAllowlist["apps"][number];
const isAllowlist = shape<ConnectorAllowlist>()({
  version: literal(1),
  apps: arrayOf(shape<AllowlistApp>()({ slug: str, account: optional(str), classes: arrayOf(toolClass), off: optional(arrayOf(str)) })),
});

const isTurnOn = shape<ExecutorTurnOn>()({
  state: literal("idle", "starting", "on", "failed"),
  error: nullable(str),
  at: nullable(str),
  progress: optional(nullable(num)),
  reason: optional(nullable(literal("host", "install", "start", "port"))),
});

type Sidecar = NonNullable<ExecutorStatus["sidecar"]>;
const isExecutorStatus = shape<ExecutorStatus>()({
  configured: bool,
  off: optional(bool),
  mode,
  url: nullable(str),
  version: nullable(str),
  reachable: bool,
  error: nullable(str),
  keyFile: nullable(shape<NonNullable<ExecutorStatus["keyFile"]>>()({ path: str, ok: bool, problem: nullable(str) })),
  dataDir: nullable(str),
  protection: nullable(shape<NonNullable<ExecutorStatus["protection"]>>()({ ok: bool, uncovered: arrayOf(str), settings: nullable(str) })),
  sidecar: nullable(
    shape<Sidecar>()({
      running: bool,
      pid: nullable(int),
      restarts: int,
      quickFailures: optional(int),
      gaveUp: optional(bool),
      lastExit: optional(nullable(shape<NonNullable<Sidecar["lastExit"]>>()({ code: nullable(int), signal: nullable(str), at: str }))),
      log: str,
      keys: optional(nullable(shape<NonNullable<Sidecar["keys"]>>()({ storage: nullable(literal("file", "env", "new")), problem: nullable(str) }))),
    }),
  ),
  findings: arrayOf(shape<ExecutorStatus["findings"][number]>()({ id: str, level: literal("info", "warn"), message: str })),
  problems: arrayOf(str),
  hostProblem: optional(nullable(str)),
  compat: optional(nullable(shape<NonNullable<ExecutorStatus["compat"]>>()({ glibc: str, line: str }))),
  turnOn: optional(isTurnOn),
  heldApps: optional(arrayOf(shape<NonNullable<ExecutorStatus["heldApps"]>[number]>()({ slug: str, appId: str, name: str, at: nullable(str) }))),
});

const isIcon = shape<AppIcon>()({ url: str, theme: nullable(literal("light", "dark")) });
const customKind = literal("mcp", "openapi");
const isAvailableApps = shape<AvailableApps>()({
  version: literal(1),
  configured: bool,
  mode,
  entries: arrayOf(
    shape<AvailableAppEntry>()({
      id: str,
      package: str,
      name: str,
      description: str,
      category: nullable(str),
      rank: optional(num),
      auth: arrayOf(shape<AvailableAppEntry["auth"][number]>()({ method: optional(str), kind: literal("oauth2", "secrets"), label: nullable(str) })),
      icons: optional(arrayOf(isIcon)),
      added: bool,
    }),
  ),
  custom: arrayOf(customKind),
  allowLocal: optional(bool),
  at: str,
});

const addedFields = {
  app: shape<AddedApp["app"]>()({ id: str, slug: str, name: str, needsAccount: bool }),
  granted: arrayOf(str),
  localOrigin: optional(str),
};
const isAddedApp = shape<AddedApp>()(addedFields);
const isAddedCustomApp = shape<AddedCustomApp>()({
  ...addedFields,
  kind: optional(customKind),
  tools: optional(nullable(int)),
  keySent: optional(nullable(shape<NonNullable<AddedCustomApp["keySent"]>>()({ in: literal("header", "query"), name: str, host: optional(str) }))),
  keyChecked: optional(bool),
});

const isSignInField = shape<SignInField>()({ name: str, label: str, secret: bool, required: bool, hint: nullable(str), pattern: optional(str) });
const family = literal("google", "microsoft");
const isSignInMethod = shape<SignInMethod>()({
  method: str,
  type: literal("oauth2", "secrets"),
  label: str,
  fields: optional(arrayOf(isSignInField)),
  family: optional(family),
  issuer: optional(str),
  grant: optional(literal("client_credentials")),
});
const isCatalogApp = shape<CatalogApp>()({
  id: str,
  slug: str,
  name: str,
  state: literal("connected", "not_connected", "unhealthy", "not_installed", "blocked"),
  status: optional(literal("connected", "not_signed_in", "signed_out", "down", "not_deployed", "no_sign_in", "blocked")),
  icons: optional(arrayOf(isIcon)),
  copiedFrom: optional(nullable(str)),
  reason: optional(str),
  requirements: arrayOf(
    shape<CatalogRequirement>()({
      name: str,
      scope: literal("app", "user"),
      provider: str,
      providerName: str,
      cardinality: optional(literal("one", "many")),
      methods: arrayOf(isSignInMethod),
    }),
  ),
  accounts: arrayOf(
    shape<CatalogAccount>()({
      requirement: str,
      id: str,
      label: str,
      method: nullable(str),
      signIn: optional(nullable(literal("saved", "reconnect", "unavailable"))),
      health: optional(nullable(literal("healthy", "credentials_rejected", "forbidden", "upstream_unavailable", "check_failed"))),
    }),
  ),
  tools: arrayOf(shape<CatalogTool>()({ name: str, qualifiedName: str, appTool: str, title: str, class: toolClass, kind: literal("query", "mutation") })),
  filtered: arrayOf(shape<CatalogApp["filtered"][number]>()({ name: str, appTool: str, class: toolClass, reason: str })),
  classes: shape<CatalogApp["classes"]>()({ read: int, write: int, outbound: int, destructive: int, financial: int }),
});
const isCatalog = shape<ExecutorCatalog>()({ version: literal(1), configured: bool, mode, apps: arrayOf(isCatalogApp), error: optional(str), at: str });

type SignInOf<K extends SignInStart["kind"]> = Extract<SignInStart, { readonly kind: K }>;
const isSignInStart: Guard<SignInStart> = or(
  or(
    shape<SignInOf<"redirect">>()({ kind: literal("redirect"), connection: str, authorizationUrl: str, expiresAt: nullable(str), redirectUri: str }),
    shape<SignInOf<"completed">>()({ kind: literal("completed"), connection: str, account: accountRef }),
  ),
  or(
    shape<SignInOf<"fields">>()({ kind: literal("fields"), connection: str, method: str, label: str, fields: arrayOf(isSignInField), providerName: str, expiresAt: nullable(str) }),
    shape<SignInOf<"client-required">>()({ kind: literal("client-required"), connection: str, method: str, family: nullable(family), issuer: nullable(str), redirectUri: str, providerName: str }),
  ),
);
const isSignInDone = shape<SignInDone>()({ account: accountRef, app: optional(nullable(str)), appName: optional(nullable(str)), connection: optional(str) });
const signInKeys = decodeWith(
  shape<{ readonly keys: ReadonlyArray<SignInKey> }>()({
    keys: arrayOf(shape<SignInKey>()({ family, clientId: str, issuers: arrayOf(str), ids: arrayOf(str), hasSecret: bool, createdAt: nullable(str) })),
  }),
);
const connectionState = decodeWith(
  shape<ConnectionState>()({
    connection: str,
    state: literal("pending", "completed", "expired", "cancelled"),
    app: optional(nullable(str)),
    requirement: optional(nullable(str)),
    account: optional(accountRef),
    failure: optional(str),
  }),
);

const isGrantResult = shape<GrantResult>()({
  botId: str,
  allowlist: isAllowlist,
  snapshot: str,
  apps: arrayOf(
    shape<GrantResult["apps"][number]>()({
      app: str,
      name: optional(str),
      state: literal("connected", "not_connected", "unhealthy", "not_installed", "blocked"),
      tools: int,
      reason: optional(str),
    }),
  ),
  tools: shape<GrantResult["tools"]>()({ read: int, ask: int }),
  mcpJson: str,
  otherServers: arrayOf(str),
  uncoveredDenies: arrayOf(str),
  rules: shape<GrantResult["rules"]>()({ ask: int, allow: int, pins: int }),
});
const isRevokeResult = shape<RevokeResult>()({ deleted: bool, uninstalled: bool, mcpJson: nullable(str), archivedAudit: optional(nullable(str)) });

type OverviewBot = ConnectorsOverview["bots"][number];
const isOverview = shape<ConnectorsOverview>()({
  bots: arrayOf(
    shape<OverviewBot>()({
      botId: str,
      allowlist: nullable(isAllowlist),
      installed: bool,
      snapshot: nullable(str),
      installedAt: nullable(str),
      problem: nullable(str),
      paused: optional(nullable(literal("sandbox", "mcp_json_changed", "above_ceiling", "app_held"))),
    }),
  ),
  policy: optional(
    shape<NonNullable<ConnectorsOverview["policy"]>>()({
      nonReadAllowed: bool,
      sandboxed: bool,
      unsandboxedOptIn: bool,
      available: optional(bool),
      required: optional(bool),
      escapes: optional(arrayOf(str)),
      warning: str,
      confirm: str,
      missing: optional(arrayOf(str)),
    }),
  ),
  toolsOff: optional(recordOf(arrayOf(str))),
});

const isAuditEntry = shape<ConnectorAuditEntry>()({
  ts: str,
  bot: optional(str),
  mode: optional(str),
  tool: str,
  app: optional(str),
  appTool: optional(str),
  class: optional(toolClass),
  inputHash: optional(str),
  editedFrom: optional(str),
  decision: literal("auto", "approved", "proposed", "refused"),
  result: literal("ok", "tool_error", "error", "denied", "proposal", "refused", "pending"),
  phase: optional(literal("intent", "outcome")),
  callId: optional(str),
  client: optional(str),
  backendApproval: optional(literal("none", "accepted", "declined")),
  errorCode: optional(str),
  durationMs: optional(num),
});
const isAuditPage = shape<ConnectorAuditPage>()({
  entries: arrayOf(isAuditEntry),
  total: int,
  truncated: bool,
  file: str,
  archived: optional(bool),
  archivedAt: optional(nullable(str)),
  chain: optional(
    shape<NonNullable<ConnectorAuditPage["chain"]>>()({ status: literal("verified", "altered", "unchained", "too_large"), breaks: arrayOf(str), chained: int, unchained: int }),
  ),
});

const connectors = {
  state: decodeWith(shape<ConnectorsState>()({ botId: str, allowlist: nullable(isAllowlist), manifest: unknown, bundle: arrayOf(shape<ConnectorsState["bundle"][number]>()({ name: str, size: int })) })),
  revoked: decodeWith(isRevokeResult),
  edit: decodeWith(shape<{ readonly expiresAt: string; readonly fields: ReadonlyArray<string> }>()({ expiresAt: str, fields: arrayOf(str) })),
  grants: decodeWith(or(isGrantResult, isRevokeResult)),
  overview: decodeWith(isOverview),
  toolsOff: decodeWith(
    shape<{ readonly slug: string; readonly off: ReadonlyArray<string>; readonly refreshed: ReadonlyArray<string>; readonly failed: ReadonlyArray<{ readonly botId: string; readonly error: string }> }>()({
      slug: str,
      off: arrayOf(str),
      refreshed: arrayOf(str),
      failed: failedBots,
    }),
  ),
  refreshed: decodeWith(shape<{ readonly refreshed: ReadonlyArray<string>; readonly failed: ReadonlyArray<{ readonly botId: string; readonly error: string }> }>()({ refreshed: arrayOf(str), failed: failedBots })),
  audit: decodeWith(isAuditPage),
};

const executor = {
  status: decodeWith(isExecutorStatus),
  catalog: decodeWith(isCatalog),
  signIn: decodeWith(isSignInStart),
  signInDone: decodeWith(isSignInDone),
  renamed: decodeWith(shape<{ readonly account: { readonly id: string; readonly label: string } }>()({ account: accountRef })),
  disconnected: decodeWith(shape<DisconnectResult>()({ unlinked: bool, deleted: bool, revocation: nullable(literal("automatic", "manual")), problem: optional(str) })),
  turnOn: decodeWith(isTurnOn),
  remote: decodeWith(shape<RemoteExecutorResult>()({ state: literal("coming_soon"), host: str, message: str })),
  available: decodeWith(isAvailableApps),
  added: decodeWith(isAddedApp),
  addedCustom: decodeWith(isAddedCustomApp),
  removed: decodeWith(
    shape<RemovedApp>()({
      removed: shape<RemovedApp["removed"]>()({ id: str, slug: str, name: str }),
      bots: arrayOf(str),
      failed: failedBots,
      accounts: optional(int),
    }),
  ),
  released: decodeWith(shape<{ readonly released: string }>()({ released: str })),
};

/** The control client's calls for this area (`makeControlClient` composes them). */
export function connectorsCalls({ segment, call, decoded }: Transport) {
  return {
    connectors: (botId: string) => decoded(call("GET", `/v1/connectors/${segment(botId)}`), connectors.state),
    /** Revokes every app of a Bot: its `.mcp.json` entry, rules bundle and connector state; the rules are recomputed. */
    removeConnectors: (botId: string) => decoded(call("DELETE", `/v1/connectors/${segment(botId)}`), connectors.revoked),
    /**
     * A draft edited in place: hands the owner's text to the launcher BEFORE the card's Allow, bound
     * to the Bot, the tool and the call's original arguments (one-shot, 2 minutes). The Bot's
     * connectors adapter sends it when exactly that call arrives (connectors-mcp edits.ts).
     */
    handOverDraftEdit: (botId: string, edit: { readonly tool: string; readonly input: Readonly<Record<string, unknown>>; readonly fields: Readonly<Record<string, string>> }) =>
      decoded(call("POST", `/v1/connectors/${segment(botId)}/edits`, { json: edit }), connectors.edit),
    /** Drops a handed-over edit again (the Allow after it failed). */
    dropDraftEdit: (botId: string, edit: { readonly tool: string; readonly input: Readonly<Record<string, unknown>> }) =>
      decoded(call("DELETE", `/v1/connectors/${segment(botId)}/edits`, { json: edit }), deleted),
    /**
     * Applies a Bot's grant end to end (the launcher writes the allowlist, generates the rules
     * bundle, installs the `.mcp.json` entry and the managed rules). An empty `apps` revokes all.
     */
    applyGrants: (botId: string, allowlist: ConnectorAllowlist) =>
      decoded(call("PUT", `/v1/connectors/${segment(botId)}/grants`, { json: allowlist }), connectors.grants),
    /** Every Bot's grant and whether it is installed. */
    connectorsOverview: () => decoded(call("GET", "/v1/connectors"), connectors.overview),
    /** Turns an app's tools off for every Bot (`off`: Executor tool names; empty turns all on), then regenerates its Bots. */
    setToolsOff: (slug: string, off: ReadonlyArray<string>) =>
      decoded(call("PUT", "/v1/connectors/tools-off", { json: { slug, off } }), connectors.toolsOff),
    /** Regenerates installed Bots (granted `app`, or all), e.g. after an account changed. */
    refreshConnectors: (app?: string) =>
      decoded(call("POST", "/v1/connectors/refresh", { json: app === undefined ? {} : { app } }), connectors.refreshed),
    /** The Bot's connector audit, newest first. */
    connectorAudit: (botId: string, limit = 50) => decoded(call("GET", `/v1/connectors/${segment(botId)}/audit?limit=${Math.max(1, Math.min(500, Math.trunc(limit)))}`), connectors.audit),
    /** Executor as the launcher sees it (never its key). */
    executor: () => decoded(call("GET", "/v1/executor"), executor.status),
    /** Every grantable app with requirements, linked accounts and classed tools. */
    executorCatalog: (options: { readonly fresh?: boolean } = {}) => decoded(call("GET", `/v1/executor/catalog${options.fresh ? "?fresh=1" : ""}`), executor.catalog),
    /** Starts signing in to an app requirement (`account`: that account again; `method`: a key instead of the browser). */
    signIn: (input: { readonly app: string; readonly requirement: string; readonly method?: string; readonly account?: string; readonly label?: string; readonly origin?: string }) =>
      decoded(call("POST", "/v1/executor/sign-in", { json: input }), executor.signIn),
    /** Our return page's URL (`/apps/callback?code=…&state=…`) → the account. */
    completeSignIn: (callbackUrl: string) => decoded(call("POST", "/v1/executor/sign-in/complete", { json: { callbackUrl } }), executor.signInDone),
    /** A key or credentials for a `fields` sign-in (`check: false`: Connect anyway, unchecked). */
    submitSignIn: (input: { readonly connection: string; readonly method: string; readonly fields: Readonly<Record<string, string>>; readonly label?: string; readonly check?: boolean }) =>
      decoded(call("POST", "/v1/executor/sign-in/submit", { json: input }), executor.signInDone),
    signInKeys: () => decoded(call("GET", "/v1/executor/sign-in-keys"), signInKeys),
    saveSignInKey: (family: "google" | "microsoft", input: { readonly clientId: string; readonly clientSecret: string }) =>
      decoded(call("PUT", `/v1/executor/sign-in-keys/${family}`, { json: input }), signInKeys),
    removeSignInKey: (family: "google" | "microsoft") => decoded(call("DELETE", `/v1/executor/sign-in-keys/${family}`), signInKeys),
    renameAccount: (id: string, label: string) => decoded(call("POST", `/v1/executor/accounts/${segment(id)}/rename`, { json: { label } }), executor.renamed),
    connection: (id: string) => decoded(call("GET", `/v1/executor/connections/${segment(id)}`), connectionState),
    /**
     * Cancels a sign-in. One that finished just before is undone; `completed` (with its account) when it can't be,
     * or with `keep` (a time limit's cancel, not a person's).
     */
    cancelConnection: (id: string, { keep = false }: { readonly keep?: boolean } = {}) => decoded(call("POST", `/v1/executor/connections/${segment(id)}/cancel`, { json: keep ? { keep } : {} }), connectionState),
    /** Unlinks an account from an app (and deletes it from Executor's vault when nothing else uses it). */
    disconnectAccount: (input: { readonly app: string; readonly requirement: string; readonly account: string; readonly scope?: "app" | "user" }) =>
      decoded(call("POST", "/v1/executor/disconnect", { json: input }), executor.disconnected),
    /** Turn on apps: the launcher sets up (managed) and starts Executor in the background; poll `executor()` for `turnOn`. */
    turnOnExecutor: () => decoded(call("POST", "/v1/executor/turn-on", { json: {} }), executor.turnOn),
    /** Apps on another computer (user@host): coming soon. */
    remoteExecutor: (host: string) => decoded(call("POST", "/v1/executor/remote", { json: { host } }), executor.remote),
    /** Executor's own catalog of apps to add (empty when Executor has no catalog feed). */
    availableApps: () => decoded(call("GET", "/v1/executor/available"), executor.available),
    /** An app icon's bytes (`/v1/executor/icons/<file>`, an `AppIcon.url`), read with the bearer: bot-web shows it from a blob. */
    executorIcon: (url: string) => (/^\/v1\/executor\/icons\/[0-9a-f]{16}\.(svg|png|webp)$/.test(url) ? decoded(call("GET", url), bytes) : Promise.resolve({ ok: false as const, status: 400, error: "not an app icon" })),
    /** Adds an app from Executor's catalog (grants it to no Bot). */
    addCatalogApp: (input: { readonly entry: string; readonly name?: string }) => decoded(call("POST", "/v1/executor/apps", { json: input }), executor.added),
    /** Adds your own API: an OpenAPI spec or an MCP server by its address, with its key if it needs one (grants it to no Bot). */
    addCustomApp: (input: { readonly name: string; readonly url: string; readonly kind?: CustomApiKind; readonly key?: string; readonly keyHost?: string }) => decoded(call("POST", "/v1/executor/apps/custom", { json: input }), executor.addedCustom),
    /** Removes an app from Executor; every Bot granted it loses it first (a failed delete: 502 `delete_failed`, `detail` names them). */
    removeApp: (id: string) => decoded(call("POST", "/v1/executor/apps/remove", { json: { id } }), executor.removed),
    /** Gives a held-back slug back once its app is gone from Executor (409 `still_there` before). */
    releaseHeldApp: (slug: string) => decoded(call("POST", "/v1/executor/held/release", { json: { slug } }), executor.released),
    getBundleFile: (botId: string, name: string) =>
      decoded(call("GET", `/v1/connectors/${segment(botId)}/bundle/${segment(name)}`), bytes),
    removeBundleFile: (botId: string, name: string) =>
      decoded(call("DELETE", `/v1/connectors/${segment(botId)}/bundle/${segment(name)}`), deleted),
  };
}
