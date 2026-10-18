/**
 * In-memory ConnectorBackend for tests and demos. No network, no credentials.
 *
 * It mimics the parts of Executor the adapter depends on: apps with owners and requirements, per-app
 * failure states, tool kinds, per-tool approval policies that return `approval-required`, and resume
 * with accept/decline. Every call and resume is recorded so tests can assert what reached it.
 */
import {
  BackendError,
  type BackendApp,
  type BackendRequirement,
  type BackendTool,
  type CallOutcome,
  type CallRequest,
  type ConnectorBackend,
  type ResumeOutcome,
  type ToolListing,
} from "./backend.ts";
import type { JsonObject, JsonValue, ToolAnnotations } from "../types.ts";

export interface FakeTool {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema?: JsonObject;
  readonly readOnly?: boolean;
  readonly annotations?: ToolAnnotations;
  readonly tags?: readonly string[];
  readonly meta?: JsonObject;
  /** Mimics Executor app approval policies: `always()` asks, `never()` runs. Default `never`. */
  readonly approval?: "always" | "never" | "denied";
  /** Returns the tool's value. Default echoes the input. */
  readonly handler?: (input: JsonObject) => JsonValue;
  /**
   * Demos and QA: POST the input as JSON to this loopback URL (e.g. the integration mock API)
   * when the call runs, and return its JSON answer. Fixture files can't carry a handler.
   */
  readonly forward?: string;
}

export interface FakeApp {
  readonly id?: string;
  readonly slug: string;
  readonly name?: string;
  readonly owner?: string;
  readonly requirements?: readonly BackendRequirement[];
  /** Requirement name -> linked account IDs. */
  readonly accounts?: Readonly<Record<string, readonly string[]>>;
  /** Error tag every listing/call for this app fails with, e.g. `AccountRequired`. */
  readonly failWith?: string;
  readonly deployed?: boolean;
  readonly routerErrors?: readonly string[];
  readonly tools: readonly FakeTool[];
}

export interface FakeBackendOptions {
  readonly apps: readonly FakeApp[];
  /** When set, every request fails as if Executor were down. */
  readonly unreachable?: boolean;
}

export interface RecordedCall {
  readonly appId: string;
  readonly tool: string;
  readonly input: JsonObject;
  readonly kind: "query" | "mutation";
}

interface PendingRecord {
  readonly app: FakeApp;
  readonly tool: FakeTool;
  readonly input: JsonObject;
}

const appId = (app: FakeApp): string => app.id ?? `app_${app.slug}`;

