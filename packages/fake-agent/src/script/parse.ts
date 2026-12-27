/**
 * Validates the JSON step-script format (README.md, "Script format") and
 * compiles it into engine ops. Errors name the offending path, e.g.
 * `inbox-draft: steps[3].mcp: unknown option "argument"`.
 */
import * as Schema from "effect/Schema";

import type {
  EditDiff,
  Op,
  Ops,
  PermissionAsk,
  PermissionKind,
  PlanEntry,
  QaExpect,
  QaResponses,
  QaRun,
  Question,
  QuestionField,
  Script,
  SecretRequest,
  StopReason,
  ToolCall,
  ToolKind,
} from "./types.ts";

export class ScriptError extends Schema.TaggedError<ScriptError>()("ScriptError", { message: Schema.String }) {}

type Json = Record<string, unknown>;

const STEP_KINDS = [
  "say",
  "think",
  "wait",
  "plan",
  "proposePlan",
  "run",
  "edit",
  "read",
  "search",
  "web",
  "fetch",
  "tool",
  "mcp",
  "together",
  "question",
  "secret",
  "slow",
  "compact",
  "usage",
  "fail",
  "end",
] as const;
type StepKind = (typeof STEP_KINDS)[number];

const TOOL_OPTIONS = ["title", "id", "ms", "status", "ask", "onAccept", "onDecline", "onCancel", "declinedOutput"];

const STEP_OPTIONS: Record<StepKind, ReadonlyArray<string>> = {
  say: ["chunkMs"],
  think: ["chunkMs"],
  wait: [],
  plan: ["id"],
  proposePlan: ["id"],
  run: ["output", "exitCode", ...TOOL_OPTIONS],
  edit: ["oldText", "newText", ...TOOL_OPTIONS],
  read: ["output", ...TOOL_OPTIONS],
  search: ["output", ...TOOL_OPTIONS],
  web: ["sources", ...TOOL_OPTIONS],
  fetch: ["text", ...TOOL_OPTIONS],
  tool: ["kind", "input", "output", "content", "locations", "meta", ...TOOL_OPTIONS],
  mcp: ["server", "arguments", "output", "error", "live", ...TOOL_OPTIONS],
  together: [],
  question: ["id", "title", "description", "options", "fields", "branch", "on", "onDecline", "onCancel"],
  secret: ["reason", "placeholder", "timeoutMs", "toolRow", "onSaved", "onDeclined", "onCancelled", "onUnavailable"],
  slow: ["ms", "as"],
  compact: ["ms"],
  usage: [],
  fail: ["code", "crash"],
  end: [],
};

const TOOL_KINDS: ReadonlyArray<ToolKind> = [
  "read",
  "edit",
  "delete",
  "move",
  "search",
  "execute",
  "think",
  "fetch",
  "switch_mode",
  "other",
];

const PERMISSION_NAMES: Record<PermissionKind, string> = {
  allow_once: "Allow once",
  allow_always: "Always allow",
  reject_once: "Deny",
  reject_always: "Always deny",
};

const STOP_REASONS: ReadonlyArray<StopReason> = [
  "end_turn",
  "cancelled",
  "max_tokens",
  "max_turn_requests",
  "refusal",
];

/** Default time a tool spends `in_progress`, so the live row is visible. */
export const DEFAULT_TOOL_MS = 400;
export const DEFAULT_SLOW_MS = 10_000;
/** The connectors adapter's MCP server name (docs/build/CONNECTORS.md). */
export const DEFAULT_MCP_SERVER = "connectors";

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

