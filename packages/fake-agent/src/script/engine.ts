/**
 * Runs a compiled step script against an ACP client. Every effect on the
 * outside world goes through `ScriptHost`, so the engine is unit-testable with
 * a recording host and runs unchanged inside the real agent (main.ts).
 *
 * What each op sends and the turn item T3 makes of it is in README.md
 * ("What T3 shows"); the mapping refs are in
 * docs/research/14-t3-chat-implementation-guide.md §6.3.
 */
import * as NodePath from "node:path";

import type * as AcpSchema from "effect-acp/schema";
import * as Effect from "effect/Effect";

import { chunkReply } from "../scenarios.ts";
import type { Op, Ops, PlanEntry, Question, SecretRequest, StopReason, ToolCall } from "./types.ts";

export type SessionUpdate = AcpSchema.SessionNotification["update"];

export type PermissionRequest = Omit<AcpSchema.RequestPermissionRequest, "sessionId">;

export interface ElicitRequest {
  readonly message: string;
  readonly requestedSchema: AcpSchema.ElicitationSchema;
}

/** Result of a call to one of T3's own MCP tools (the `t3-code` server). */
export type T3ToolResult =
  | { readonly ok: true; readonly result: unknown }
  | { readonly ok: false; readonly reason: string };

export interface ScriptHost<E> {
  readonly update: (update: SessionUpdate) => Effect.Effect<void, E>;
  readonly requestPermission: (
    request: PermissionRequest,
  ) => Effect.Effect<AcpSchema.RequestPermissionResponse, E>;
  readonly elicit: (request: ElicitRequest) => Effect.Effect<AcpSchema.CreateElicitationResponse, E>;
  readonly callT3Tool: (
    tool: string,
    args: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<T3ToolResult, E>;
  /**
   * A live MCP call (`mcp` steps with `"live": true`): the session folder's `.mcp.json` server
   * (bot-mcp.ts in the agent). Absent: a live step fails with that reason.
   */
  readonly callMcp?: (server: string, tool: string, args: Readonly<Record<string, unknown>>) => Effect.Effect<T3ToolResult, E>;
  readonly sleep: (ms: number) => Effect.Effect<void, E>;
  /** True once T3 sent `session/cancel` for this prompt (Stop). */
  readonly isCancelled: () => boolean;
}

export interface RunContext {
  /** Unique per prompt, so tool-call and message ids never repeat in a session. */
  readonly idPrefix: string;
  /** The session cwd; relative paths in steps resolve against it. */
  readonly cwd: string;
  /** Default delay between streamed chunks. */
  readonly chunkMs: number;
  /** Initial `{{…}}` variables, e.g. `input`. */
  readonly vars?: Readonly<Record<string, string>>;
}

export type ScriptOutcome =
  | { readonly type: "done"; readonly stopReason: StopReason }
  | { readonly type: "fail"; readonly message: string; readonly code?: number; readonly crash?: true };

/** How often waits re-check for Stop. */
const CANCEL_POLL_MS = 100;

const CANCELLED: ScriptOutcome = { type: "done", stopReason: "cancelled" };

/** Keys holding nested steps: interpolated when they run, not before. */
const BRANCH_KEYS = new Set([
  "onAccept",
  "onDecline",
  "onCancel",
  "on",
  "onSaved",
  "onDeclined",
  "onCancelled",
  "onUnavailable",
]);

/** Replaces `{{name}}` with a variable; unknown names stay as written. */
export function interpolate<T>(value: T, vars: Readonly<Record<string, string>>): T {
  const visit = (entry: unknown): unknown => {
    if (typeof entry === "string") {
      return entry.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (match, name: string) => vars[name] ?? match);
    }
    if (Array.isArray(entry)) return entry.map(visit);
    if (entry !== null && typeof entry === "object") {
      return Object.fromEntries(
        Object.entries(entry).map(([key, inner]) => [key, BRANCH_KEYS.has(key) ? inner : visit(inner)]),
      );
    }
    return entry;
  };
  return visit(value) as T;
}

/** Ends text with exactly one blank line (a markdown paragraph boundary). */
export function endParagraph(text: string): string {
  return `${text.replace(/\s+$/, "")}\n\n`;
}

