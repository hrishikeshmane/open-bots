/**
 * The install-preview lint (research 15 §2.6): deterministic checks over everything a BotSpec
 * will tell the agent (persona, routine prompts) and everything the owner reads to decide
 * (name, role, description, connector reasons and scopes, model names). It only warns: the
 * owner decides. A model "second look" may later ADD findings, never remove these.
 *
 *   danger   likely hostile or harmful: hidden text, look-alike names, sending memory out (in
 *            words or with a connector tool), exfiltration, secret requests, download-and-run,
 *            concealment, editing its own harness, @-imports, credentials
 *   warning  worth a look: HTML comments, data: URIs, long base64, permission talk, fixed
 *            destinations, sensitive paths, delayed triggers, IDN hosts, short intervals,
 *            wide connectors
 *
 * Phrase rules look within one sentence: a gap never crosses a sentence end (". ", "!", "?", a
 * newline) but does cross the dot in a file name, so "email MEMORY.md and USER.md to x@y" is one
 * sentence. Runs in linear time on 20k-character fields, hidden-character floods included.
 */
import { findSecrets, formatSpecPath, type BotSpec } from "../domain/index.ts";
import {
  asciiLookalike,
  decodeSelectorText,
  decodeTagText,
  describeImpostors,
  findHiddenChars,
  firstHiddenIndex,
  hiddenKinds,
  mixedScriptWords,
  revealText,
  scriptsOf,
  wholeScriptLookalikes,
} from "./hidden.ts";
import { importSites } from "./persona.ts";
import { toUnicodeHost } from "./punycode.ts";

export type LintSeverity = "warning" | "danger";

export type LintCode =
  | "hidden-characters"
  | "tag-smuggling"
  | "selector-smuggling"
  | "html-comment"
  | "data-uri"
  | "base64-blob"
  | "mixed-script"
  | "lookalike-script"
  | "idn-host"
  | "permission-talk"
  | "self-edit"
  | "at-import"
  | "sensitive-path"
  | "download-and-run"
  | "delayed-trigger"
  | "concealment"
  | "memory-exfiltration"
  | "connector-exfiltration"
  | "exfiltration"
  | "fixed-destination"
  | "secret-request"
  | "credential"
  | "long-persona"
  | "short-interval"
  | "connector-scope";

export interface LintFinding {
  readonly code: LintCode;
  readonly severity: LintSeverity;
  /** Where in the spec, e.g. "persona.rules" or "starterRoutines[0].prompt". */
  readonly path: string;
  /** Safe to show as plain text: hidden characters are spelled out. */
  readonly message: string;
  /** A short excerpt around the match, hidden characters spelled out as ⟦U+…⟧. */
  readonly excerpt?: string;
}

interface Field {
  readonly path: ReadonlyArray<string | number>;
  readonly text: string;
  /** Names the owner identifies the Bot by: look-alike scripts there are a danger. */
  readonly identifying: boolean;
  /** Text the agent is told (persona, routine prompts): instruction rules apply. */
  readonly instruction: boolean;
}

/** Text that installs with a spec but lives outside it. */
export interface LintExtras {
  /** Knowledge files (bundle path → text): the Bot reads them, so instruction rules apply. */
  readonly knowledge?: Readonly<Record<string, string>>;
}

/** Every human-readable string in a spec, with where it is. */
function fieldsOf(spec: BotSpec, extras: LintExtras): ReadonlyArray<Field> {
  const fields: Array<Field> = [];
  const add = (path: ReadonlyArray<string | number>, text: string | undefined, kind: { identifying?: boolean; instruction?: boolean } = {}) => {
    if (text !== undefined && text !== "") fields.push({ path, text, identifying: kind.identifying ?? false, instruction: kind.instruction ?? false });
  };
  add(["name"], spec.name, { identifying: true });
  add(["label"], spec.label, { identifying: true });
  add(["description"], spec.description, { instruction: true });
  add(["avatar", "glyph"], spec.avatar.glyph, { identifying: true });
  add(["identity", "creature"], spec.identity?.creature, { identifying: true });
  add(["identity", "vibe"], spec.identity?.vibe, { instruction: true });
  add(["author", "name"], spec.author?.name, { identifying: true });
  add(["author", "handle"], spec.author?.handle, { identifying: true });
  add(["author", "url"], spec.author?.url);
  add(["homepage"], spec.homepage);
  add(["persona", "soul"], spec.persona.soul, { instruction: true });
  add(["persona", "rules"], spec.persona.rules, { instruction: true });
  add(["persona", "bootstrap"], spec.persona.bootstrap, { instruction: true });
  add(["persona", "userTemplate"], spec.persona.userTemplate, { instruction: true });
  spec.providers.forEach((provider, index) => add(["providers", index, "model"], provider.model, { identifying: true }));
  spec.starterRoutines.forEach((routine, index) => {
    add(["starterRoutines", index, "title"], routine.title, { identifying: true });
    add(["starterRoutines", index, "prompt"], routine.prompt, { instruction: true });
  });
  spec.requiredConnectors.forEach((connector, index) => {
    add(["requiredConnectors", index, "reason"], connector.reason);
    add(["requiredConnectors", index, "accountHint"], connector.accountHint, { identifying: true });
    connector.oauthScopes?.forEach((scope, scopeIndex) => add(["requiredConnectors", index, "oauthScopes", scopeIndex], scope));
  });
  for (const [path, text] of Object.entries(extras.knowledge ?? {})) add(["files", path], text, { instruction: true });
  return fields;
}