class Reader {
  readonly path: string;
  constructor(path: string) {
    this.path = path;
  }
  at(segment: string | number): Reader {
    return new Reader(typeof segment === "number" ? `${this.path}[${segment}]` : `${this.path}.${segment}`);
  }
  fail(message: string): never {
    throw new ScriptError({ message: `${this.path}: ${message}` });
  }
  record(value: unknown): Json {
    return isRecord(value) ? value : this.fail("expected an object");
  }
  string(value: unknown): string {
    return typeof value === "string" ? value : this.fail("expected a string");
  }
  nonEmpty(value: unknown): string {
    const text = this.string(value);
    return text.trim().length > 0 ? text : this.fail("expected a non-empty string");
  }
  ms(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) && value >= 0
      ? Math.round(value)
      : this.fail("expected a non-negative number of milliseconds");
  }
  int(value: unknown): number {
    return typeof value === "number" && Number.isInteger(value) ? value : this.fail("expected an integer");
  }
  boolean(value: unknown): boolean {
    return typeof value === "boolean" ? value : this.fail("expected true or false");
  }
  array(value: unknown): ReadonlyArray<unknown> {
    return Array.isArray(value) ? value : this.fail("expected an array");
  }
  strings(value: unknown): ReadonlyArray<string> {
    return this.array(value).map((entry, index) => this.at(index).string(entry));
  }
  oneOf<T extends string>(value: unknown, allowed: ReadonlyArray<T>): T {
    return typeof value === "string" && (allowed as ReadonlyArray<string>).includes(value)
      ? (value as T)
      : this.fail(`expected one of ${allowed.map((entry) => JSON.stringify(entry)).join(", ")}`);
  }
}

type Loose<T> = { [K in keyof T]?: T[K] | undefined };
type ToolBase = Pick<ToolCall, "kind" | "title"> & Loose<Omit<ToolCall, "kind" | "title">>;

/** Builds an object without the keys whose value is undefined (exactOptionalPropertyTypes). */
function compact<T>(value: Loose<T>): T {
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) out[key] = entry;
  }
  return out as T;
}

function optional<T>(step: Json, key: string, read: (value: unknown) => T): T | undefined {
  return step[key] === undefined ? undefined : read(step[key]);
}

function parseSteps(value: unknown, reader: Reader): Ops {
  return reader.array(value).map((step, index) => parseStep(step, reader.at(index)));
}

