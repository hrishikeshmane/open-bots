/**
 * What an approval card is about, for the terminal (`openbots status --bots`, `openbots answer`):
 * the command, the file paths or the app action, read the way the app's card reads it (the
 * adapter's policy: `linkApprovalTool`, then `approvalDetail`, never T3's placeholders). Allow from
 * the terminal is the owner's yes to THIS target, so the target is shown first (QA design note:
 * "Wants to run a command" alone can't be said yes to).
 *
 * Made safe to PRINT in a terminal: hidden characters and control codes (an escape sequence can
 * redraw the screen) are dropped, credentials masked (bot-kit `secrets`; the app's card masks
 * nothing), and the text capped. What is printed can then differ from what would run, so `exact`
 * says whether it is the raw text itself (outer whitespace trimmed only: nothing stripped, masked
 * or cut). Only an exact target can be allowed from the terminal (review of fix/tots-qa, required 1).
 * It stays on this computer: pings, pushes and channels never carry it (card words never leave the app).
 */
import type { ThreadChatView } from "@open-bots/t3-adapter/types";
import { approvalDetail, linkApprovalTool } from "@open-bots/t3-adapter/policy";

import { stripHiddenChars } from "../bots/hidden.ts";
import { maskSecrets } from "../secrets/index.ts";

/** `command` a shell command line, `files` the paths a change edits, `action` an app's or tool's call, `request` the provider's own words. */
export type CardTargetKind = "command" | "files" | "action" | "request";

export interface CardTarget {
  readonly kind: CardTargetKind;
  /** What it is about, terminal-safe, masked and capped (lines kept). */
  readonly text: string;
  /** True when the text was cut at the cap: the rest is in the app. */
  readonly cut: boolean;
  /** The shown text IS the raw text (trimmed only): nothing stripped, masked or cut. Only then can the terminal allow it. */
  readonly exact: boolean;
}

export const TARGET_MAX_CHARS = 600;
export const TARGET_MAX_LINES = 8;

/** Terminal escape sequences (CSI `ESC [ … m`, OSC `ESC ] … BEL`, two-byte `ESC x`), then any control code but tab and newline. */
// eslint-disable-next-line no-control-regex
const ESCAPES = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-_]|\u009b[0-?]*[ -/]*[@-~]/gu;
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/gu;

/** `text` safe for a terminal line: no hidden or control characters, credentials masked, capped. */
export function terminalSafe(text: string, { maxChars = TARGET_MAX_CHARS, maxLines = TARGET_MAX_LINES } = {}): { readonly text: string; readonly cut: boolean } {
  const plain = maskSecrets(stripHiddenChars(text.replace(/\r\n?/gu, "\n").replace(ESCAPES, "")).replace(CONTROLS, "")).text.trim();
  const lines = plain.split("\n");
  let out = lines.slice(0, maxLines).join("\n");
  let cut = lines.length > maxLines;
  const chars = Array.from(out);
  if (chars.length > maxChars) {
    out = chars.slice(0, maxChars).join("").trimEnd();
    cut = true;
  }
  return { text: out, cut };
}

/** The card's target from its chat (the read model the app renders), or null when it says nothing concrete. */
export function cardTarget(chat: Pick<ThreadChatView, "pending" | "items"> | null, requestId: string): CardTarget | null {
  const approval = chat?.pending?.approvals?.find((candidate) => candidate.requestId === requestId) ?? null;
  if (chat === null || approval === null) return null;
  const item = chat.items.find((candidate) => candidate.kind === "approval" && candidate.requestId === requestId) ?? null;
  const link = linkApprovalTool(approval, chat.items, item);
  const shown = approvalDetail(approval, link);
  const tool = link?.tool ?? null;
  let kind: CardTargetKind = "request";
  let text = shown?.text ?? null;
  if (shown?.isCommand) kind = "command";
  else if (tool?.kind === "file_change" && shown !== null) kind = "files";
  else if (tool?.kind === "tool" && typeof tool.toolName === "string" && tool.toolName.trim() !== "") {
    // An app's or tool's call: its name as T3 gives it, then what it says it does.
    kind = "action";
    text = text === null ? tool.toolName : `${tool.toolName}: ${text}`;
  }
  if (text === null) return null;
  const safe = terminalSafe(text);
  return safe.text === "" ? null : { kind, text: safe.text, cut: safe.cut, exact: !safe.cut && safe.text === text.trim() };
}

const TARGET_WORDS: Readonly<Record<CardTargetKind, string>> = { command: "run", files: "edit", action: "use", request: "asks" };

/** The target as terminal lines: "run: git push origin main", continuation lines indented. */
export function targetLines(target: CardTarget, indent = "  "): ReadonlyArray<string> {
  const [first = "", ...rest] = target.text.split("\n");
  return [`${indent}${TARGET_WORDS[target.kind]}: ${first}`, ...rest.map((line) => `${indent}  ${line}`), ...(target.cut ? [`${indent}  … (cut: the rest is in the app)`] : [])];
}