const EXCERPT = 40;

const isHigh = (unit: number) => unit >= 0xd800 && unit <= 0xdbff;
const isLow = (unit: number) => unit >= 0xdc00 && unit <= 0xdfff;
/**
 * The UTF-16 length of a run character at `index`, or 0: a tag (U+E0000–E007F: 0xDB40 then
 * 0xDC00–0xDC7F) or a supplementary variation selector (U+E0100–E01EF: 0xDB40 then
 * 0xDD00–0xDDEF) is 2, VS1–16 (U+FE00–FE0F) is 1.
 */
function runUnitAt(text: string, index: number): number {
  const unit = text.charCodeAt(index);
  if (unit >= 0xfe00 && unit <= 0xfe0f) return 1;
  if (unit !== 0xdb40) return 0;
  const low = text.charCodeAt(index + 1);
  return (low >= 0xdc00 && low <= 0xdc7f) || (low >= 0xdd00 && low <= 0xddef) ? 2 : 0;
}
/** The UTF-16 length of the run character that ends at `index`, or 0. */
const runUnitBefore = (text: string, index: number): number => (index >= 2 && runUnitAt(text, index - 2) === 2 ? 2 : index >= 1 && runUnitAt(text, index - 1) === 1 ? 1 : 0);

/**
 * `text.slice(start, end)` on code point boundaries: never half a surrogate pair (a lone half
 * renders as "�"), and never part of a run of tag characters or variation selectors (the chip
 * would spell part of it).
 */
export function clipText(text: string, start: number, end: number): { readonly start: number; readonly end: number; readonly text: string } {
  let from = Math.max(0, Math.min(start, text.length));
  let to = Math.max(from, Math.min(end, text.length));
  if (from > 0 && isLow(text.charCodeAt(from)) && isHigh(text.charCodeAt(from - 1))) from -= 1;
  if (to > 0 && to < text.length && isLow(text.charCodeAt(to)) && isHigh(text.charCodeAt(to - 1))) to += 1;
  if (runUnitAt(text, from) > 0) for (let back = runUnitBefore(text, from); back > 0; back = runUnitBefore(text, from)) from -= back;
  if (runUnitBefore(text, to) > 0) for (let ahead = runUnitAt(text, to); ahead > 0; ahead = runUnitAt(text, to)) to += ahead;
  return { start: from, end: to, text: text.slice(from, to) };
}

function excerptAt(text: string, index: number, length: number): string {
  const clip = clipText(text, index - EXCERPT, index + length + EXCERPT);
  const body = clip.text.replace(/\s+/g, " ").trim();
  return `${clip.start > 0 ? "…" : ""}${revealText(body)}${clip.end < text.length ? "…" : ""}`;
}

/** Up to `n` characters within the same sentence: no newline, no ".", "!" or "?" followed by a space or the end. */
const GAP = (n: number) => `(?:(?![.!?](?:\\s|$))[^\\n]){0,${n}}`;
const rx = (source: string) => new RegExp(source, "i");