/** POST `input` to a loopback URL and return its JSON answer (`FakeTool.forward`). */
const forward = async (url: string, input: JsonObject): Promise<JsonValue> => {
  const target = new URL(url);
  if (target.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(target.hostname)) {
    throw new BackendError({ tag: "ToolBlocked", message: "The fake backend forwards to loopback only", httpStatus: 403 });
  }
  const response = await fetch(target, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
  const text = await response.text();
  if (!response.ok) throw new BackendError({ tag: "UpstreamError", message: `The mock service answered ${response.status}`, httpStatus: 502 });
  try {
    return text.length === 0 ? null : (JSON.parse(text) as JsonValue);
  } catch {
    return text;
  }
};

export class FakeBackend implements ConnectorBackend {
  readonly kind = "fake";
  readonly calls: RecordedCall[] = [];
  readonly resumes: { requestId: string; decision: "accept" | "decline" }[] = [];
  /** Tool executions that actually ran (after any approval). */
  readonly executed: RecordedCall[] = [];
  apps: FakeApp[];
  unreachable: boolean;
  #pending = new Map<string, PendingRecord>();
  #seq = 0;

  constructor(options: FakeBackendOptions) {
    this.apps = [...options.apps];
    this.unreachable = options.unreachable ?? false;
  }

  #check(): void {
    if (this.unreachable) throw new BackendError({ tag: "backend_unreachable", message: "Executor is not reachable" });
  }

  #find(id: string): FakeApp {
    const app = this.apps.find((candidate) => appId(candidate) === id);
    if (app === undefined) throw new BackendError({ tag: "AppNotFound", message: "No app matched", httpStatus: 404 });
    if (app.failWith !== undefined) throw new BackendError({ tag: app.failWith, message: `${app.slug}: ${app.failWith}`, httpStatus: 409 });
    return app;
  }

  #summary(app: FakeApp): BackendApp {
    return {
      id: appId(app),
      slug: app.slug,
      name: app.name ?? app.slug,
      owner: app.owner ?? "local",
      deployed: app.deployed ?? true,
      requirements: app.requirements ?? [],
    };
  }

  #tool(tool: FakeTool): BackendTool {
    return {
      name: tool.name,
      description: tool.description ?? "",
      inputSchema: tool.inputSchema ?? { type: "object", properties: {}, additionalProperties: true },
      ...(tool.readOnly === undefined ? {} : { readOnly: tool.readOnly }),
      ...(tool.annotations === undefined ? {} : { annotations: tool.annotations }),
      ...(tool.tags === undefined ? {} : { tags: tool.tags }),
      ...(tool.meta === undefined ? {} : { meta: tool.meta }),
    };
  }

  async listApps(): Promise<readonly BackendApp[]> {
    this.#check();
    return this.apps.map((app) => this.#summary(app));
  }

  async listTools(app: BackendApp): Promise<ToolListing> {
    this.#check();
    const fake = this.#find(app.id);
    return {
      app: this.#summary(fake),
      tools: fake.tools.map((tool) => this.#tool(tool)),
      accounts: fake.accounts ?? {},
      routerErrors: fake.routerErrors ?? [],
    };
  }

  async #run(app: FakeApp, tool: FakeTool, input: JsonObject, kind: "query" | "mutation"): Promise<JsonValue> {
    this.executed.push({ appId: appId(app), tool: tool.name, input, kind });
    if (tool.forward !== undefined) return forward(tool.forward, input);
    return tool.handler ? tool.handler(input) : { ok: true, tool: tool.name, input };
  }

  async callTool(request: CallRequest): Promise<CallOutcome> {
    this.#check();
    this.calls.push({ appId: request.appId, tool: request.tool, input: request.input, kind: request.kind });
    const app = this.#find(request.appId);
    const tool = app.tools.find((candidate) => candidate.name === request.tool);
    if (tool === undefined) throw new BackendError({ tag: "ToolNotFound", message: "No such tool", httpStatus: 404 });
    const actualKind = tool.readOnly === true ? "query" : "mutation";
    if (request.kind !== actualKind) {
      throw new BackendError({ tag: "ToolKindMismatch", message: `The tool is a ${actualKind}`, httpStatus: 409 });
    }
    if (tool.approval === "denied") {
      throw new BackendError({ tag: "ToolBlocked", message: "Blocked by the app's approval policy", httpStatus: 403 });
    }
    if (tool.approval === "always") {
      this.#seq += 1;
      const requestId = `apr_fake_${this.#seq}`;
      this.#pending.set(requestId, { app, tool, input: request.input });
      return {
        status: "approval-required",
        requestId,
        invocation: { appId: appId(app), tool: tool.name, input: request.input, accounts: app.accounts ?? {} },
        prompt: `Approve ${tool.name}?`,
        expiresAt: Date.now() + 15 * 60 * 1000,
      };
    }
    return { status: "completed", value: await this.#run(app, tool, request.input, actualKind) };
  }

  async resolveApproval(requestId: string, decision: "accept" | "decline"): Promise<ResumeOutcome> {
    this.#check();
    this.resumes.push({ requestId, decision });
    const pending = this.#pending.get(requestId);
    if (pending === undefined) return { status: "failed", reason: "already-consumed" };
    this.#pending.delete(requestId);
    if (decision === "decline") return { status: "denied" };
    const kind = pending.tool.readOnly === true ? "query" : "mutation";
    return { status: "completed", value: await this.#run(pending.app, pending.tool, pending.input, kind) };
  }

  /** Approvals raised but never answered (should stay empty after every gated call). */
  get pendingApprovals(): readonly string[] {
    return [...this.#pending.keys()];
  }
}