function parseStep(value: unknown, reader: Reader): Op {
  const step = reader.record(value);
  const kinds = STEP_KINDS.filter((kind) => kind in step);
  if (kinds.length !== 1) {
    reader.fail(
      kinds.length === 0
        ? `a step needs one of ${STEP_KINDS.join(", ")}`
        : `a step has exactly one kind, found ${kinds.join(" and ")}`,
    );
  }
  const kind = kinds[0]!;
  const r = reader.at(kind);
  for (const key of Object.keys(step)) {
    if (key !== kind && key !== "note" && !STEP_OPTIONS[kind].includes(key)) {
      r.fail(`unknown option ${JSON.stringify(key)}`);
    }
  }
  const head = step[kind];
  switch (kind) {
    case "say":
    case "think":
    {
      const chunkMs = optional(step, "chunkMs", (v) => r.at("chunkMs").ms(v));
      return { op: kind, text: r.nonEmpty(head), ...(chunkMs === undefined ? {} : { chunkMs }) };
    }
    case "wait":
      return { op: "wait", ms: r.ms(head) };
    case "plan":
      return {
        op: "plan",
        planId: optional(step, "id", (v) => r.at("id").nonEmpty(v)) ?? "plan",
        entries: r.array(head).map((entry, index) => parsePlanEntry(entry, r.at(index))),
      };
    case "proposePlan":
      return {
        op: "proposePlan",
        planId: optional(step, "id", (v) => r.at("id").nonEmpty(v)) ?? "proposal",
        markdown: r.nonEmpty(head),
      };
    case "run": {
      const command = r.nonEmpty(head);
      const output = optional(step, "output", (v) => r.at("output").string(v)) ?? "";
      const exitCode = optional(step, "exitCode", (v) => r.at("exitCode").int(v)) ?? 0;
      return toolOp(step, r, {
        kind: "execute",
        title: command,
        rawInput: { command },
        rawOutput: { exitCode, stdout: output, stderr: "" },
      });
    }
    case "edit": {
      const path = r.nonEmpty(head);
      const diff: EditDiff = {
        path,
        oldText: optional(step, "oldText", (v) => r.at("oldText").string(v)) ?? null,
        newText: optional(step, "newText", (v) => r.at("newText").string(v)) ?? "",
      };
      return toolOp(step, r, {
        kind: "edit",
        title: `Edit ${path}`,
        rawInput: { path },
        locations: [path],
        diff,
      });
    }
    case "read": {
      const path = r.nonEmpty(head);
      const output = optional(step, "output", (v) => r.at("output").string(v));
      return toolOp(step, r, ({
        kind: "read",
        title: `Read ${path}`,
        rawInput: { path },
        locations: [path],
        rawOutput: output,
      }));
    }
    case "search": {
      const pattern = r.nonEmpty(head);
      const output = optional(step, "output", (v) => r.at("output").string(v));
      return toolOp(step, r, ({
        kind: "search",
        title: `Search ${pattern}`,
        rawInput: { pattern },
        rawOutput: output,
      }));
    }
    case "web": {
      const query = r.nonEmpty(head);
      const sources = optional(step, "sources", (v) => r.at("sources").strings(v)) ?? [];
      return toolOp(step, r, {
        kind: "search",
        title: "Web search",
        rawInput: { variant: "WebSearch", query },
        rawOutput: {
          action: { type: "search", query, sources: sources.map((url) => ({ type: "url", url })) },
        },
      });
    }
    case "fetch": {
      const url = r.nonEmpty(head);
      const text = optional(step, "text", (v) => r.at("text").string(v));
      return toolOp(step, r, ({
        kind: "fetch",
        title: `Fetch ${url}`,
        rawInput: { url },
        content:
          text === undefined ? undefined : [{ type: "content", content: { type: "text", text } }],
      }));
    }
    case "tool": {
      const title = r.nonEmpty(head);
      return toolOp(step, r, ({
        kind: optional(step, "kind", (v) => r.at("kind").oneOf(v, TOOL_KINDS)) ?? "other",
        title,
        rawInput: step.input,
        rawOutput: step.output,
        content: optional(step, "content", (v) => r.at("content").array(v)),
        locations: optional(step, "locations", (v) => r.at("locations").strings(v)),
        meta: optional(step, "meta", (v) => r.at("meta").record(v)),
      }));
    }
    case "mcp": {
      const tool = r.nonEmpty(head);
      const server = optional(step, "server", (v) => r.at("server").nonEmpty(v)) ?? DEFAULT_MCP_SERVER;
      const args = optional(step, "arguments", (v) => r.at("arguments").record(v)) ?? {};
      const error = optional(step, "error", (v) => r.at("error").nonEmpty(v));
      const live = optional(step, "live", (v) => r.at("live").boolean(v)) === true;
      if (live && (step.output !== undefined || error !== undefined)) r.at("live").fail('a live call\'s output is the server\'s answer: no "output" or "error"');
      return toolOp(
        step,
        r,
        {
          kind: "other",
          title: `${server}.${tool}`,
          rawInput: { server, tool, arguments: args },
          meta: { is_mcp_tool_call: true },
          rawOutput: error === undefined ? mcpResult(step.output ?? { ok: true }) : { error: { message: error } },
          declinedOutput: { error: { message: "The user declined this tool call." } },
          ...(live ? { live: { server, tool, arguments: args } } : {}),
        },
        error === undefined ? "completed" : "failed",
      );
    }
    case "together": {
      const steps = parseSteps(head, r);
      if (steps.length < 2) r.fail("needs at least two tool steps");
      return {
        op: "together",
        tools: steps.map((op, index) => {
          if (op.op !== "tool") r.at(index).fail("only tool steps (run, edit, read, search, web, fetch, tool, mcp) run together");
          return (op as Extract<Op, { op: "tool" }>).tool;
        }),
      };
    }
    case "question":
      return { op: "question", question: parseQuestion(step, r) };
    case "secret":
      return {
        op: "secret",
        secret: compact<SecretRequest>({
          label: r.nonEmpty(head),
          reason: optional(step, "reason", (v) => r.at("reason").nonEmpty(v)) ?? r.at("reason").fail("required"),
          placeholder: optional(step, "placeholder", (v) => r.at("placeholder").nonEmpty(v)),
          timeoutMs: optional(step, "timeoutMs", (v) => r.at("timeoutMs").ms(v)),
          toolRow: optional(step, "toolRow", (v) => r.at("toolRow").boolean(v)) ?? true,
          onSaved: optional(step, "onSaved", (v) => parseSteps(v, r.at("onSaved"))),
          onDeclined: optional(step, "onDeclined", (v) => parseSteps(v, r.at("onDeclined"))),
          onCancelled: optional(step, "onCancelled", (v) => parseSteps(v, r.at("onCancelled"))),
          onUnavailable: optional(step, "onUnavailable", (v) => parseSteps(v, r.at("onUnavailable"))),
        }),
      };
    case "slow":
      return {
        op: "slow",
        label: r.nonEmpty(head),
        ms: optional(step, "ms", (v) => r.at("ms").ms(v)) ?? DEFAULT_SLOW_MS,
        as: optional(step, "as", (v) => r.at("as").oneOf(v, ["think", "tool", "plan"] as const)) ?? "think",
      };
    case "compact":
      return {
        op: "compact",
        summary: r.nonEmpty(head),
        ms: optional(step, "ms", (v) => r.at("ms").ms(v)) ?? DEFAULT_TOOL_MS,
      };
    case "usage": {
      // {"usage": {"used": 150000, "size": 200000}}: ACP's usage_update (T3's context ring).
      const usage = r.record(head);
      const used = r.at("used").int(usage.used);
      const size = r.at("size").int(usage.size ?? 0);
      if (used < 0 || size < 0) r.fail("used and size can't be negative");
      return { op: "usage", used, size };
    }
    case "fail": {
      const code = optional(step, "code", (v) => r.at("code").int(v));
      const crash = optional(step, "crash", (v) => r.at("crash").boolean(v)) === true;
      return { op: "fail", message: r.nonEmpty(head), ...(code === undefined ? {} : { code }), ...(crash ? { crash: true as const } : {}) };
    }
    case "end":
      return { op: "end", stopReason: head === true ? "end_turn" : r.oneOf(head, STOP_REASONS) };
  }
}

