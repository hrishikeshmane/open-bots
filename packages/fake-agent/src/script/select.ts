/**
 * Turns the user's prompt into the ops the engine runs. The Phase 0 slash
 * commands (/approve, /slow, /think, /fail, echo) are built-in scripts, so
 * everything goes through one engine.
 */
import { parseScenario, replyFor, type FakeScenario } from "../scenarios.ts";
import { listScripts, loadScript, scriptDirs } from "./catalog.ts";
import { parseScriptText } from "./parse.ts";
import type { Ops } from "./types.ts";

export interface Selection {
  /** "echo", "approve", … for built-ins, the script name otherwise. */
  readonly name: string;
  readonly ops: Ops;
  readonly chunkMs?: number;
  readonly vars: Readonly<Record<string, string>>;
}

export interface SelectOptions {
  readonly dirs?: ReadonlyArray<string>;
  /** Runs for plain prompts instead of the echo (OPEN_BOTS_FAKE_DEFAULT_SCRIPT). */
  readonly defaultScript?: string;
  /** `/persona`'s reply: what the session loaded when it started (instructions.ts). */
  readonly personaReply?: () => string;
}

/** The Phase 0 scenarios, unchanged in what they emit and say. */
export function builtinOps(scenario: Exclude<FakeScenario, { kind: "script" | "inline" | "list" | "persona" }>): Ops {
  switch (scenario.kind) {
    case "echo":
      return [{ op: "say", text: replyFor(scenario.text) }];
    case "think":
      return [
        { op: "think", text: "Thinking about how to answer without a model…" },
        { op: "say", text: replyFor(scenario.text) },
      ];
    case "slow":
      return [
        {
          op: "say",
          // Paragraphs, because T3 delivers streamed text a paragraph at a time.
          text: `${replyFor(scenario.text)}\n\nThis reply streams slowly, one paragraph at a time.\n\nPress Stop or steer it while it is still running.`,
          chunkMs: 300,
        },
      ];
    case "fail":
      return [{ op: "fail", message: "Fake agent: scripted failure" }];
    case "approve": {
      const action = scenario.text || "do the thing";
      return [
        {
          op: "tool",
          tool: {
            kind: "execute",
            title: `Fake action: ${action}`,
            rawInput: { action },
            rawOutput: { allowed: true },
            declinedOutput: { allowed: false },
            ms: 0,
            status: "completed",
            ask: {
              options: [
                { kind: "allow_once", name: "Allow once" },
                { kind: "allow_always", name: "Always allow" },
                { kind: "reject_once", name: "Deny" },
              ],
            },
            onAccept: [{ op: "say", text: `Approved. I pretended to ${action}.` }],
            onDecline: [{ op: "say", text: `Denied. I did not ${action}.` }],
            onCancel: [{ op: "say", text: "The request was cancelled." }],
          },
        },
      ];
    }
  }
}

function catalogueReply(dirs: ReadonlyArray<string>, problem?: string): Ops {
  const lines = listScripts(dirs).map((script) =>
    script.error === undefined
      ? `- \`/script ${script.name}\`: ${script.title}`
      : `- \`${script.name}\` is broken: ${script.error}`,
  );
  const intro = problem === undefined ? "Fake agent scripts:" : `${problem}. Fake agent scripts:`;
  return [{ op: "say", text: [intro, "", ...lines].join("\n"), chunkMs: 0 }];
}

function named(name: string, input: string, dirs: ReadonlyArray<string>): Selection {
  try {
    const script = loadScript(name, dirs);
    return {
      name,
      ops: script.ops,
      ...(script.chunkMs === undefined ? {} : { chunkMs: script.chunkMs }),
      vars: { input },
    };
  } catch (error) {
    return {
      name: "list",
      ops: catalogueReply(dirs, error instanceof Error ? error.message : String(error)),
      vars: {},
    };
  }
}

/**
 * bot-web's creation intro: its first line is exactly this (bot-kit `bots/intro.ts`
 * INTRO_MARKER, kept in step by hand: this package doesn't depend on bot-kit).
 */
export const INTRO_MARKER_LINE = /^\s*\[open-bots intro\][^\S\r\n]*(?:\r?\n|$)/;

/**
 * A handoff or an answer the OpenBots launcher delivered (bot-kit handoffs envelope): `<handoff-N …>`
 * with the task in `<task-N>`, or `<answer-N …>` with the answer in `<context-N>`. Kept in step by
 * hand (this package doesn't depend on bot-kit).
 */
const ENVELOPE = /^<(handoff|answer)-([0-9a-f]{8}) from="([^"]*)"/;

export function envelopeOf(prompt: string): { readonly kind: "handoff" | "answer"; readonly from: string; readonly task: string; readonly answer: string } | null {
  const head = ENVELOPE.exec(prompt.trimStart());
  if (head === null) return null;
  const nonce = head[2]!;
  const inner = (tag: string) => {
    const open = `<${tag}-${nonce}>`;
    const start = prompt.indexOf(open);
    const end = prompt.indexOf(`</${tag}-${nonce}>`);
    return start === -1 || end === -1 ? "" : prompt.slice(start + open.length, end).trim();
  };
  return { kind: head[1] as "handoff" | "answer", from: head[3]!.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"), task: inner("task"), answer: inner("context") };
}

export function selectScript(prompt: string, options: SelectOptions = {}): Selection {
  const dirs = options.dirs ?? scriptDirs();
  // A delivered handoff: a task that is a fake-agent command runs it (QA); any other runs the
  // `handoff-answer` script. A delivered answer runs `handoff-result`.
  const envelope = envelopeOf(prompt);
  if (envelope !== null) {
    if (envelope.kind === "answer") return { ...named("handoff-result", envelope.answer, dirs), vars: { input: envelope.answer, from: envelope.from } };
    if (envelope.task.startsWith("/")) return selectScript(envelope.task, options);
    return { ...named("handoff-answer", envelope.task, dirs), vars: { input: envelope.task, from: envelope.from } };
  }
  // A new Bot's intro answers with a role summary and a question card, like a real Bot would.
  if (INTRO_MARKER_LINE.test(prompt)) return named("intro", "", dirs);
  const scenario = parseScenario(prompt);
  switch (scenario.kind) {
    case "list":
      return { name: "list", ops: catalogueReply(dirs), vars: {} };
    case "persona":
      return {
        name: "persona",
        ops: [{ op: "say", text: options.personaReply?.() ?? "**Fake agent** (no model was called): no session instructions to show.", chunkMs: 0 }],
        vars: {},
      };
    case "script":
      return named(scenario.name, scenario.input, dirs);
    case "inline":
      try {
        const script = parseScriptText(scenario.json, "inline");
        return {
          name: "inline",
          ops: script.ops,
          ...(script.chunkMs === undefined ? {} : { chunkMs: script.chunkMs }),
          vars: {},
        };
      } catch (error) {
        return {
          name: "inline",
          ops: [{ op: "say", text: `Invalid inline script: ${error instanceof Error ? error.message : String(error)}` }],
          vars: {},
        };
      }
    case "echo":
      if (options.defaultScript !== undefined && options.defaultScript.length > 0) {
        return named(options.defaultScript, scenario.text, dirs);
      }
      return { name: "echo", ops: builtinOps(scenario), vars: { input: scenario.text } };
    default:
      return { name: scenario.kind, ops: builtinOps(scenario), vars: {} };
  }
}
