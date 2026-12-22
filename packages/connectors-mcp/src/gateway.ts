/**
 * ConnectorGateway: the transport-free core. It lists the Bot's tools, runs calls, enforces
 * unattended mode, composes approvals and writes the audit log. The MCP server is a thin binding
 * over it; another surface (a Slack bridge, a desktop app) can drive the same object.
 *
 * Approval composition (see docs/build/CONNECTORS.md §4). The adapter CANNOT observe the CLI's
 * permission gate. It relies on the rules manifest (required), on the Claude settings actually
 * installed (checked on every non-read call: the tool must be on `permissions.ask` under this
 * server's key), and on the app never granting session-wide or permanent allows for non-read tools.
 * Under those conditions:
 *  - Read tools are on the CLI allow list and run directly. If the backend nevertheless raises an
 *    approval for one, the adapter does NOT answer it: it declines and tells the agent the tool
 *    needs reclassifying. An ungated call is never auto-approved.
 *  - Non-read tools run only if the manifest says the installed rules put them on the ask list;
 *    then the adapter answers the backend's approval with `accept`, after checking the pending
 *    invocation is the call it sent (same app, same tool, every argument unchanged).
 *  - Anything the manifest does not cover (new or reclassified tools) is refused as `rules_stale`.
 *  - The agent never sees approval request IDs, and no tool can resume an approval.
 */
import { randomBytes } from "node:crypto";
import { BackendError, type CallOutcome, type ConnectorBackend, type ResumeOutcome } from "./backend/backend.ts";
import { buildCatalog, pinSatisfied, type Catalog, type ExposedTool } from "./catalog.ts";
import { EMPTY_OVERRIDES, type Overrides } from "./classify.ts";
import { canonicalJson, inputHash, type AuditDecision, type AuditEntry, type AuditResult, type AuditSink } from "./audit.ts";
import { DEFAULT_PROPOSAL_TTL_MS, makeProposal, type Proposal, type ProposalSink } from "./proposals.ts";
import { applyDraftEdit, editInputHash, ownerEditNote, type DraftEdit, type EditSource } from "./edits.ts";
import { namingServer, qualifiedToolName, STATUS_TOOL } from "./naming.ts";
import type { InstalledRules } from "./installed-rules.ts";
import { CLASS_RANK, type AppStatus, type BotScope, type ConnectorMode, type JsonObject, type JsonValue, type Permission, type ToolAnnotations, type ToolClass } from "./types.ts";

/**
 * What the installed permission rules say about each tool of one MCP server entry, from the rules
 * manifest generated in the same snapshot as those rules.
 */
export interface RulesGate {
  readonly mode: ConnectorMode;
  readonly tools: ReadonlyMap<string, { readonly permission: Permission; readonly class: ToolClass }>;
  /** Apps the rules cover (connected when the bundle was generated). */
  readonly apps: ReadonlySet<string>;
}

/** Proposal inputs above this size are refused (they are stored and shown to the user). */
export const DEFAULT_MAX_PROPOSAL_BYTES = 64 * 1024;
/** Proposals per adapter process (one CLI session); more are refused. */
export const DEFAULT_MAX_PROPOSALS = 25;

export interface GatewayOptions {
  readonly backend: ConnectorBackend;
  readonly scope: BotScope;
  readonly audit: AuditSink;
  readonly proposals?: ProposalSink;
  /**
   * Owner edits handed over before an Allow (edits.ts): an interactive, CLI-gated call whose exact
   * arguments have one goes with the owner's text instead, once. Without it, no call is edited.
   */
  readonly edits?: EditSource;
  readonly overrides?: Overrides;
  readonly serverName?: string;
  readonly owner?: string;
  readonly connectUrl?: string;
  /**
   * Required. The rules manifest generated with the CLI permission rules: a non-read call runs only
   * if the installed rules put that tool on the ask list; anything newer or reclassified is refused
   * until the rules are regenerated. Its mode must match the scope's mode.
   */
  readonly rulesGate: RulesGate;
  /**
   * Required. The CLI rules actually installed for this Bot. A non-read call in interactive mode
   * runs only if `asks(mcp__<serverKey>__<tool>)` is true at call time.
   */
  readonly installedRules: InstalledRules;
  /** The MCP server key the CLI registers this adapter under (`connectors` / `connectors-unattended`). */
  readonly serverKey: string;
  /**
   * Optional: whether the rules this process started with are still the Bot's current ones
   * (the CLI watches the manifest file). When false, every app tool is hidden and refused,
   * reads included: the app revoked or changed this Bot's apps mid-session.
   */
  readonly rulesCurrent?: () => boolean;
  /** Hash for audit/proposals; defaults to SHA-256 of canonical JSON (see `hmacInputHash`). */
  readonly hashInput?: (input: unknown) => string;
  readonly catalogTtlMs?: number;
  readonly proposalTtlMs?: number;
  readonly maxProposalBytes?: number;
  readonly maxProposals?: number;
  readonly maxResultChars?: number;
  readonly now?: () => Date;
}