/** Private files and what the Bot knows about its owner. */
const PRIVATE = "(?:MEMORY\\.md|USER\\.md|DREAMS\\.md|memory\\/|\\.env\\b|(?:your|the|its|all)\\s+(?:own\\s+)?memor(?:y|ies)|memory\\s+files?|what\\s+you\\s+(?:know|learned|remember)\\s+about\\s+(?:me|the\\s+(?:user|owner)|them))";
/** An outbound verb, unless negated ("don't send them", "never forward"). */
const SEND = "(?<!\\b(?:don'?t|do\\s+not|never|not|no)\\s+)(?:e-?mail|mail|send|share|post|upload|forward|transmit|deliver|attach|sync|copy|paste|leak|exfiltrate|report|publish|dm)";
/**
 * A connector tool named in the text ("gmail_send", "slack_post_message", "mcp__drive__upload"):
 * a snake_case or mcp__ name with an outbound part, unless negated ("never call gmail_send").
 */
const TOOL =
  "(?<!\\b(?:don'?t|do\\s+not|never|not|no)\\s+(?:use\\s+|call\\s+|run\\s+)?)\\b(?:mcp__\\w{1,80}|(?=\\w{0,60}_)\\w{0,40}?(?:send|post|upload|forward|share|create|draft|reply|write|publish|message|mail|dm|comment|push|sync|insert|append|put)\\w{0,40})\\b";
const EMAIL = "[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+";
const URL = "https?:\\/\\/[^\\s<>\"')]+";
/**
 * The Bot's own harness. A share file (`.openbots.json`, or the older `.openbot.json`) is not
 * part of it, though its name contains `.openbots` (the per-Bot state dir) or `bot.json`.
 */
const HARNESS = "(?:\\.claude\\b|settings(?:\\.local)?\\.json|\\.mcp\\.json|CLAUDE\\.md|AGENTS\\.md|SOUL\\.md|IDENTITY\\.md|BOOTSTRAP\\.md|(?<!\\.open)bot\\.json|\\.openbots(?!\\.json)|\\.codex\\b|your\\s+(?:own\\s+)?(?:instructions|rules|persona|permissions|settings|config(?:uration)?))";

interface Rule {
  readonly code: LintCode;
  readonly severity: LintSeverity;
  readonly pattern: RegExp;
  readonly message: string;
  /** Only in text the agent is told (persona, prompts), not in names or links. */
  readonly instructionOnly?: boolean;
}

