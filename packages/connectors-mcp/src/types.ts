/**
 * Core domain types for the connectors adapter. Pure data: no Node APIs, no MCP transport, so the
 * same logic can back other surfaces later (Electron, mobile, Slack/Discord bridges).
 */

/** Side-effect classes, from least to most consequential. */
export const TOOL_CLASSES = ["read", "write", "outbound", "destructive", "financial"] as const;
export type ToolClass = (typeof TOOL_CLASSES)[number];

/** Severity rank used to pick a tool's primary class when several tags apply. */
export const CLASS_RANK: Readonly<Record<ToolClass, number>> = {
  read: 0,
  write: 1,
  outbound: 2,
  destructive: 3,
  financial: 4,
};

export const isToolClass = (value: unknown): value is ToolClass =>
  typeof value === "string" && (TOOL_CLASSES as readonly string[]).includes(value);

/** How the CLI permission layer treats a tool. Read tools run; everything else asks. */
export type Permission = "allow" | "ask" | "deny";

export const permissionFor = (cls: ToolClass): Exclude<Permission, "deny"> =>
  cls === "read" ? "allow" : "ask";

/** `interactive`: non-read tools run after the CLI's ask. `unattended`: non-read tools become proposals. */
export type ConnectorMode = "interactive" | "unattended";

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

/** Advisory MCP-style hints an app may declare. They never grant access by themselves. */
export interface ToolAnnotations {
  readonly title?: string;
  readonly readOnlyHint?: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
  readonly openWorldHint?: boolean;
}

/**
 * One entry of a Bot's app allowlist: an app slug, optionally pinned to one account ID, with the
 * classes of tools the Bot may use in that app (its ceiling). Tools above the ceiling are hidden
 * and denied. The default ceiling is read-only; `financial` is never implied.
 */
export interface AllowedApp {
  readonly slug: string;
  readonly account?: string;
  readonly classes: readonly ToolClass[];
}

/** Ceiling for an allowlist entry that names no classes. */
export const DEFAULT_APP_CLASSES: readonly ToolClass[] = ["read"];

/** Everything that scopes one adapter process to one Bot. */
export interface BotScope {
  readonly botId: string;
  readonly apps: readonly AllowedApp[];
  readonly mode: ConnectorMode;
}

/** Connection state reported by `connectors_status`. */
export type AppState = "connected" | "not_connected" | "unhealthy" | "not_installed" | "blocked";

export interface AppStatus {
  readonly app: string;
  readonly name?: string;
  readonly state: AppState;
  /** Exposed tools for this app (0 unless connected). */
  readonly tools: number;
  /** Short machine-readable reason, e.g. `AccountRequired`, `management_app`, `account_mismatch`. */
  readonly reason?: string;
  /** What the agent should tell the user. */
  readonly hint?: string;
  /** Optional deep link for the app's connect flow, from the configured template. */
  readonly connectUrl?: string;
}
