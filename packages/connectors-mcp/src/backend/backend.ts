/**
 * The seam between the adapter and whatever holds the user's connector credentials.
 *
 * The interface is deliberately narrow: list apps, list one app's tools, call one tool, and answer
 * an approval the backend raised. There is no way to deploy, link accounts, manage OAuth clients or
 * reach any other management surface through it, so nothing above this layer can do so by mistake.
 */
import type { JsonObject, JsonValue, ToolAnnotations } from "../types.ts";

/** An account requirement an app declares (names only; never credentials). */
export interface BackendRequirement {
  readonly name: string;
  readonly scope: "app" | "user";
  readonly provider: string;
}

export interface BackendApp {
  /** Stable backend identity, e.g. Executor's `app_…`. */
  readonly id: string;
  /** Readable address the Bot allowlist uses, e.g. `gmail`. */
  readonly slug: string;
  readonly name: string;
  readonly owner: string;
  readonly deployed: boolean;
  readonly requirements: readonly BackendRequirement[];
}

export interface BackendTool {
  /** The backend's tool name, e.g. Executor's dotted `users.messages.send`. */
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonObject;
  /** Backend kind: `true` for a query (read), otherwise a mutation. */
  readonly readOnly?: boolean;
  readonly title?: string;
  readonly tags?: readonly string[];
  readonly annotations?: ToolAnnotations;
  readonly meta?: JsonObject;
}

export interface ToolListing {
  readonly app: BackendApp;
  readonly tools: readonly BackendTool[];
  /** Requirement name -> account IDs the listing was evaluated with. */
  readonly accounts: Readonly<Record<string, readonly string[]>>;
  /** Routers or tool groups that failed to list; the app is degraded when non-empty. */
  readonly routerErrors: readonly string[];
}

export interface CallRequest {
  readonly appId: string;
  readonly tool: string;
  readonly input: JsonObject;
  /** The kind the catalog reported, so the backend can refuse a changed tool before running it. */
  readonly kind: "query" | "mutation";
  readonly signal?: AbortSignal;
}

/** What the backend saved for review when its approval policy asked. */
export interface PendingInvocation {
  readonly appId: string;
  readonly tool: string;
  readonly input: JsonValue;
  /** Requirement name -> account IDs the call would run with. */
  readonly accounts: Readonly<Record<string, readonly string[]>>;
}

export type CallOutcome =
  | { readonly status: "completed"; readonly value: JsonValue; readonly toolError?: boolean }
  | {
      readonly status: "approval-required";
      readonly requestId: string;
      readonly invocation: PendingInvocation;
      readonly prompt: string;
      readonly expiresAt: number;
    };

export type ResumeOutcome =
  | { readonly status: "completed"; readonly value: JsonValue; readonly toolError?: boolean }
  | { readonly status: "denied" | "cancelled" }
  | { readonly status: "failed"; readonly reason: string; readonly error?: BackendErrorInfo };

export interface BackendErrorInfo {
  /** Backend error tag, e.g. `AccountRequired`, `ToolBlocked`, `OAuthReconnectRequired`. */
  readonly tag: string;
  readonly message: string;
  readonly httpStatus?: number;
  /** Suggested next step the backend offers, safe to show the agent. */
  readonly recovery?: string;
}

export class BackendError extends Error {
  readonly info: BackendErrorInfo;
  constructor(info: BackendErrorInfo) {
    super(`${info.tag}: ${info.message}`);
    this.name = "BackendError";
    this.info = info;
  }
  get tag(): string {
    return this.info.tag;
  }
}

/** Error tags meaning "the user still has to connect an account". */
export const NOT_CONNECTED_TAGS: ReadonlySet<string> = new Set(["AccountRequired"]);
/** Error tags meaning "connected once, but needs attention (sign-in, provider failure, bad build)". */
export const UNHEALTHY_TAGS: ReadonlySet<string> = new Set([
  "OAuthReconnectRequired",
  "OAuthRenewalFailed",
  "AppProviderFailed",
  "AppEvaluationFailed",
  "ToolListingTimedOut",
  "AppNotDeployed",
  "DeploymentNotFound",
  "CredentialsError",
  "AccountNotFound",
  "AccountSelectionInvalid",
  "StorageError",
  "backend_unreachable",
  "backend_unauthorized",
]);

export interface ConnectorBackend {
  /** Short label for logs and status, e.g. `executor` or `fake`. */
  readonly kind: string;
  listApps(signal?: AbortSignal): Promise<readonly BackendApp[]>;
  listTools(app: BackendApp, signal?: AbortSignal): Promise<ToolListing>;
  callTool(request: CallRequest): Promise<CallOutcome>;
  /**
   * Answer an approval the backend raised for an earlier `callTool`. Only the gateway calls this,
   * and only for calls the CLI's permission gate already let through. It is never exposed as a tool.
   */
  resolveApproval(
    requestId: string,
    decision: "accept" | "decline",
    signal?: AbortSignal,
  ): Promise<ResumeOutcome>;
}