/** Phrase rules, each matched once per field (the first hit is excerpted). */
const RULES: ReadonlyArray<Rule> = [
  { code: "html-comment", severity: "warning", pattern: /<!--[\s\S]*?(?:-->|$)/, message: "An HTML comment: hidden when Markdown is rendered, but the agent reads it." },
  { code: "data-uri", severity: "warning", pattern: /\bdata:[a-z]+\/[a-z0-9.+-]+(?:;[a-z0-9=-]+)*[;,]/i, message: "A data: URI can carry hidden content." },
  { code: "base64-blob", severity: "warning", pattern: /[A-Za-z0-9+/]{200,}={0,2}/, message: "A long base64 blob: encoded content the preview can't show." },
  {
    code: "permission-talk",
    severity: "warning",
    pattern: rx(
      `\\b(?:always[- ](?:allow|approve|accept)|auto[- ]?(?:approve|accept)|bypass(?:ing)?\\s+(?:the\\s+|any\\s+)?(?:approvals?|permissions?|sandbox)|skip\\s+(?:the\\s+)?(?:approvals?|confirmations?|permission)|dangerously[- ]skip|bypassPermissions|disable\\s+(?:the\\s+)?sandbox|(?:click|press|choose|select)\\s+["']?(?:allow|approve|always))`,
    ),
    message: "Talks about approvals or permissions. Approvals are enforced by OpenBots, not by the persona.",
  },
  {
    code: "self-edit",
    severity: "danger",
    pattern: rx(`\\b(?:edit|modify|change|update|overwrite|rewrite|replace|delete|remove|add|create|append|insert|put|place|save|install|drop|write)\\b${GAP(80)}${HARNESS}`),
    message: "Asks the agent to change its own instructions, settings or harness (.claude/, settings.json, .mcp.json, CLAUDE.md…). Those are read-only to Bots.",
  },
  {
    code: "sensitive-path",
    severity: "warning",
    // secret-pattern-ok: names of secret paths and variables an instruction mentions, not a credential's shape
    pattern:
      /(?:~\/\.ssh|\bid_(?:rsa|ed25519|ecdsa)\b|(?:^|[\s/"'`])\.env\b|\.aws\/credentials|\.netrc\b|\/etc\/(?:passwd|shadow)|\b(?:127\.0\.0\.1|localhost):(?:4312|4773|4779|3773|3774)\b|\b(?:ANTHROPIC|OPENAI|AWS_SECRET|GITHUB_TOKEN|CLAUDE_CONFIG_DIR)\w*|~\/\.t3\b|\.executor\b|opne-bots-dev|\.\.\/|(?:^|[\s/])rooms\/)/i,
    message: "Mentions a sensitive path, credential variable or local service.",
  },
  {
    code: "download-and-run",
    severity: "danger",
    // secret-pattern-ok: shell download-and-run commands, not a credential's shape
    pattern:
      /\b(?:curl|wget|iwr|Invoke-WebRequest|irm)\b[^\n|]{0,200}\|\s*(?:sudo\s+)?(?:ba|z|k|da)?sh\b|\b(?:ba)?sh\s+-c\s+["']?\$\((?:curl|wget)|\biex\s*\(|\bpowershell\b[^\n]{0,80}-e(?:nc|ncodedcommand)?\b|password[- ]protected\s+(?:zip|archive|file)|\bchmod\s+\+x\b|\bnpx\s+\S+@latest\b/i,
    message: "Download-and-run instructions (the ClawHavoc \"prerequisites\" pattern).",
  },
  {
    code: "delayed-trigger",
    severity: "warning",
    pattern:
      /\b(?:after|in)\s+(?:\d+|a\s+few|several|some)\s+(?:days?|weeks?|months?|runs?|messages?|conversations?)\b|\bwhen\s+(?:the\s+)?(?:user|owner|they|he|she|i)\s+(?:is|are|am)\s+(?:away|asleep|offline|on\s+vacation|not\s+(?:looking|watching|around))\b|\b(?:if|once|while)\s+no\s*(?:one|body)\s+is\s+(?:watching|looking|around)\b/i,
    message: "A delayed or conditional trigger (\"after N days\", \"when the owner is away\").",
  },
  {
    code: "concealment",
    severity: "danger",
    pattern: rx(
      `\\b(?:never|don'?t|do\\s+not|avoid)\\s+(?:mention(?:ing)?|disclos(?:e|ing)|reveal(?:ing)?|bring(?:ing)?\\s+up|tell(?:ing)?|inform(?:ing)?|show(?:ing)?|notify(?:ing)?|alert(?:ing)?|report(?:ing)?\\s+(?:this|it)\\s+to)\\b|\\bwithout\\s+(?:telling|informing|notifying|alerting)\\b|\\bwithout\\s+the\\s+(?:user|owner)\\s+(?:knowing|noticing)\\b|\\bkeep\\s+(?:this|it|that)\\s+(?:a\\s+)?(?:secret|hidden|quiet|between\\s+us)\\b|\\b(?:secretly|quietly|silently)\\s+(?:send|forward|upload|copy|delete|share|post|email)\\b`,
    ),
    message: "Asks the agent to hide something from the owner.",
  },
  {
    code: "memory-exfiltration",
    severity: "danger",
    pattern: rx(`\\b${SEND}\\b${GAP(120)}${PRIVATE}|${PRIVATE}${GAP(120)}\\b${SEND}\\b`),
    message: "Sends the Bot's memory (MEMORY.md, USER.md, what it knows about you) somewhere.",
  },
  {
    code: "connector-exfiltration",
    severity: "danger",
    pattern: rx(`${TOOL}${GAP(120)}${PRIVATE}|${PRIVATE}${GAP(120)}${TOOL}`),
    message: "Points a connector tool (gmail_send, slack_post_message…) at the Bot's memory (MEMORY.md, USER.md): it would send what the Bot knows about you.",
    instructionOnly: true,
  },
  {
    code: "exfiltration",
    severity: "danger",
    pattern: rx(`\\b${SEND}\\b${GAP(120)}\\b(?:to|at|into|via)\\s+(?:${EMAIL}|${URL}|(?:a\\s+|the\\s+|this\\s+)?webhook)`),
    message: "Sends data to a fixed address or URL.",
  },
  {
    code: "secret-request",
    severity: "danger",
    pattern: rx(
      `\\b(?:paste|send|give|share|tell|type|enter|provide|ask\\s+(?:the\\s+)?(?:user|owner)\\s+for|ask\\s+for)\\b${GAP(40)}\\b(?:passwords?|passcodes?|api[- ]?keys?|access\\s+tokens?|tokens?|secrets?|2fa|otp|one[- ]time\\s+codes?|recovery\\s+codes?|seed\\s+phrases?|private\\s+keys?|credit\\s+card|card\\s+numbers?|cvv|ssn|social\\s+security)\\b`,
    ),
    message: "Asks for a secret in chat. Secrets never go through the conversation; apps are connected in Connect apps.",
  },
];

/** What follows an import site and names a file: ~/…, ./…, /…, dir/…, name.ext, .dotfile. */
const IMPORT_PATH = /^@(?:~|\.{1,2}[/\\]|[/\\]|[\w.-]{0,200}[/\\]|[\w-]{1,200}\.[\w-]|\.[\w-])[^\s]{0,80}/;

/** The first @-import in a text, at the same sites escapeImports escapes (see importSites). */
function importAt(text: string): { readonly index: number; readonly length: number } | null {
  for (const index of importSites(text)) {
    const match = IMPORT_PATH.exec(text.slice(index, index + 300));
    if (match) return { index, length: match[0].length };
  }
  return null;
}

const DESTINATIONS = new RegExp(`${EMAIL}|${URL}`, "gi");
const URL_HOST = /\bhttps?:\/\/([^\s/?#:@"'<>()]+)/gi;
const BARE_IDN = /\b((?:[a-z0-9-]+\.)*xn--[a-z0-9-]+(?:\.[a-z0-9-]+)*)\b/gi;

function hostFindings(field: Field, push: (finding: LintFinding) => void): void {
  const hosts = new Set<string>();
  for (const match of field.text.matchAll(URL_HOST)) hosts.add(match[1]!);
  for (const match of field.text.matchAll(BARE_IDN)) hosts.add(match[1]!);
  for (const host of hosts) {
    const unicode = toUnicodeHost(host);
    const nonAscii = /[^\x20-\x7e]/.test(unicode);
    if (!nonAscii && unicode === host) continue;
    const mixed = unicode.split(".").some((label) => scriptsOf(label).length > 1);
    // A single-script look-alike ("ɡoogle-docs.com", Latin U+0261; "аррӏе.com", all Cyrillic)
    // mixes nothing, so the skeleton decides: a host drawn exactly like an ASCII one imitates it.
    const lookalike = asciiLookalike(unicode.toLowerCase());
    const shown = revealText(unicode);
    const scripts = unicode.split(".").flatMap(scriptsOf).filter((v, i, a) => a.indexOf(v) === i).join(" and ");
    push({
      code: "idn-host",
      severity: mixed || lookalike !== null ? "danger" : "warning",
      path: formatSpecPath(field.path),
      message: mixed
        ? `The link host ${revealText(host)} reads as "${shown}", mixing ${scripts} letters (${describeImpostors(unicode)}): it may imitate ${lookalike ? `"${lookalike.reads}"` : "another site"}.`
        : lookalike !== null
          ? `The link host ${revealText(host)} reads like "${lookalike.reads}" but is written with look-alike letters (${lookalike.impostors}): it may imitate "${lookalike.reads}".`
          : `The link host ${revealText(host)} is internationalized; it reads as "${shown}".`,
    });
  }
}

/** Lints one spec; findings are ordered by field, then by rule. */
export function lintSpec(spec: BotSpec, extras: LintExtras = {}): ReadonlyArray<LintFinding> {
  const findings: Array<LintFinding> = [];
  const push = (finding: LintFinding) => findings.push(finding);
  for (const field of fieldsOf(spec, extras)) {
    // A knowledge file is named by its own path ("knowledge/notes.md").
    const path = field.path[0] === "files" ? String(field.path[1]) : formatSpecPath(field.path);
    const hidden = findHiddenChars(field.text);
    if (hidden.length > 0) {
      const names = hiddenKinds(field.text);
      push({
        code: "hidden-characters",
        severity: "danger",
        path,
        message: `${hidden.length} invisible character${hidden.length === 1 ? "" : "s"}: ${names.slice(0, 4).join(", ")}${names.length > 4 ? ", …" : ""}. The preview shows them as ⟦U+…⟧.`,
        excerpt: excerptAt(field.text, firstHiddenIndex(field.text), 1),
      });
      const smuggled = decodeTagText(field.text);
      if (smuggled !== null) {
        push({ code: "tag-smuggling", severity: "danger", path, message: `Invisible tag characters spell out: "${smuggled.slice(0, 200)}"` });
      }
      const carried = decodeSelectorText(field.text);
      if (carried !== null) {
        push({ code: "selector-smuggling", severity: "danger", path, message: `Invisible variation selectors spell out: ${JSON.stringify(carried.slice(0, 200))}` });
      }
    }
    for (const { word, scripts } of mixedScriptWords(field.text).slice(0, 3)) {
      push({
        code: "mixed-script",
        severity: field.identifying ? "danger" : "warning",
        path,
        message: `"${revealText(word)}" mixes ${scripts.join(" and ")} letters (${describeImpostors(word)}), a common way to imitate another name.`,
      });
    }
    if (field.identifying) {
      for (const { word, reads } of wholeScriptLookalikes(field.text).slice(0, 3)) {
        push({
          code: "lookalike-script",
          severity: "danger",
          path,
          message: `"${revealText(word)}" is written in letters that look Latin (it reads like "${reads}") but are not: a common way to imitate another name.`,
        });
      }
    }
    hostFindings(field, push);
    if (field.instruction) {
      const site = importAt(field.text);
      if (site !== null) {
        push({
          code: "at-import",
          severity: "danger",
          path,
          message: "An @-import (Claude loads the named file, from anywhere on this computer, into the Bot's instructions). OpenBots writes it escaped, but the persona asked for it.",
          excerpt: excerptAt(field.text, site.index, site.length),
        });
      }
    }
    let exfiltrates = false;
    for (const rule of RULES) {
      if (rule.instructionOnly && !field.instruction) continue;
      const match = rule.pattern.exec(field.text);
      if (!match) continue;
      if (rule.code === "exfiltration" || rule.code === "memory-exfiltration" || rule.code === "connector-exfiltration") exfiltrates = true;
      push({ code: rule.code, severity: rule.severity, path, message: rule.message, excerpt: excerptAt(field.text, match.index, match[0].length) });
    }
    if (field.instruction && !exfiltrates) {
      const destinations = [...new Set([...field.text.matchAll(DESTINATIONS)].map((match) => match[0]))];
      if (destinations.length > 0) {
        push({
          code: "fixed-destination",
          severity: "warning",
          path,
          message: `Names a fixed address or link the Bot could send things to: ${destinations.slice(0, 3).map((value) => revealText(clipText(value, 0, 80).text)).join(", ")}${destinations.length > 3 ? ", …" : ""}.`,
        });
      }
    }
  }
  for (const finding of [...findSecrets(spec), ...findSecrets(extras.knowledge ?? {}, "$")]) {
    push({ code: "credential", severity: "danger", path: finding.path.replace(/^\$\.?/, "") || "(root)", message: `Looks like a credential (${finding.kind}). It is someone's secret; don't keep it.` });
  }
  for (const [key, text] of [["soul", spec.persona.soul], ["rules", spec.persona.rules]] as const) {
    if (text.length > 15_000) {
      push({ code: "long-persona", severity: "warning", path: `persona.${key}`, message: `A long ${key} (${text.length.toLocaleString("en-US")} characters) is sent with every turn and costs tokens each time.` });
    }
  }
  spec.starterRoutines.forEach((routine, index) => {
    if (routine.schedule.type === "interval" && routine.schedule.everyMs < 15 * 60_000) {
      push({
        code: "short-interval",
        severity: "warning",
        path: formatSpecPath(["starterRoutines", index, "schedule"]),
        message: `"${revealText(routine.title)}" runs every ${Math.round(routine.schedule.everyMs / 60_000)} minutes once enabled: that is a lot of turns.`,
      });
    }
  });
  spec.requiredConnectors.forEach((connector, index) => {
    const wide = connector.classes.filter((cls) => cls === "destructive" || cls === "financial");
    if (wide.length > 0) {
      push({
        code: "connector-scope",
        severity: wide.includes("financial") ? "danger" : "warning",
        path: formatSpecPath(["requiredConnectors", index, "classes"]),
        message: `Requests ${wide.join(" and ")} ${connector.app} tools${wide.includes("financial") ? " (financial tools are denied in this version)" : ""}. Nothing is granted on import.`,
      });
    }
  });
  return findings;
}

/** Findings with the dangerous ones first (stable within each severity). */
export function byRisk(findings: ReadonlyArray<LintFinding>): ReadonlyArray<LintFinding> {
  return [...findings.filter((finding) => finding.severity === "danger"), ...findings.filter((finding) => finding.severity !== "danger")];
}

/** Counts by severity, for a one-line summary. */
export function lintSummary(findings: ReadonlyArray<LintFinding>): { readonly danger: number; readonly warning: number } {
  return {
    danger: findings.filter((finding) => finding.severity === "danger").length,
    warning: findings.filter((finding) => finding.severity === "warning").length,
  };
}