/** An MCP `tools/call` result as codex-acp reports it; T3 shows `structuredContent`. */
function mcpResult(output: unknown): unknown {
  const text = typeof output === "string" ? output : JSON.stringify(output);
  return {
    result: {
      content: [{ type: "text", text }],
      ...(isRecord(output) ? { structuredContent: output } : {}),
    },
  };
}

function parsePlanEntry(value: unknown, reader: Reader): PlanEntry {
  if (typeof value === "string") return { content: reader.nonEmpty(value), status: "pending", priority: "medium" };
  const entry = reader.record(value);
  return {
    content: reader.at("content").nonEmpty(entry.content),
    status:
      entry.status === undefined
        ? "pending"
        : reader.at("status").oneOf(entry.status, ["pending", "in_progress", "completed"] as const),
    priority:
      entry.priority === undefined
        ? "medium"
        : reader.at("priority").oneOf(entry.priority, ["high", "medium", "low"] as const),
  };
}

function parseAsk(value: unknown, reader: Reader): PermissionAsk {
  if (value === true) {
    return {
      options: (["allow_once", "allow_always", "reject_once"] as const).map((kind) => ({
        kind,
        name: PERMISSION_NAMES[kind],
      })),
    };
  }
  const ask = reader.record(value);
  for (const key of Object.keys(ask)) {
    if (!["title", "description", "options", "leaveOpen"].includes(key)) reader.fail(`unknown option ${JSON.stringify(key)}`);
  }
  const kinds =
    ask.options === undefined
      ? (["allow_once", "allow_always", "reject_once"] as const)
      : reader
          .at("options")
          .array(ask.options)
          .map((kind, index) =>
            reader.at("options").at(index).oneOf(kind, Object.keys(PERMISSION_NAMES) as Array<PermissionKind>),
          );
  if (kinds.length === 0) reader.at("options").fail("needs at least one option");
  return compact<PermissionAsk>({
    title: optional(ask, "title", (v) => reader.at("title").nonEmpty(v)),
    description: optional(ask, "description", (v) => reader.at("description").nonEmpty(v)),
    options: kinds.map((kind) => ({ kind, name: PERMISSION_NAMES[kind] })),
    leaveOpen: ask.leaveOpen === undefined ? undefined : reader.at("leaveOpen").boolean(ask.leaveOpen) || undefined,
  });
}

