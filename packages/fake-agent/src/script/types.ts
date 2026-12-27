/**
 * The compiled form of a fake-agent step script. Authors write the JSON form
 * documented in packages/fake-agent/README.md; `parse.ts` validates it and
 * turns every step into one of these ops, and `engine.ts` runs them.
 */

/** How a turn ends (ACP `StopReason`). */
export type StopReason = "end_turn" | "cancelled" | "max_tokens" | "max_turn_requests" | "refusal";

/** ACP tool kinds. T3 projects them into different turn items (see README). */
export type ToolKind =
  | "read"
  | "edit"
  | "delete"
  | "move"
  | "search"
  | "execute"
  | "think"
  | "fetch"
  | "switch_mode"
  | "other";

export type PermissionKind = "allow_once" | "allow_always" | "reject_once" | "reject_always";

export type PlanEntryStatus = "pending" | "in_progress" | "completed";

export interface PlanEntry {
  readonly content: string;
  readonly status: PlanEntryStatus;
  readonly priority: "high" | "medium" | "low";
}

export interface PermissionAsk {
  /** The permission prompt's title (T3 shows the tool title when omitted). */
  readonly title?: string;
  readonly description?: string;
  readonly options: ReadonlyArray<{ readonly kind: PermissionKind; readonly name: string }>;
  /**
   * Send the request and carry on without waiting for the answer; the tool never runs. From
   * server v0.1.18 a run that then ends well goes on until the card is answered; one whose agent
   * crashes (`fail` with `crash`) has it closed with no answer. A later answer is ignored, and no branch runs.
   */
  readonly leaveOpen?: true;
}

/** A diff for `edit` tools: the agent reports it, nothing is written to disk. */
export interface EditDiff {
  readonly path: string;
  readonly oldText: string | null;
  readonly newText: string;
}

export interface ToolCall {
  /** Overrides the generated toolCallId (still prefixed per prompt). */
  readonly id?: string;
  readonly kind: ToolKind;
  readonly title: string;
  readonly rawInput?: unknown;
  /** Reported when the tool completes (or fails). */
  readonly rawOutput?: unknown;
  /** Reported when the user declines the permission request. */
  readonly declinedOutput?: unknown;
  /** ACP tool-call content blocks reported on completion. */
  readonly content?: ReadonlyArray<unknown>;
  /** Paths relative to the session cwd are made absolute. */
  readonly locations?: ReadonlyArray<string>;
  readonly diff?: EditDiff;
  readonly meta?: Readonly<Record<string, unknown>>;
  /** Milliseconds the tool stays `in_progress` before it completes. */
  readonly ms: number;
  readonly status: "completed" | "failed";
  /** Ask for permission before the tool runs. */
  readonly ask?: PermissionAsk;
  readonly onAccept?: Ops;
  readonly onDecline?: Ops;
  /** Runs when the request is cancelled (Stop). Without it the turn ends `cancelled`. */
  readonly onCancel?: Ops;
  /**
   * An `mcp` step with `"live": true`: once allowed, the call really goes to the session folder's
   * `.mcp.json` server (bot-mcp.ts), and its answer is the tool's output.
   */
  readonly live?: { readonly server: string; readonly tool: string; readonly arguments: Readonly<Record<string, unknown>> };
}

export interface QuestionField {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  /** Single-choice options (ACP `enum`). Empty means a free-text answer. */
  readonly options: ReadonlyArray<string>;
  readonly type: "string" | "boolean";
  readonly required: boolean;
}

export interface Question {
  readonly message: string;
  readonly fields: ReadonlyArray<QuestionField>;
  /** Field whose answer picks a branch from `on`. */
  readonly branch: string;
  /** Answer value → steps; `*` matches any other answer. */
  readonly on: Readonly<Record<string, Ops>>;
  readonly onDecline?: Ops;
  readonly onCancel?: Ops;
}

export interface SecretRequest {
  readonly label: string;
  readonly reason: string;
  readonly placeholder?: string;
  readonly timeoutMs?: number;
  /** Also report a `t3-code.request_secret` tool call (what real agents show). */
  readonly toolRow: boolean;
  readonly onSaved?: Ops;
  readonly onDeclined?: Ops;
  readonly onCancelled?: Ops;
  /** T3's MCP bridge is missing or the call failed. */
  readonly onUnavailable?: Ops;
}

export type Op =
  | { readonly op: "say"; readonly text: string; readonly chunkMs?: number }
  | { readonly op: "think"; readonly text: string; readonly chunkMs?: number }
  | { readonly op: "wait"; readonly ms: number }
  | {
      readonly op: "plan";
      readonly planId: string;
      readonly entries: ReadonlyArray<PlanEntry>;
    }
  | { readonly op: "proposePlan"; readonly planId: string; readonly markdown: string }
  | { readonly op: "tool"; readonly tool: ToolCall }
  /**
   * Tool steps started at once (parallel tool calls): each asks, waits and branches on its own,
   * so several permission requests are pending together (batch approvals, research 25 §5 #8).
   */
  | { readonly op: "together"; readonly tools: ReadonlyArray<ToolCall> }
  | { readonly op: "question"; readonly question: Question }
  | { readonly op: "secret"; readonly secret: SecretRequest }
  | {
      readonly op: "slow";
      readonly label: string;
      readonly ms: number;
      readonly as: "think" | "tool" | "plan";
    }
  | { readonly op: "compact"; readonly summary: string; readonly ms: number }
  /** ACP `usage_update`: how full the context is (`size` 0: the window is unknown). */
  | { readonly op: "usage"; readonly used: number; readonly size: number }
  /** Fails the turn with an ACP error: `code` is its JSON-RPC code (-32603, an internal error, by default). */
  | { readonly op: "fail"; readonly message: string; readonly code?: number; /** The agent's process ends instead of answering. */ readonly crash?: true }
  | { readonly op: "end"; readonly stopReason: StopReason };

export type Ops = ReadonlyArray<Op>;

/** How the smoke test answers a script's requests (see `src/dev/respond.ts`). */
export interface QaResponses {
  /** Approval decisions in order; the last one repeats. Default `accept`. */
  readonly approvals?: ReadonlyArray<"accept" | "acceptForSession" | "decline" | "cancel">;
  /** Question answers by field id. Default: the first option, or "fake answer". */
  readonly answers?: Readonly<Record<string, string>>;
  /** Secret answers in order; the last one repeats. Default `save`. */
  readonly secrets?: ReadonlyArray<"save" | "decline">;
  /** Press Stop this long after the run starts. */
  readonly interruptAfterMs?: number;
}

/** What the smoke test asserts after a run (see `src/dev/expect.ts`). */
export interface QaExpect {
  readonly run?: string;
  /** Turn-item types that must appear. */
  readonly items?: ReadonlyArray<string>;
  /** Turn-item types that must not appear. */
  readonly absent?: ReadonlyArray<string>;
  /** `dynamic_tool.toolName`s that must appear. */
  readonly tools?: ReadonlyArray<string>;
  /** Tool names whose approval must link to the tool by native tool-call id. */
  readonly linked?: ReadonlyArray<string>;
  readonly approvals?: number;
  readonly questions?: number;
  readonly secrets?: number;
  /** Substrings of the assistant text. */
  readonly text?: ReadonlyArray<string>;
  readonly notText?: ReadonlyArray<string>;
}

export interface QaRun {
  readonly name: string;
  readonly respond: QaResponses;
  readonly expect: QaExpect;
}

export interface Script {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  /** Default delay between streamed chunks for this script. */
  readonly chunkMs?: number;
  readonly ops: Ops;
  readonly qa: ReadonlyArray<QaRun>;
}
