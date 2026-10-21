/** A recording `ScriptHost` for engine tests: no ACP, no clock. */
import type * as AcpSchema from "effect-acp/schema";
import * as Effect from "effect/Effect";

import { runScript, type ElicitRequest, type PermissionRequest, type ScriptHost, type SessionUpdate, type T3ToolResult } from "./engine.ts";
import type { Ops } from "./types.ts";

export type Recorded =
  | { readonly kind: "update"; readonly update: SessionUpdate }
  | { readonly kind: "permission"; readonly request: PermissionRequest }
  | { readonly kind: "elicit"; readonly request: ElicitRequest }
  | { readonly kind: "t3"; readonly tool: string; readonly args: Readonly<Record<string, unknown>> }
  | { readonly kind: "mcp"; readonly server: string; readonly tool: string; readonly args: Readonly<Record<string, unknown>> }
  | { readonly kind: "sleep"; readonly ms: number };

export interface TestHostOptions {
  /** Option id to pick, or "cancelled". Default "allow_once". */
  readonly permission?: ReadonlyArray<string>;
  readonly elicit?: ReadonlyArray<AcpSchema.CreateElicitationResponse>;
  readonly t3?: (tool: string, args: Readonly<Record<string, unknown>>) => T3ToolResult;
  /** Live MCP calls' answers; without it the host has no `callMcp`. */
  readonly mcp?: (server: string, tool: string, args: Readonly<Record<string, unknown>>) => T3ToolResult;
  /** Stop arrives once this many milliseconds have been slept. */
  readonly cancelAtMs?: number;
}

export function testHost(options: TestHostOptions = {}) {
  const recorded: Array<Recorded> = [];
  let slept = 0;
  let permissions = 0;
  let elicits = 0;
  let cancelled = options.cancelAtMs === 0;
  const host: ScriptHost<never> = {
    update: (update) => Effect.sync(() => void recorded.push({ kind: "update", update })),
    requestPermission: (request) =>
      Effect.sync(() => {
        recorded.push({ kind: "permission", request });
        const choice = options.permission?.[Math.min(permissions++, (options.permission?.length ?? 1) - 1)] ?? "allow_once";
        return choice === "cancelled"
          ? { outcome: { outcome: "cancelled" as const } }
          : { outcome: { outcome: "selected" as const, optionId: choice } };
      }),
    elicit: (request) =>
      Effect.sync(() => {
        recorded.push({ kind: "elicit", request });
        return options.elicit?.[elicits++] ?? { action: "cancel" as const };
      }),
    callT3Tool: (tool, args) =>
      Effect.sync(() => {
        recorded.push({ kind: "t3", tool, args });
        return options.t3?.(tool, args) ?? { ok: false, reason: "no bridge in tests" };
      }),
    ...(options.mcp === undefined
      ? {}
      : {
          callMcp: (server: string, tool: string, args: Readonly<Record<string, unknown>>) =>
            Effect.sync(() => {
              recorded.push({ kind: "mcp", server, tool, args });
              return options.mcp!(server, tool, args);
            }),
        }),
    sleep: (ms) =>
      Effect.sync(() => {
        recorded.push({ kind: "sleep", ms });
        slept += ms;
        if (options.cancelAtMs !== undefined && slept >= options.cancelAtMs) cancelled = true;
      }),
    isCancelled: () => cancelled,
  };
  return { host, recorded, slept: () => slept };
}

export async function run(ops: Ops, options: TestHostOptions = {}, vars: Record<string, string> = {}) {
  const { host, recorded, slept } = testHost(options);
  const outcome = await Effect.runPromise(
    runScript(ops, host, { idPrefix: "t", cwd: "/work", chunkMs: 10, vars }),
  );
  const updates = recorded.flatMap((entry) => (entry.kind === "update" ? [entry.update] : []));
  return { outcome, recorded, updates, slept: slept() };
}

/** The text each message/thought id streamed, joined. */
export function streamedText(updates: ReadonlyArray<SessionUpdate>, kind: "agent_message_chunk" | "agent_thought_chunk") {
  const byId = new Map<string, string>();
  for (const update of updates) {
    if (update.sessionUpdate !== kind) continue;
    const chunk = update as { messageId?: string | null; content: { type: string; text?: string } };
    const id = chunk.messageId ?? "";
    byId.set(id, `${byId.get(id) ?? ""}${chunk.content.text ?? ""}`);
  }
  return [...byId.values()];
}