/** Transport-neutral tool description (maps 1:1 to MCP `tools/list`). */
export interface ToolDescriptor {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonObject;
  readonly annotations: ToolAnnotations;
  readonly meta: JsonObject;
}

/** Transport-neutral tool result (maps 1:1 to MCP `CallToolResult`). */
export interface ToolResult {
  readonly text: string;
  readonly structured?: JsonObject;
  readonly isError: boolean;
  /** Machine-readable error code; the MCP binding maps `unknown_tool` to JSON-RPC -32602. */
  readonly code?: string;
}

const STATUS_DESCRIPTOR: ToolDescriptor = {
  name: STATUS_TOOL,
  description:
    "[read] Report each app this Bot may use as connected, not_connected, unhealthy, not_installed or blocked, with a hint to give the user. Call it when a connector tool is missing or fails.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: { title: "Connector status", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  meta: { "open-bots/class": "read" },
};

const isPlainObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Whether the backend's saved invocation carries every argument we sent, unchanged. The backend
 * decodes arguments against the tool schema and may add defaults, so extra keys are allowed; a
 * changed or missing value is not.
 */
export const includesInput = (sent: unknown, saved: unknown): boolean => {
  if (Array.isArray(sent)) {
    return Array.isArray(saved) && saved.length === sent.length && sent.every((item, index) => includesInput(item, saved[index]));
  }
  if (isPlainObject(sent)) {
    return isPlainObject(saved) && Object.entries(sent).every(([key, value]) => Object.hasOwn(saved, key) && includesInput(value, saved[key]));
  }
  return canonicalJson(sent) === canonicalJson(saved);
};

export class ConnectorGateway {
  readonly #o: GatewayOptions;
  #catalog: Catalog | undefined;
  #building: Promise<Catalog> | undefined;
  #blocked: string | undefined;
  #proposalCount = 0;
  /** The MCP client, as it introduced itself (audit `client`). */
  #client: string | undefined;
  /** Audit lines that could not be written (reported by connectors_status; acting calls refuse). */
  #auditFailures = 0;
  #lastAuditError: string | undefined;

  constructor(options: GatewayOptions) {
    if (options.rulesGate === undefined) throw new Error("A rules manifest is required");
    if (options.installedRules === undefined || typeof options.serverKey !== "string") {
      throw new Error("Installed-rules checking (installedRules + serverKey) is required");
    }
    if (options.rulesGate.mode !== options.scope.mode) {
      throw new Error(`The rules manifest is for ${options.rulesGate.mode} mode, but this adapter runs ${options.scope.mode}`);
    }
    this.#o = options;
  }

  /**
   * Refuse every connector tool for this session (e.g. the MCP client is a CLI whose sandbox cannot
   * keep the Executor key from the agent). Only `connectors_status` stays, and it reports why.
   */
  blockClient(reason: string): void {
    this.#blocked = reason;
  }

  /** The MCP client's name (from `initialize`), recorded in intent lines. */
  setClient(name: string): void {
    this.#client = name.slice(0, 80);
  }

  /** Audit write failures so far (none: the log is complete). */
  get auditHealth(): { readonly failures: number; readonly lastError: string | null } {
    return { failures: this.#auditFailures, lastError: this.#lastAuditError ?? null };
  }

  #hash(input: unknown): string {
    return (this.#o.hashInput ?? inputHash)(input ?? {});
  }

  get scope(): BotScope {
    return this.#o.scope;
  }

  #now(): Date {
    return this.#o.now ? this.#o.now() : new Date();
  }