function toolOp(
  step: Json,
  reader: Reader,
  base: ToolBase,
  defaultStatus: ToolCall["status"] = "completed",
): Op {
  const ask = optional(step, "ask", (v) => (v === false ? undefined : parseAsk(v, reader.at("ask"))));
  for (const branch of ["onAccept", "onDecline", "onCancel"]) {
    if (step[branch] !== undefined && ask === undefined) {
      reader.at(branch).fail('only applies to tools with "ask"');
    }
  }
  const tool = compact<ToolCall>({
    ...base,
    title: optional(step, "title", (v) => reader.at("title").nonEmpty(v)) ?? base.title,
    id: optional(step, "id", (v) => reader.at("id").nonEmpty(v)),
    ms: optional(step, "ms", (v) => reader.at("ms").ms(v)) ?? DEFAULT_TOOL_MS,
    status:
      optional(step, "status", (v) => reader.at("status").oneOf(v, ["completed", "failed"] as const)) ??
      defaultStatus,
    declinedOutput: step.declinedOutput ?? base.declinedOutput,
    ask,
    onAccept: optional(step, "onAccept", (v) => parseSteps(v, reader.at("onAccept"))),
    onDecline: optional(step, "onDecline", (v) => parseSteps(v, reader.at("onDecline"))),
    onCancel: optional(step, "onCancel", (v) => parseSteps(v, reader.at("onCancel"))),
  });
  return { op: "tool", tool };
}

const FIELD_ID = /^[A-Za-z][A-Za-z0-9_-]*$/;

function parseField(value: unknown, reader: Reader): QuestionField {
  const field = reader.record(value);
  for (const key of Object.keys(field)) {
    if (!["id", "title", "description", "options", "type", "required"].includes(key)) {
      reader.fail(`unknown option ${JSON.stringify(key)}`);
    }
  }
  const id = reader.at("id").nonEmpty(field.id);
  if (!FIELD_ID.test(id)) reader.at("id").fail("use letters, digits, _ and -");
  const type =
    field.type === undefined ? "string" : reader.at("type").oneOf(field.type, ["string", "boolean"] as const);
  const options = field.options === undefined ? [] : reader.at("options").strings(field.options);
  if (type === "boolean" && options.length > 0) reader.at("options").fail("boolean fields have no options");
  return compact<QuestionField>({
    id,
    title: field.title === undefined ? id : reader.at("title").nonEmpty(field.title),
    description: optional(field, "description", (v) => reader.at("description").nonEmpty(v)),
    options,
    type,
    required: field.required === undefined ? true : reader.at("required").boolean(field.required),
  });
}

function parseQuestion(step: Json, reader: Reader): Question {
  const message = reader.nonEmpty(step.question);
  let fields: ReadonlyArray<QuestionField>;
  if (step.fields !== undefined) {
    for (const key of ["id", "title", "description", "options"]) {
      if (step[key] !== undefined) reader.at(key).fail('use either "fields" or the single-field shorthand');
    }
    fields = reader.at("fields").array(step.fields).map((field, index) => parseField(field, reader.at("fields").at(index)));
    if (fields.length === 0) reader.at("fields").fail("needs at least one field");
  } else {
    fields = [
      parseField(
        compact({
          id: step.id ?? "answer",
          title: step.title ?? "Question",
          description: step.description ?? message,
          options: step.options,
        }),
        reader,
      ),
    ];
  }
  const ids = new Set<string>();
  for (const field of fields) {
    if (ids.has(field.id)) reader.at("fields").fail(`duplicate field id ${JSON.stringify(field.id)}`);
    ids.add(field.id);
  }
  const branch = optional(step, "branch", (v) => reader.at("branch").nonEmpty(v)) ?? fields[0]!.id;
  if (!ids.has(branch)) reader.at("branch").fail(`no field ${JSON.stringify(branch)}`);
  const on: Record<string, Ops> = {};
  if (step.on !== undefined) {
    for (const [value, steps] of Object.entries(reader.at("on").record(step.on))) {
      on[value] = parseSteps(steps, reader.at("on").at(value));
    }
  }
  return compact<Question>({
    message,
    fields,
    branch,
    on,
    onDecline: optional(step, "onDecline", (v) => parseSteps(v, reader.at("onDecline"))),
    onCancel: optional(step, "onCancel", (v) => parseSteps(v, reader.at("onCancel"))),
  });
}

const QA_RESPOND_KEYS = ["approvals", "answers", "secrets", "interruptAfterMs"];
const QA_EXPECT_KEYS = ["run", "items", "absent", "tools", "linked", "approvals", "questions", "secrets", "text", "notText"];

function knownKeys(record: Json, keys: ReadonlyArray<string>, reader: Reader): Json {
  for (const key of Object.keys(record)) {
    if (!keys.includes(key)) reader.fail(`unknown key ${JSON.stringify(key)}`);
  }
  return record;
}