/** A unified diff of a whole-file replacement (ACP v2 `git_patch`). */
export function wholeFilePatch(relativePath: string, oldText: string | null, newText: string): string {
  const lines = (text: string) => (text.length === 0 ? [] : text.replace(/\n$/, "").split("\n"));
  const before = oldText === null ? [] : lines(oldText);
  const after = lines(newText);
  const header =
    oldText === null
      ? [`diff --git a/${relativePath} b/${relativePath}`, "new file mode 100644", "--- /dev/null"]
      : [`diff --git a/${relativePath} b/${relativePath}`, `--- a/${relativePath}`];
  return [
    ...header,
    `+++ b/${relativePath}`,
    `@@ -${before.length === 0 ? 0 : 1},${before.length} +${after.length === 0 ? 0 : 1},${after.length} @@`,
    ...before.map((line) => `-${line}`),
    ...after.map((line) => `+${line}`),
    "",
  ].join("\n");
}

/** An MCP result envelope for a T3 tool row (status only, never a secretRef). */
function mcpStatusResult(status: string) {
  return { result: { content: [{ type: "text", text: JSON.stringify({ status }) }], structuredContent: { status } } };
}

/** Reads `status` from an MCP `tools/call` result (structured or JSON text). */
export function mcpResultStatus(result: unknown): string | undefined {
  const record = result !== null && typeof result === "object" ? (result as Record<string, unknown>) : undefined;
  const structured = record?.structuredContent as Record<string, unknown> | undefined;
  if (typeof structured?.status === "string") return structured.status;
  const content = Array.isArray(record?.content) ? record.content : [];
  for (const block of content) {
    const text = (block as { text?: unknown } | null)?.text;
    if (typeof text !== "string") continue;
    try {
      const parsed = JSON.parse(text) as { status?: unknown };
      if (typeof parsed?.status === "string") return parsed.status;
    } catch {
      // not JSON
    }
  }
  return undefined;
}

