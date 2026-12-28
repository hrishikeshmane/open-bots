/**
 * ConnectorBackend over Executor v2's local HTTP API (`executor serve`, loopback, bearer key).
 *
 * Contract source: Executor `packages/sdk/src/contracts/{tools,apps}.ts` at `executor@2.0.0-beta.37` (unchanged through beta.87).
 * Only four endpoints are reachable from this client; every other path, including the whole
 * management surface (deploy, accounts, OAuth clients, schedules, webhooks…), is refused before a
 * request is built. The bearer key is read from a file and kept in a private field; it is never
 * logged, echoed or returned.
 */
import { readFileSync } from "node:fs";
import {
  BackendError,
  type BackendApp,
  type BackendErrorInfo,
  type BackendRequirement,
  type BackendTool,
  type CallOutcome,
  type CallRequest,
  type ConnectorBackend,
  type PendingInvocation,
  type ResumeOutcome,
  type ToolListing,
} from "./backend.ts";
import type { JsonObject, JsonValue, ToolAnnotations } from "../types.ts";

/** The only (method, path) pairs this client will ever send. */
const ALLOWED_ENDPOINTS: ReadonlySet<string> = new Set([
  "GET /v1/apps",
  "GET /v1/tools",
  "POST /v1/tools/call",
  "POST /v1/tools/resume",
]);

/** Owners whose apps are never exposed: the host's bundled management app lives here. */
export const EXECUTOR_MANAGEMENT_OWNERS: ReadonlySet<string> = new Set(["executor-local"]);