function parseQa(value: unknown, reader: Reader): ReadonlyArray<QaRun> {
  return reader.array(value).map((entry, index) => {
    const r = reader.at(index);
    const run = knownKeys(r.record(entry), ["name", "respond", "expect"], r);
    const respond = run.respond === undefined ? {} : knownKeys(r.at("respond").record(run.respond), QA_RESPOND_KEYS, r.at("respond"));
    const expect = run.expect === undefined ? {} : knownKeys(r.at("expect").record(run.expect), QA_EXPECT_KEYS, r.at("expect"));
    return {
      name: r.at("name").nonEmpty(run.name),
      // Value shapes are checked where they are used (dev/respond.ts, dev/expect.ts).
      respond: respond as QaResponses,
      expect: expect as QaExpect,
    };
  });
}

const SCRIPT_KEYS = ["$comment", "name", "title", "description", "chunkMs", "steps", "qa"];

/** Parses a script; `name` is the file name (or "inline") and wins over the JSON's own. */
export function parseScript(value: unknown, name: string): Script {
  const reader = new Reader(name);
  const json = reader.record(value);
  for (const key of Object.keys(json)) {
    if (!SCRIPT_KEYS.includes(key)) reader.fail(`unknown key ${JSON.stringify(key)}`);
  }
  if (json.name !== undefined && json.name !== name) {
    reader.at("name").fail(`must match the file name ${JSON.stringify(name)}`);
  }
  const ops = parseSteps(json.steps, reader.at("steps"));
  checkVariables(json.steps, reader.at("steps"), knownVariables(ops));
  return compact<Script>({
    name,
    title: json.title === undefined ? name : reader.at("title").nonEmpty(json.title),
    description: json.description === undefined ? "" : reader.at("description").string(json.description),
    chunkMs: optional(json, "chunkMs", (v) => reader.at("chunkMs").ms(v)),
    ops,
    qa: json.qa === undefined ? [] : parseQa(json.qa, reader.at("qa")),
  });
}

/** `{{…}}` anywhere in a step; the engine fills `[\w.-]+` names only. */
const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;

/** `input`, `decision`, `secret.status`, `from` (a delivered handoff's sender), `intro.apps` (the intro's apps line answered, select.ts) and `answers.<id>` for every question field in the script. */
function knownVariables(ops: Ops): ReadonlySet<string> {
  const known = new Set(["input", "decision", "secret.status", "from", "intro.apps"]);
  const visit = (list: Ops | undefined): void => {
    for (const op of list ?? []) {
      if (op.op === "question") {
        for (const field of op.question.fields) known.add(`answers.${field.id}`);
        Object.values(op.question.on).forEach(visit);
        visit(op.question.onDecline);
        visit(op.question.onCancel);
      } else if (op.op === "tool" || op.op === "together") {
        for (const tool of op.op === "tool" ? [op.tool] : op.tools) {
          visit(tool.onAccept);
          visit(tool.onDecline);
          visit(tool.onCancel);
        }
      } else if (op.op === "secret") {
        visit(op.secret.onSaved);
        visit(op.secret.onDeclined);
        visit(op.secret.onCancelled);
        visit(op.secret.onUnavailable);
      }
    }
  };
  visit(ops);
  return known;
}

/** Fails on a misspelled `{{variable}}`, which would otherwise reach the UI verbatim. */
function checkVariables(value: unknown, reader: Reader, known: ReadonlySet<string>): void {
  if (typeof value === "string") {
    for (const match of value.matchAll(PLACEHOLDER)) {
      const name = (match[1] ?? "").trim();
      if (!known.has(name)) {
        reader.fail(`unknown variable {{${name}}} (known: ${[...known].map((entry) => `{{${entry}}}`).join(", ")})`);
      }
    }
  } else if (Array.isArray(value)) {
    value.forEach((entry, index) => checkVariables(entry, reader.at(index), known));
  } else if (isRecord(value)) {
    for (const [key, entry] of Object.entries(value)) checkVariables(entry, reader.at(key), known);
  }
}

/** Parses a script from JSON text (a file or an inline `/script {…}` prompt). */
export function parseScriptText(text: string, name: string): Script {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw new ScriptError({ message: `${name}: invalid JSON (${cause instanceof Error ? cause.message : String(cause)})` });
  }
  return parseScript(value, name);
}
