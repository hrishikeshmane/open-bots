/**
 * Turns the user's prompt into the ops the engine runs. The Phase 0 slash
 * commands (/approve, /slow, /think, /fail, echo) are built-in scripts, so
 * everything goes through one engine.
 */
import { proactiveReply } from "../proactive.ts";
import { parseScenario, replyFor, type FailCause, type FakeScenario } from "../scenarios.ts";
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
  /** `/recall`'s reply: this conversation's earlier messages (sessions.ts `history`). */
  readonly recallReply?: () => string;
}

/**
 * `/fail <cause>`: the ACP error a real provider's agent answers a prompt with for that cause, so
 * the chat's classifier (bot-kit providerErrors `failureAction`) reads it as it reads theirs: ACP's
 * auth_required code for a sign-in, Claude's own words for a model, a usage limit, the network and an overload.
 */
export const FAILURES: Readonly<Record<FailCause, { readonly message: string; readonly code?: number }>> = {
  plain: { message: "Fake agent: scripted failure" },
  auth: { message: "Authentication required", code: -32000 },
  model: { message: "API Error (claude-haiku-4-5): 400 The provided model identifier is invalid." },
  usage: { message: "Claude AI usage limit reached." },
  network: { message: "API Error: Connection error." },
  // Claude Code's words for the Anthropic API's 529.
  overloaded: { message: 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}' },
};

/** The Phase 0 scenarios, unchanged in what they emit and say. */
export function builtinOps(scenario: Exclude<FakeScenario, { kind: "script" | "inline" | "list" | "persona" | "recall" }>): Ops {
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
      return [{ op: "fail", ...FAILURES[scenario.cause] }];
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

/** "the owner" in the intro's no-apps line, as the Bot would say it to them. */
const toOwner = (text: string) =>
  text
    .replace(/\bthe owner's\b/g, "your")
    .replace(/\bthe owner (\w+?)s\b/g, "you $1")
    .replace(/\bthe owner\b/g, "you")
    .replace(/\bthey\b/g, "you")
    .replace(/\btheir\b/g, "your")
    .replace(/\bits folder\b/g, "my folder");

/**
 * The intro's apps line answered plainly (`{{intro.apps}}` in scripts/intro.json): what bot-kit's
 * intro asks in "2. **Your apps**: …" (the apps it was given, the ones Connect apps lists here, or
 * none where apps can't run), so a run shows what this install can really offer. Kept in step by
 * hand with bot-kit `bots/intro.ts`; empty when the intro has no apps item (Codex).
 */
export function introAppsReply(prompt: string): string {
  const line = /^2\. \*\*Your apps\*\*: (.*)$/m.exec(prompt)?.[1];
  if (line === undefined) return "";
  const gave = /OpenBots gave you (.*?)\. Name them/.exec(line)?.[1];
  if (gave !== undefined) return `**Apps:** ${gave}.`;
  const helps = /would help most \(([^)]*)\)/.exec(line)?.[1];
  const without = /\(for example: ([^)]*)\)/.exec(line)?.[1];
  if (/Apps can't run on this computer/.test(line)) {
    return `**Apps:** none, this computer can't run them. Without them I can ${toOwner(without ?? "help with what you share here")}. You can add apps later in Connect apps, from another computer that can run them.`;
  }
  if (helps !== undefined) return `**Apps:** none yet. ${helps} would help most, and you can connect them in Connect apps.`;
  if (without !== undefined) return `**Apps:** none yet. Without them I can ${toOwner(without)}. You can add apps later in Connect apps.`;
  return "**Apps:** none yet.";
}

/**
 * The launcher's "Describe a Bot" turn (`POST /v1/drafts`): its prompt's first line is exactly
 * this (bot-kit `bots/describe.ts` DESCRIBE_MARKER, kept in step by hand).
 */
export const DESCRIBE_MARKER_LINE = /^\s*\[open-bots describe\][^\S\r\n]*(?:\r?\n|$)/;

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

/**
 * A room message the OpenBots launcher delivered (bot-kit rooms envelope): `<room-N …>` with the
 * member's own mention name in `<roster-N>you=@Name …`, the owner's message in the last
 * `<from-N kind="owner">`, in round 2 the task a member handed over (`handoff="yes"`), and the
 * catch-up of what the room said since its last turn (`<since-N>`, QA's `/since` echoes it). Kept
 * in step by hand (this package doesn't depend on bot-kit).
 */