export function runScript<E>(ops: Ops, host: ScriptHost<E>, context: RunContext): Effect.Effect<ScriptOutcome, E> {
  const vars: Record<string, string> = { ...context.vars };
  const plans = new Map<string, ReadonlyArray<PlanEntry>>();
  let counter = 0;
  const nextId = (kind: string) => `${context.idPrefix}-${kind}-${++counter}`;
  const absolute = (path: string) => (NodePath.isAbsolute(path) ? path : NodePath.join(context.cwd, path));
  const relative = (path: string) => {
    const rel = NodePath.relative(context.cwd, absolute(path));
    return rel.startsWith("..") ? absolute(path).replace(/^\//, "") : rel;
  };

  /** Waits in small slices; true if Stop arrived meanwhile. */
  const wait = (ms: number): Effect.Effect<boolean, E> =>
    Effect.gen(function* () {
      let remaining = ms;
      while (remaining > 0) {
        if (host.isCancelled()) return true;
        const slice = Math.min(remaining, CANCEL_POLL_MS);
        yield* host.sleep(slice);
        remaining -= slice;
      }
      return host.isCancelled();
    });

  /**
   * Streams text in word chunks; true if Stop arrived meanwhile. The text ends
   * with a blank line: T3's default `responseStreamingMode: "paragraph"` holds
   * assistant and reasoning text until a paragraph boundary, and ACP text
   * segments stay open across tool calls, so without it a one-paragraph reply
   * would surface only when the turn pauses, ordered after later tool rows.
   */
  const stream = (
    text: string,
    chunkMs: number,
    toUpdate: (chunk: string) => SessionUpdate,
  ): Effect.Effect<boolean, E> =>
    Effect.gen(function* () {
      for (const chunk of chunkReply(endParagraph(text))) {
        if (host.isCancelled()) return true;
        yield* host.update(toUpdate(chunk));
        if (chunkMs > 0) yield* host.sleep(chunkMs);
      }
      return host.isCancelled();
    });

  const say = (text: string, chunkMs = context.chunkMs) => {
    const messageId = nextId("msg");
    return stream(text, chunkMs, (chunk) => ({
      sessionUpdate: "agent_message_chunk",
      messageId,
      content: { type: "text", text: chunk },
    }));
  };

  const think = (text: string, chunkMs = context.chunkMs) => {
    const messageId = nextId("thought");
    return stream(text, chunkMs, (chunk) => ({
      sessionUpdate: "agent_thought_chunk",
      messageId,
      content: { type: "text", text: chunk },
    }));
  };

  const plan = (planId: string, entries: ReadonlyArray<PlanEntry>) => {
    plans.set(planId, entries);
    return host.update({
      sessionUpdate: "plan_update",
      plan: { type: "items", planId, entries: entries.map((entry) => ({ ...entry })) },
    });
  };

  const branch = (steps: Ops | undefined): Effect.Effect<ScriptOutcome | null, E> =>
    steps === undefined ? Effect.succeed(null) : runOps(steps);

  const tool = (spec: ToolCall): Effect.Effect<ScriptOutcome | null, E> =>
    Effect.gen(function* () {
      const toolCallId = spec.id === undefined ? nextId("tool") : `${context.idPrefix}-${spec.id}`;
      const locations = spec.locations?.map((path) => ({ path: absolute(path) }));
      const diff =
        spec.diff === undefined
          ? undefined
          : {
              type: "diff" as const,
              changes: [
                {
                  operation: spec.diff.oldText === null ? ("add" as const) : ("modify" as const),
                  path: absolute(spec.diff.path),
                },
              ],
              patch: {
                format: "git_patch" as const,
                text: wholeFilePatch(relative(spec.diff.path), spec.diff.oldText, spec.diff.newText),
              },
            };
      const described = {
        toolCallId,
        title: spec.title,
        kind: spec.kind,
        ...(spec.rawInput === undefined ? {} : { rawInput: spec.rawInput as AcpSchema.ToolCallUpdate["rawInput"] }),
        ...(locations === undefined ? {} : { locations }),
        ...(diff === undefined ? {} : { content: [diff] }),
      };
      yield* host.update({
        sessionUpdate: "tool_call_update",
        ...described,
        status: "pending",
        ...(spec.meta === undefined ? {} : { _meta: spec.meta as Record<string, AcpSchema.ToolCallUpdate["rawInput"]> }),
      } as SessionUpdate);

      let accepted = false;
      if (spec.ask !== undefined) {
        const request = host.requestPermission({
          title: spec.ask.title ?? spec.title,
          ...(spec.ask.description === undefined ? {} : { description: spec.ask.description }),
          subject: { type: "tool_call", toolCall: { ...described, status: "pending" } } as NonNullable<
            PermissionRequest["subject"]
          >,
          options: spec.ask.options.map((option) => ({ optionId: option.kind, name: option.name, kind: option.kind })),
        });
        if (spec.ask.leaveOpen === true) {
          // Asked, never awaited (detached, so the end of this turn doesn't cancel it either).
          yield* Effect.forkDetach(Effect.ignore(request));
          // Let it go out before the next step (and before the turn can end).
          yield* Effect.yieldNow;
          return null;
        }
        const response = yield* request;
        const outcome = response.outcome;
        const chosen =
          outcome.outcome === "selected"
            ? spec.ask.options.find((option) => option.kind === String(outcome.optionId))?.kind
            : undefined;
        const decision =
          outcome.outcome !== "selected" ? "cancel" : chosen?.startsWith("allow") ? "accept" : "decline";
        vars.decision = decision;
        if (decision !== "accept") {
          yield* host.update({
            sessionUpdate: "tool_call_update",
            toolCallId,
            status: "failed",
            ...(spec.declinedOutput === undefined
              ? {}
              : { rawOutput: spec.declinedOutput as AcpSchema.ToolCallUpdate["rawInput"] }),
          } as SessionUpdate);
          if (decision === "decline") return yield* branch(spec.onDecline);
          return spec.onCancel === undefined || host.isCancelled() ? CANCELLED : yield* branch(spec.onCancel);
        }
        accepted = true;
      }

      if (spec.ms > 0) {
        yield* host.update({ sessionUpdate: "tool_call_update", toolCallId, status: "in_progress" });
        if (yield* wait(spec.ms)) return CANCELLED;
      }
      // A live call: what the server answered is the output (Claude reports it the same way).
      let status = spec.status;
      let rawOutput = spec.rawOutput;
      if (spec.live !== undefined) {
        const answer = host.callMcp === undefined ? ({ ok: false, reason: "this host can't make live MCP calls" } as const) : yield* host.callMcp(spec.live.server, spec.live.tool, spec.live.arguments);
        const isError = answer.ok && (answer.result as { isError?: unknown } | null)?.isError === true;
        status = answer.ok && !isError ? "completed" : "failed";
        rawOutput = answer.ok ? { result: answer.result } : { error: { message: answer.reason } };
      }
      yield* host.update({
        sessionUpdate: "tool_call_update",
        toolCallId,
        status,
        ...(rawOutput === undefined ? {} : { rawOutput: rawOutput as AcpSchema.ToolCallUpdate["rawInput"] }),
        ...(spec.content === undefined ? {} : { content: spec.content as AcpSchema.ToolCallUpdate["content"] }),
      } as SessionUpdate);
      return accepted ? yield* branch(spec.onAccept) : null;
    });

  const question = (spec: Question): Effect.Effect<ScriptOutcome | null, E> =>
    Effect.gen(function* () {
      const properties: Record<string, AcpSchema.ElicitationPropertySchema> = {};
      for (const field of spec.fields) {
        const common = {
          title: field.title,
          ...(field.description === undefined ? {} : { description: field.description }),
        };
        properties[field.id] =
          field.type === "boolean"
            ? { type: "boolean", ...common }
            : { type: "string", ...common, ...(field.options.length === 0 ? {} : { enum: [...field.options] }) };
      }
      const required = spec.fields.filter((field) => field.required).map((field) => field.id);
      const response = yield* host.elicit({
        message: spec.message,
        requestedSchema: {
          type: "object",
          properties,
          ...(required.length === 0 ? {} : { required }),
        } as AcpSchema.ElicitationSchema,
      });
      if (response.action === "accept") {
        const content = (response.content ?? {}) as Record<string, unknown>;
        for (const field of spec.fields) {
          const answer = content[field.id];
          vars[`answers.${field.id}`] = Array.isArray(answer) ? answer.join(", ") : answer === undefined ? "" : String(answer);
        }
        const value = vars[`answers.${spec.branch}`] ?? "";
        return yield* branch(spec.on[value] ?? spec.on["*"]);
      }
      if (response.action === "decline") return yield* branch(spec.onDecline);
      return spec.onCancel === undefined || host.isCancelled() ? CANCELLED : yield* branch(spec.onCancel);
    });

  const secret = (spec: SecretRequest): Effect.Effect<ScriptOutcome | null, E> =>
    Effect.gen(function* () {
      const toolCallId = nextId("secret");
      const args = {
        label: spec.label,
        reason: spec.reason,
        ...(spec.placeholder === undefined ? {} : { placeholder: spec.placeholder }),
        ...(spec.timeoutMs === undefined ? {} : { timeoutMs: spec.timeoutMs }),
        clientRequestId: toolCallId,
      };
      if (spec.toolRow) {
        yield* host.update({
          sessionUpdate: "tool_call_update",
          toolCallId,
          title: "t3-code.request_secret",
          kind: "other",
          status: "in_progress",
          rawInput: { server: "t3-code", tool: "request_secret", arguments: args },
          _meta: { is_mcp_tool_call: true },
        });
      }
      const result = yield* host.callT3Tool("request_secret", args);
      if (!result.ok) {
        vars["secret.status"] = "unavailable";
        if (spec.toolRow) {
          yield* host.update({
            sessionUpdate: "tool_call_update",
            toolCallId,
            status: "failed",
            rawOutput: { error: { message: result.reason } },
          });
        }
        return spec.onUnavailable === undefined
          ? (yield* say(`(The fake agent could not reach T3's request_secret tool: ${result.reason})`))
            ? CANCELLED
            : null
          : yield* branch(spec.onUnavailable);
      }
      const status = mcpResultStatus(result.result) ?? "unknown";
      vars["secret.status"] = status;
      if (spec.toolRow) {
        yield* host.update({
          sessionUpdate: "tool_call_update",
          toolCallId,
          status: "completed",
          rawOutput: mcpStatusResult(status),
        });
      }
      if (host.isCancelled()) return CANCELLED;
      return yield* branch(
        status === "saved" ? spec.onSaved : status === "declined" ? spec.onDeclined : spec.onCancelled,
      );
    });

  const slow = Effect.fn("slow")(function* (label: string, ms: number, as: "think" | "tool" | "plan") {
      switch (as) {
        case "think":
          if (yield* think(`${label}…`, 0)) return CANCELLED;
          return (yield* wait(ms)) ? CANCELLED : null;
        case "tool": {
          const toolCallId = nextId("tool");
          yield* host.update({
            sessionUpdate: "tool_call_update",
            toolCallId,
            title: label,
            kind: "other",
            status: "in_progress",
            rawInput: { task: label },
          });
          if (yield* wait(ms)) return CANCELLED;
          yield* host.update({ sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
          return null;
        }
        case "plan": {
          const existing = plans.get("plan") ?? [];
          const entry: PlanEntry = { content: label, status: "in_progress", priority: "medium" };
          yield* plan("plan", [...existing, entry]);
          if (yield* wait(ms)) return CANCELLED;
          yield* plan("plan", [...existing, { ...entry, status: "completed" }]);
          return null;
        }
      }
    });

  const compactContext = Effect.fn("compactContext")(function* (summary: string, ms: number) {
      const compactionId = nextId("compaction");
      yield* host.update({ sessionUpdate: "compaction_update", compactionId, status: "in_progress" });
      if (yield* wait(ms)) return CANCELLED;
      yield* host.update({
        sessionUpdate: "compaction_summary_chunk",
        compactionId,
        content: { type: "text", text: summary },
      });
      yield* host.update({
        sessionUpdate: "compaction_update",
        compactionId,
        status: "completed",
        summary: [{ type: "text", text: summary }],
      } as SessionUpdate);
      return null;
    });

  const runOp = (raw: Op): Effect.Effect<ScriptOutcome | null, E> => {
    const op = interpolate(raw, vars);
    switch (op.op) {
      case "say":
        return say(op.text, op.chunkMs).pipe(Effect.map((stopped) => (stopped ? CANCELLED : null)));
      case "think":
        return think(op.text, op.chunkMs).pipe(Effect.map((stopped) => (stopped ? CANCELLED : null)));
      case "wait":
        return wait(op.ms).pipe(Effect.map((stopped) => (stopped ? CANCELLED : null)));
      case "plan":
        return plan(op.planId, op.entries).pipe(Effect.as(null));
      case "proposePlan":
        return host
          .update({ sessionUpdate: "plan_update", plan: { type: "markdown", planId: op.planId, content: op.markdown } })
          .pipe(Effect.as(null));
      case "tool":
        return tool(op.tool);
      case "together":
        // Every tool at once; the first that ends the turn (a Stop, a branch's end) decides it.
        return Effect.forEach(op.tools, tool, { concurrency: "unbounded" }).pipe(Effect.map((outcomes) => outcomes.find((outcome) => outcome !== null) ?? null));
      case "question":
        return question(op.question);
      case "secret":
        return secret(op.secret);
      case "slow":
        return slow(op.label, op.ms, op.as);
      case "compact":
        return compactContext(op.summary, op.ms);
      case "usage":
        return host.update({ sessionUpdate: "usage_update", used: op.used, size: op.size } as SessionUpdate).pipe(Effect.as(null));
      case "fail":
        return Effect.succeed({ type: "fail", message: op.message, ...(op.code === undefined ? {} : { code: op.code }), ...(op.crash === undefined ? {} : { crash: op.crash }) });
      case "end":
        return Effect.succeed({ type: "done", stopReason: op.stopReason });
    }
  };

  const runOps = (steps: Ops): Effect.Effect<ScriptOutcome | null, E> =>
    Effect.gen(function* () {
      for (const step of steps) {
        if (host.isCancelled()) return CANCELLED;
        const outcome = yield* runOp(step);
        if (outcome !== null) return outcome;
      }
      return null;
    });

  return runOps(ops).pipe(
    Effect.map((outcome) => outcome ?? { type: "done", stopReason: host.isCancelled() ? "cancelled" : "end_turn" }),
  );
}