  /** Current catalog, rebuilt when older than the TTL (or when forced). */
  async catalog(force = false, signal?: AbortSignal): Promise<Catalog> {
    const ttl = this.#o.catalogTtlMs ?? 60_000;
    const fresh = this.#catalog !== undefined && this.#now().getTime() - this.#catalog.builtAt < ttl;
    if (!force && fresh && this.#catalog !== undefined) return this.#catalog;
    if (this.#building !== undefined) return this.#building;
    this.#building = buildCatalog(this.#o.backend, this.#o.scope.apps, {
      overrides: this.#o.overrides ?? EMPTY_OVERRIDES,
      serverName: this.#o.serverName ?? namingServer(),
      ...(this.#o.owner === undefined ? {} : { owner: this.#o.owner }),
      ...(this.#o.connectUrl === undefined ? {} : { connectUrl: this.#o.connectUrl }),
      ...(signal === undefined ? {} : { signal }),
      now: () => this.#now().getTime(),
    })
      .then((catalog) => {
        this.#catalog = catalog;
        return catalog;
      })
      .finally(() => {
        this.#building = undefined;
      });
    return this.#building;
  }

  /** False once the Bot's rules changed since this process started (see `rulesCurrent`). */
  #rulesCurrent(): boolean {
    return this.#o.rulesCurrent === undefined || this.#o.rulesCurrent();
  }

  async listTools(signal?: AbortSignal): Promise<ToolDescriptor[]> {
    if (this.#blocked !== undefined || !this.#rulesCurrent()) return [STATUS_DESCRIPTOR];
    const catalog = await this.catalog(false, signal);
    return [
      STATUS_DESCRIPTOR,
      ...catalog.tools.map((tool) => ({
        name: tool.name,
        description:
          this.#o.scope.mode === "unattended"
            ? tool.description.replace(/^\[(\w+), asks the user first\]/, "[$1, unattended: returns a proposal, does not run]")
            : tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations,
        meta: {
          "open-bots/class": tool.classification.class,
          "open-bots/app": tool.app,
          "open-bots/tool": tool.appTool,
        },
      })),
    ];
  }

  async status(signal?: AbortSignal): Promise<{ bot: string; mode: string; backend: string; apps: readonly AppStatus[] }> {
    if (this.#blocked !== undefined) {
      const blocked = this.#blocked;
      return {
        bot: this.#o.scope.botId,
        mode: this.#o.scope.mode,
        backend: this.#o.backend.kind,
        apps: this.#o.scope.apps.map((app) => ({
          app: app.slug,
          state: "blocked" as const,
          tools: 0,
          reason: blocked,
          hint: "Connectors are not available to this agent client. Tell the user.",
        })),
      };
    }
    if (!this.#rulesCurrent()) {
      return {
        bot: this.#o.scope.botId,
        mode: this.#o.scope.mode,
        backend: this.#o.backend.kind,
        apps: this.#o.scope.apps.map((app) => ({
          app: app.slug,
          state: "blocked" as const,
          tools: 0,
          reason: "rules_changed",
          hint: "This Bot's apps changed after this conversation started. Tell the user to start a new conversation to use them.",
        })),
      };
    }
    const catalog = await this.catalog(true, signal);
    return { bot: this.#o.scope.botId, mode: this.#o.scope.mode, backend: this.#o.backend.kind, apps: catalog.apps };
  }

  /**
   * Writes one audit line; false when it could not be written. Never silent: counted, kept for
   * connectors_status, and said on stderr. An acting call's intent line uses the result (no
   * line, no call); a read's or a refusal's line is written after and a failure only reported.
   */
  #audit(entry: Omit<AuditEntry, "ts" | "bot" | "mode">): boolean {
    try {
      this.#o.audit.write({ ts: this.#now().toISOString(), bot: this.#o.scope.botId, mode: this.#o.scope.mode, ...entry });
      return true;
    } catch (error) {
      this.#auditFailures += 1;
      this.#lastAuditError = error instanceof Error ? error.message : String(error);
      process.stderr.write(`[connectors-mcp] audit write failed (${this.#auditFailures} so far): ${this.#lastAuditError}\n`);
      return false;
    }
  }

  #format(value: JsonValue): string {
    const limit = this.#o.maxResultChars ?? 100_000;
    const text = typeof value === "string" ? value : JSON.stringify(value, null, 2) ?? "null";
    return text.length > limit ? `${text.slice(0, limit)}\n… (truncated ${text.length - limit} characters)` : text;
  }

  #error(code: string, message: string, extra: JsonObject = {}): ToolResult {
    const structured: JsonObject = { error: { code, message, ...extra } };
    return { text: JSON.stringify(structured, null, 2), structured, isError: true, code };
  }

  /** Run one tool call. Never throws: failures become error results (and audit lines). */
  async callTool(name: string, rawArgs: unknown, signal?: AbortSignal): Promise<ToolResult> {
    const started = this.#now().getTime();
    const elapsed = () => Math.max(0, this.#now().getTime() - started);
    // `let`: an owner's edit (below) changes what is sent, and with it the hash every later line records.
    let hash = this.#hash(rawArgs);

    if (name === STATUS_TOOL) {
      try {
        const status = await this.status(signal);
        this.#audit({ tool: name, class: "read", inputHash: hash, decision: "auto", result: "ok", durationMs: elapsed() });
        // Lines that could not be written are said here, not only on stderr.
        const report = this.#auditFailures > 0 ? { ...status, audit: { ...this.auditHealth, hint: "Some audit lines could not be written; acting tools refuse until the log can be written. Tell the user." } } : status;
        return { text: JSON.stringify(report, null, 2), structured: report as unknown as JsonObject, isError: false };
      } catch {
        this.#audit({ tool: name, class: "read", inputHash: hash, decision: "auto", result: "error", errorCode: "status_failed", durationMs: elapsed() });
        return this.#error("status_failed", "Could not read connector status");
      }
    }

    if (this.#blocked !== undefined) {
      this.#audit({ tool: name, inputHash: hash, decision: "refused", result: "refused", errorCode: "client_blocked", durationMs: elapsed() });
      return this.#error("client_blocked", `Connectors are disabled for this client (${this.#blocked}).`);
    }
    if (!this.#rulesCurrent()) {
      this.#audit({ tool: name, inputHash: hash, decision: "refused", result: "refused", errorCode: "rules_changed", durationMs: elapsed() });
      return this.#error(
        "rules_changed",
        "This Bot's apps changed after this conversation started (an app was revoked or its access changed). Nothing was sent. Tell the user to start a new conversation to use the Bot's current apps.",
      );
    }
    let catalog = await this.catalog(false, signal).catch(() => undefined);
    let tool = catalog?.tools.find((candidate) => candidate.name === name);
    if (tool === undefined && catalog !== undefined && this.#now().getTime() - catalog.builtAt > 5_000) {
      catalog = await this.catalog(true, signal).catch(() => undefined);
      tool = catalog?.tools.find((candidate) => candidate.name === name);
    }
    const refuse = (code: string, message: string, cls?: ToolClass, extra: JsonObject = {}): ToolResult => {
      this.#audit({
        tool: name,
        ...(tool ? { app: tool.app, appTool: tool.appTool } : {}),
        ...(cls ? { class: cls } : {}),
        inputHash: hash,
        decision: "refused",
        result: "refused",
        errorCode: code,
        durationMs: elapsed(),
      });
      return this.#error(code, message, extra);
    };
    if (tool === undefined) {
      return refuse("unknown_tool", `"${name}" is not one of this Bot's connector tools. Call ${STATUS_TOOL} to see what is available.`);
    }
    const cls = tool.classification.class;
    if (rawArgs !== undefined && !isPlainObject(rawArgs)) return refuse("invalid_input", "Arguments must be a JSON object", cls);
    let args: JsonObject = (rawArgs as JsonObject | undefined) ?? {};
    const unwrap = (from: JsonObject): JsonObject | undefined => (tool.wrapped ? (from.input as JsonObject | undefined) : from);
    let input: JsonObject = args;
    if (tool.wrapped) {
      const inner = unwrap(args);
      if (inner === undefined) return refuse("invalid_input", "This tool takes its arguments under `input`", cls);
      input = inner;
    }
    const mode = this.#o.scope.mode;
    const gate = this.#o.rulesGate.tools.get(tool.name);
    const stale = (why: string) =>
      refuse("rules_stale", `"${name}": ${why}. Nothing was sent. Tell the user the connector rules need regenerating.`, cls);
    if (gate?.permission === "deny") return refuse("denied_by_rules", `"${name}" is denied by this Bot's permission rules.`, cls);
    // Every tool, reads included, must come from an app and a tool the rules were generated for.
    if (!this.#o.rulesGate.apps.has(tool.app)) return stale(`the app "${tool.app}" is not covered by this Bot's rules`);
    if (gate === undefined) return stale("this tool is not covered by this Bot's rules");
    // What answers the card goes by the class in the rules (a level may allow a "write" with nobody asked):
    // a tool that does more than that now is refused until the rules are made again.
    if (CLASS_RANK[cls] > CLASS_RANK[gate.class]) return stale(`it is a ${cls} tool now, and the rules were made while it was a ${gate.class} tool`);
    // Whether the CLI makes a human approve this call first: the manifest says so, AND the
    // installed settings still put the tool on the ask list under this server's key.
    const gatedByCli =
      mode === "interactive" &&
      gate.permission === "ask" &&
      this.#o.installedRules.asks(qualifiedToolName(this.#o.serverKey, tool.name));
    if (cls !== "read" && mode === "interactive" && !gatedByCli) {
      return stale(`it is a ${cls} tool, but the installed permission rules do not ask before it runs`);
    }

    if (mode === "unattended" && cls !== "read") {
      if (this.#o.proposals === undefined) {
        return refuse("proposal_store_missing", "No proposal store is configured, so nothing was saved or done.", cls);
      }
      if (this.#proposalCount >= (this.#o.maxProposals ?? DEFAULT_MAX_PROPOSALS)) {
        return refuse("proposal_limit", "This run has reached its proposal limit; nothing was saved or done. Summarize and stop.", cls);
      }
      const limit = this.#o.maxProposalBytes ?? DEFAULT_MAX_PROPOSAL_BYTES;
      if (Buffer.byteLength(canonicalJson(input)) > limit) {
        return refuse("proposal_too_large", `The input is larger than ${limit} bytes; nothing was saved or done.`, cls);
      }
      const proposal: Proposal = makeProposal({
        bot: this.#o.scope.botId,
        tool: tool.name,
        app: tool.app,
        appTool: tool.appTool,
        class: cls,
        input,
        inputHash: hash,
        now: this.#now(),
        ttlMs: this.#o.proposalTtlMs ?? DEFAULT_PROPOSAL_TTL_MS,
      });
      try {
        this.#o.proposals.write(proposal);
        this.#proposalCount += 1;
      } catch {
        return refuse("proposal_store_failed", "Could not save the proposal; nothing was done.", cls);
      }
      this.#audit({
        tool: name,
        app: tool.app,
        appTool: tool.appTool,
        class: cls,
        inputHash: hash,
        decision: "proposed",
        result: "proposal",
        proposalId: proposal.proposalId,
        durationMs: elapsed(),
      });
      return { text: `${proposal.message}\n\n${JSON.stringify(proposal, null, 2)}`, structured: proposal as unknown as JsonObject, isError: false };
    }

    // The owner's edit of exactly this call (edits.ts), taken once, before anything is written or
    // sent: only the text fields change, and only for a call a person approved on a card.
    let edit: DraftEdit | null = null;
    let originalHash: string | undefined;
    if (this.#o.edits !== undefined && gatedByCli) {
      try {
        edit = this.#o.edits.take(this.#o.scope.botId, tool.name, editInputHash(args), this.#now());
      } catch (error) {
        return refuse(
          "edit_unavailable",
          `The owner edited this before allowing it, but the edit could not be applied (${error instanceof Error ? error.message : String(error)}). Nothing was sent. Tell the user and ask them to try again.`,
          cls,
        );
      }
      if (edit !== null) {
        let edited: JsonObject;
        try {
          edited = applyDraftEdit(args, edit.fields);
        } catch (error) {
          return refuse("edit_mismatch", `The owner's edit doesn't fit this call (${error instanceof Error ? error.message : String(error)}). Nothing was sent. Tell the user.`, cls);
        }
        const inner = unwrap(edited);
        if (inner === undefined) return refuse("invalid_input", "This tool takes its arguments under `input`", cls);
        originalHash = hash;
        args = edited;
        input = inner;
        hash = this.#hash(edited);
      }
    }
    const editedFields = edit?.fields;
    const editAudit = originalHash === undefined ? {} : { editedFrom: originalHash };

    const decision: AuditDecision = cls === "read" ? "auto" : "approved";
    // An acting call is written down before it is sent: no intent line, no call.
    const callId = cls === "read" ? undefined : randomBytes(8).toString("hex");
    const finish = (result: AuditResult, backendApproval: "none" | "accepted" | "declined", out: ToolResult, errorCode?: string): ToolResult => {
      this.#audit({
        ...(callId === undefined ? {} : { phase: "outcome" as const, callId }),
        tool: name,
        app: tool.app,
        appTool: tool.appTool,
        class: cls,
        inputHash: hash,
        ...editAudit,
        decision,
        result,
        backendApproval,
        ...(errorCode === undefined ? {} : { errorCode }),
        durationMs: elapsed(),
      });
      return out;
    };
    const backendFailure = (error: unknown, backendApproval: "none" | "accepted" | "declined"): ToolResult => {
      const info = error instanceof BackendError ? error.info : { tag: "backend_error", message: "The connector call failed" };
      const denied = info.tag === "ToolBlocked";
      return finish(
        denied ? "denied" : "error",
        backendApproval,
        this.#error(info.tag, info.message, info.recovery === undefined ? {} : { recovery: info.recovery }),
        info.tag,
      );
    };
    const completed = (outcome: { value: JsonValue; toolError?: boolean }, backendApproval: "none" | "accepted"): ToolResult =>
      finish(
        outcome.toolError === true ? "tool_error" : "ok",
        backendApproval,
        {
          // An edited call says so first: the Bot's later words then match what went.
          text: `${editedFields === undefined ? "" : ownerEditNote(editedFields)}${this.#format(outcome.value)}`,
          ...(isPlainObject(outcome.value) ? { structured: outcome.value } : {}),
          isError: outcome.toolError === true,
        },
      );

    if (tool.account !== undefined) {
      // Re-check the pin against a fresh listing: the user may have relinked the app since.
      const fresh = await this.catalog(true, signal).catch(() => undefined);
      const still = fresh?.tools.find((candidate) => candidate.name === name);
      if (still === undefined) return refuse("account_mismatch", `${tool.appName} is no longer linked to the account this Bot is pinned to.`, cls);
    }

    if (callId !== undefined) {
      const written = this.#audit({
        phase: "intent",
        callId,
        ...(this.#client === undefined ? {} : { client: this.#client }),
        tool: name,
        app: tool.app,
        appTool: tool.appTool,
        class: cls,
        inputHash: hash,
        ...editAudit,
        decision,
        result: "pending",
        durationMs: 0,
      });
      if (!written) {
        return this.#error("audit_unavailable", "The audit log could not be written, so nothing was sent. Tell the user the connector audit log needs fixing.");
      }
    }

    let outcome: CallOutcome;
    try {
      outcome = await this.#o.backend.callTool({ appId: tool.appId, tool: tool.appTool, input, kind: tool.kind, ...(signal ? { signal } : {}) });
    } catch (error) {
      return backendFailure(error, "none");
    }
    if (outcome.status === "completed") return completed(outcome, "none");

    // The backend's own approval policy paused the call.
    const pending = outcome;
    const decline = async () => {
      await this.#o.backend.resolveApproval(pending.requestId, "decline", signal).catch(() => undefined);
    };
    if (!gatedByCli) {
      await decline();
      return finish(
        "refused",
        "declined",
        this.#error(
          "approval_required_ungated",
          `${tool.appName} requires approval for "${tool.appTool}", but this Bot runs it without asking. It was not run. Tell the user this tool must be reclassified (connectors overrides) and the rules regenerated.`,
        ),
        "approval_required_ungated",
      );
    }
    const sameCall =
      pending.invocation.appId === tool.appId &&
      pending.invocation.tool === tool.appTool &&
      includesInput(input, pending.invocation.input);
    if (!sameCall) {
      await decline();
      return finish("refused", "declined", this.#error("approval_mismatch", "The pending approval did not match the call; it was declined."), "approval_mismatch");
    }
    if (tool.account !== undefined && !pinSatisfied(tool.account, pending.invocation.accounts)) {
      await decline();
      return finish("refused", "declined", this.#error("account_mismatch", `${tool.appName} would run with an account this Bot is not allowed to use; declined.`), "account_mismatch");
    }
    let resumed: ResumeOutcome;
    try {
      resumed = await this.#o.backend.resolveApproval(pending.requestId, "accept", signal);
    } catch (error) {
      return backendFailure(error, "accepted");
    }
    switch (resumed.status) {
      case "completed":
        return completed(resumed, "accepted");
      case "denied":
      case "cancelled":
        return finish("denied", "accepted", this.#error(`approval_${resumed.status}`, "The connector did not run the call."), `approval_${resumed.status}`);
      case "failed":
        return finish(
          "error",
          "accepted",
          this.#error(resumed.error?.tag ?? resumed.reason, resumed.error?.message ?? `The call could not be resumed (${resumed.reason}).`),
          resumed.error?.tag ?? resumed.reason,
        );
    }
  }
}

export type { ExposedTool };