export function roomEnvelopeOf(prompt: string): { readonly you: string; readonly owner: string; readonly handoff: { readonly from: string; readonly task: string } | null; readonly since: string | null } | null {
  const head = /^<room-([0-9a-f]{8}) /.exec(prompt.trimStart());
  if (head === null) return null;
  const nonce = head[1]!;
  const you = new RegExp(`<roster-${nonce}>you=@([A-Za-z0-9_-]+)`).exec(prompt)?.[1] ?? "";
  const owners = [...prompt.matchAll(new RegExp(`<from-${nonce} kind="owner">([\\s\\S]*?)</from-${nonce}>`, "g"))];
  const handed = new RegExp(`<from-${nonce} kind="bot" name="@([^"]*)" handoff="yes">@[^ ]+ handed this to you: ([\\s\\S]*?)</from-${nonce}>`).exec(prompt);
  const sinceBody = new RegExp(`<since-${nonce}[^>]*>([\\s\\S]*?)</since-${nonce}>`).exec(prompt)?.[1] ?? null;
  // One line each, "owner: …" or "@Name: …", without the tags.
  const since =
    sinceBody === null
      ? null
      : [...sinceBody.matchAll(new RegExp(`<from-${nonce} kind="(owner|bot)"(?: name="@([^"]*)")?[^>]*>([\\s\\S]*?)</from-${nonce}>`, "g"))].map((match) => `${match[1] === "owner" ? "owner" : `@${match[2]}`}: ${match[3]!.trim()}`).join("\n");
  return { you, owner: owners.at(-1)?.[1]?.trim() ?? "", handoff: handed === null ? null : { from: handed[1]!, task: handed[2]!.trim() }, since };
}

export function selectScript(prompt: string, options: SelectOptions = {}): Selection {
  const dirs = options.dirs ?? scriptDirs();
  // A room message: the line `[@Me] /command` (QA) in the handed-over task or the owner's message
  // runs that command; a task or message that is itself a command runs it; else `room-reply`.
  const room = roomEnvelopeOf(prompt);
  if (room !== null) {
    const text = room.handoff?.task ?? room.owner;
    const mine = text.split("\n").map((line) => new RegExp(`^\\[@${room.you}\\]\\s+(.*)$`, "i").exec(line.trim())?.[1]).find((line) => line !== undefined);
    // `/since` (QA): says the catch-up it was given, so a test can see what it read without being woken.
    if ((mine ?? text).trim() === "/since") return { name: "since", ops: [{ op: "say", text: room.since === null ? "Nothing since my last turn." : `Since my last turn:\n${room.since}`, chunkMs: 0 }], vars: {} };
    if (mine !== undefined) return selectScript(mine, options);
    if (text.startsWith("/")) return selectScript(text, options);
    return { ...named("room-reply", text, dirs), vars: { input: text, from: room.you } };
  }
  // A delivered handoff: a task that is a fake-agent command runs it (QA); any other runs the
  // `handoff-answer` script. A delivered answer runs `handoff-result`.
  const envelope = envelopeOf(prompt);
  if (envelope !== null) {
    if (envelope.kind === "answer") return { ...named("handoff-result", envelope.answer, dirs), vars: { input: envelope.answer, from: envelope.from } };
    if (envelope.task.startsWith("/")) return selectScript(envelope.task, options);
    return { ...named("handoff-answer", envelope.task, dirs), vars: { input: envelope.task, from: envelope.from } };
  }
  // A new Bot's intro answers with a role summary and a question card, like a real Bot would.
  if (INTRO_MARKER_LINE.test(prompt)) {
    const intro = named("intro", "", dirs);
    return intro.name === "intro" ? { ...intro, vars: { ...intro.vars, "intro.apps": introAppsReply(prompt) } } : intro;
  }
  // A "Describe a Bot" draft answers with one JSON object, like the model the launcher asks.
  if (DESCRIBE_MARKER_LINE.test(prompt)) return named("describe", "", dirs);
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
    case "recall":
      return { name: "recall", ops: [{ op: "say", text: options.recallReply?.() ?? "**Fake agent** (no model was called): nothing came before in this conversation.", chunkMs: 0 }], vars: {} };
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
    case "echo": {
      // OpenBots' morning brief and check-in routines (proactive.ts): a scripted reply from their facts.
      const proactive = proactiveReply(scenario.text);
      if (proactive !== null) return { name: "proactive", ops: [{ op: "say", text: proactive }], vars: {} };
      if (options.defaultScript !== undefined && options.defaultScript.length > 0) {
        return named(options.defaultScript, scenario.text, dirs);
      }
      return { name: "echo", ops: builtinOps(scenario), vars: { input: scenario.text } };
    }
    default:
      return { name: scenario.kind, ops: builtinOps(scenario), vars: {} };
  }
}