export interface ExecutorBackendOptions {
  /** Base URL, e.g. `http://127.0.0.1:4312`. Must be loopback unless `allowRemote`. */
  readonly url: string;
  /** Path to a file holding only the bearer key. Executor's keys.json is refused. */
  readonly keyFile: string;
  /** Allow an `https:` non-loopback URL (Executor Cloud / self-host). Default false. */
  readonly allowRemote?: boolean;
  /** Per-request timeout. Calls that wait on upstream services may take a while. */
  readonly timeoutMs?: number;
  /** The managed vault's (its connections checked as they open: cli.ts), and tests'. */
  readonly fetch?: typeof globalThis.fetch;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

/** Validate the Executor URL: loopback http(s) only, unless remote access is explicitly allowed. */
export const validateExecutorUrl = (raw: string, allowRemote = false): URL => {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Executor URL is not a valid URL`);
  }
  if (url.username !== "" || url.password !== "") throw new Error("Executor URL must not embed credentials");
  if (url.search !== "" || url.hash !== "") throw new Error("Executor URL must not have a query or fragment");
  const loopback = LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol === "http:" && loopback) return url;
  if (url.protocol === "https:" && (loopback || allowRemote)) return url;
  throw new Error(
    allowRemote
      ? "Executor URL must be http(s) on loopback or https"
      : "Executor URL must be loopback (127.0.0.1, localhost or [::1]); remote Executors need --allow-remote-executor and https",
  );
};

/** Read the bearer key from a file that holds only that key (one line, 32+ characters). */
export const readExecutorKey = (path: string): string => {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    throw new Error(`Cannot read the Executor key file (${(error as NodeJS.ErrnoException).code ?? "error"})`);
  }
  const key = text.trim();
  if (key.startsWith("{")) {
    // Executor's keys.json also holds the account encryption key; never point the adapter at it.
    throw new Error("The Executor key file must hold only the API key (not Executor's keys.json, which also holds the encryption key)");
  }
  if (key.length < 32 || /\s/.test(key)) {
    throw new Error("The Executor key file does not contain a valid key (32+ characters, no whitespace)");
  }
  return key;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/** Requirement name -> account IDs, from Executor's `{ app: {...}, user?: {...} }` selection. */
const flattenAccounts = (value: unknown): Record<string, string[]> => {
  const out: Record<string, string[]> = {};
  if (!isRecord(value)) return out;
  for (const scope of ["app", "user"] as const) {
    const slots = value[scope];
    if (!isRecord(slots)) continue;
    for (const [slot, ids] of Object.entries(slots)) {
      const list = Array.isArray(ids) ? ids : [ids];
      const accountIds: string[] = [];
      for (const entry of list) {
        // Listings carry bare IDs; saved invocations carry `{ id, owner, provider, method }`.
        if (typeof entry === "string") accountIds.push(entry);
        else if (isRecord(entry) && typeof entry.id === "string") accountIds.push(entry.id);
      }
      out[slot] = [...(out[slot] ?? []), ...accountIds];
    }
  }
  return out;
};

const parseApp = (raw: unknown): BackendApp | undefined => {
  if (!isRecord(raw)) return undefined;
  const id = str(raw.id);
  const slug = str(raw.slug);
  if (id === undefined || slug === undefined) return undefined;
  const requirements: BackendRequirement[] = [];
  const reqs = isRecord(raw.requirements) ? raw.requirements.accounts : undefined;
  if (isRecord(reqs)) {
    for (const [name, req] of Object.entries(reqs)) {
      if (!isRecord(req)) continue;
      requirements.push({
        name,
        scope: req.scope === "app" ? "app" : "user",
        provider: str(req.provider) ?? "",
      });
    }
  }
  return {
    id,
    slug,
    name: str(raw.name) ?? slug,
    owner: str(raw.owner) ?? "",
    // `activeVersion` after beta.18 (deployments became versions); `activeDeployment` is the legacy key Executor still sends.
    deployed: (raw.activeVersion ?? raw.activeDeployment ?? null) !== null,
    requirements,
  };
};

const parseAnnotations = (raw: unknown): ToolAnnotations | undefined => {
  if (!isRecord(raw)) return undefined;
  const out: { -readonly [K in keyof ToolAnnotations]: ToolAnnotations[K] } = {};
  if (typeof raw.title === "string") out.title = raw.title;
  for (const key of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const) {
    if (typeof raw[key] === "boolean") out[key] = raw[key];
  }
  return out;
};

const parseTool = (raw: unknown): BackendTool | undefined => {
  if (!isRecord(raw)) return undefined;
  const name = str(raw.name);
  if (name === undefined || name.length === 0) return undefined;
  const annotations = parseAnnotations(raw.annotations);
  return {
    name,
    description: str(raw.description) ?? "",
    inputSchema: isRecord(raw.inputSchema) ? (raw.inputSchema as JsonObject) : { type: "object" },
    ...(typeof raw.readOnly === "boolean" ? { readOnly: raw.readOnly } : {}),
    ...(typeof raw.title === "string" ? { title: raw.title } : {}),
    ...(Array.isArray(raw.tags) ? { tags: raw.tags.filter((t): t is string => typeof t === "string") } : {}),
    ...(annotations === undefined ? {} : { annotations }),
    ...(isRecord(raw._meta) ? { meta: raw._meta as JsonObject } : {}),
  };
};

/** Map an Executor error body to safe fields. Recovery `instructions` are dropped on purpose:
 * they often point at Executor management tools this adapter never exposes. */
const errorInfo = (status: number, body: unknown): BackendErrorInfo => {
  const fallbackTag = status === 401 || status === 403 ? "backend_unauthorized" : `http_${status}`;
  const tag = (isRecord(body) ? str(body._tag) : undefined) ?? fallbackTag;
  const message = (isRecord(body) ? str(body.message) : undefined) ?? `Executor returned HTTP ${status}`;
  const recovery = isRecord(body) && isRecord(body.recovery) ? str(body.recovery.action) : undefined;
  return {
    tag,
    message: message.slice(0, 2000),
    httpStatus: status,
    ...(recovery === undefined ? {} : { recovery: recovery.slice(0, 500) }),
  };
};

export class ExecutorBackend implements ConnectorBackend {
  readonly kind = "executor";
  readonly #base: URL;
  readonly #key: string;
  readonly #timeoutMs: number;
  readonly #fetch: typeof globalThis.fetch;

  constructor(options: ExecutorBackendOptions) {
    this.#base = validateExecutorUrl(options.url, options.allowRemote ?? false);
    this.#key = readExecutorKey(options.keyFile);
    this.#timeoutMs = options.timeoutMs ?? 10 * 60 * 1000;
    this.#fetch = options.fetch ?? globalThis.fetch;
  }

  /** Never let the key reach logs through util.inspect or JSON.stringify. */
  toJSON(): Record<string, string> {
    return { kind: this.kind, url: this.#base.origin };
  }
  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return `ExecutorBackend(${this.#base.origin})`;
  }

  async #request(
    method: "GET" | "POST",
    path: string,
    options: { query?: Record<string, string>; body?: unknown; signal?: AbortSignal } = {},
  ): Promise<unknown> {
    if (!ALLOWED_ENDPOINTS.has(`${method} ${path}`)) {
      // Defense in depth: nothing in this package should ever ask for another endpoint.
      throw new BackendError({ tag: "endpoint_not_allowed", message: `${method} ${path} is not allowed` });
    }
    const url = new URL(path, this.#base);
    for (const [key, value] of Object.entries(options.query ?? {})) url.searchParams.set(key, value);
    const signals = [AbortSignal.timeout(this.#timeoutMs)];
    if (options.signal !== undefined) signals.push(options.signal);
    let response: Response;
    try {
      response = await this.#fetch(url, {
        method,
        headers: {
          authorization: `Bearer ${this.#key}`,
          accept: "application/json",
          ...(options.body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        // Never forward the bearer key to another origin.
        redirect: "error",
        signal: AbortSignal.any(signals),
      });
    } catch (error) {
      const name = (error as Error).name;
      if (name === "AbortError" || name === "TimeoutError") {
        throw new BackendError({ tag: name === "TimeoutError" ? "backend_timeout" : "cancelled", message: "Executor request did not finish" });
      }
      throw new BackendError({ tag: "backend_unreachable", message: "Executor is not reachable" });
    }
    const text = await response.text();
    let body: unknown;
    try {
      body = text.length === 0 ? undefined : JSON.parse(text);
    } catch {
      body = undefined;
    }
    if (!response.ok) throw new BackendError(errorInfo(response.status, body));
    return body;
  }

  async listApps(signal?: AbortSignal): Promise<readonly BackendApp[]> {
    // All owners: the catalog needs the management app (owner `executor-local`) to recognise and
    // block it and any app holding its credentials. Eligibility by owner is decided there.
    const body = await this.#request("GET", "/v1/apps", signal ? { signal } : {});
    if (!Array.isArray(body)) throw new BackendError({ tag: "bad_response", message: "Unexpected app list" });
    return body.map(parseApp).filter((app): app is BackendApp => app !== undefined);
  }

  async listTools(app: BackendApp, signal?: AbortSignal): Promise<ToolListing> {
    const tools: BackendTool[] = [];
    const routerErrors: string[] = [];
    let accounts: Record<string, string[]> = {};
    let cursor: string | undefined;
    // A hard page cap keeps a misbehaving app from looping the adapter forever.
    for (let page = 0; page < 20; page += 1) {
      const query: Record<string, string> = { app: app.id, limit: "500" };
      if (cursor !== undefined) query.cursor = cursor;
      const body = await this.#request("GET", "/v1/tools", { query, ...(signal ? { signal } : {}) });
      if (!isRecord(body) || !Array.isArray(body.items)) {
        throw new BackendError({ tag: "bad_response", message: "Unexpected tool page" });
      }
      for (const item of body.items) {
        const tool = parseTool(item);
        if (tool !== undefined) tools.push(tool);
      }
      if (page === 0) {
        accounts = flattenAccounts(body.accounts);
        if (Array.isArray(body.routers)) {
          for (const router of body.routers) {
            if (isRecord(router) && router.error !== undefined) {
              const tag = isRecord(router.error) ? (str(router.error._tag) ?? "router_error") : "router_error";
              routerErrors.push(`${str(router.path) || "(root)"}: ${tag}`);
            }
          }
        }
      }
      cursor = str(body.next);
      if (cursor === undefined) break;
    }
    return { app, tools, accounts, routerErrors };
  }

  async callTool(request: CallRequest): Promise<CallOutcome> {
    const body = await this.#request("POST", "/v1/tools/call", {
      // No `accounts`: Executor resolves the accounts linked to the app; callers never choose them.
      // No `version`: run the active version the catalog was listed from.
      body: { app: request.appId, tool: request.tool, kind: request.kind, input: request.input },
      ...(request.signal ? { signal: request.signal } : {}),
    });
    if (!isRecord(body)) throw new BackendError({ tag: "bad_response", message: "Unexpected call result" });
    if (body.status === "completed") {
      return { status: "completed", value: (body.value ?? null) as JsonValue, ...(body.toolError === true ? { toolError: true } : {}) };
    }
    if (body.status === "approval-required") {
      const requestId = str(body.requestId);
      const inv = isRecord(body.invocation) ? body.invocation : {};
      if (requestId === undefined) throw new BackendError({ tag: "bad_response", message: "Approval without request id" });
      const invocation: PendingInvocation = {
        appId: str(inv.app) ?? "",
        tool: str(inv.tool) ?? "",
        input: (inv.input ?? null) as JsonValue,
        accounts: flattenAccounts(inv.accounts),
      };
      const prompt = isRecord(body.elicitation) ? (str(body.elicitation.message) ?? "") : "";
      return {
        status: "approval-required",
        requestId,
        invocation,
        prompt,
        expiresAt: typeof body.expiresAt === "number" ? body.expiresAt : 0,
      };
    }
    throw new BackendError({ tag: "bad_response", message: "Unknown call status" });
  }

  async resolveApproval(requestId: string, decision: "accept" | "decline", signal?: AbortSignal): Promise<ResumeOutcome> {
    const body = await this.#request("POST", "/v1/tools/resume", {
      body: { requestId, response: { action: decision } },
      ...(signal ? { signal } : {}),
    });
    if (!isRecord(body)) throw new BackendError({ tag: "bad_response", message: "Unexpected resume result" });
    switch (body.status) {
      case "completed":
        return { status: "completed", value: (body.value ?? null) as JsonValue, ...(body.toolError === true ? { toolError: true } : {}) };
      case "denied":
      case "cancelled":
        return { status: body.status };
      case "already-consumed":
        return { status: "failed", reason: "already-consumed" };
      case "failed": {
        const reason = str(body.reason) ?? "failed";
        return isRecord(body.error)
          ? { status: "failed", reason, error: errorInfo(500, body.error) }
          : { status: "failed", reason };
      }
      default:
        throw new BackendError({ tag: "bad_response", message: "Unknown resume status" });
    }
  }
}
