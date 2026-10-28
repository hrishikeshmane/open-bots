/**
 * "Declined while you were away" (research 28 §5 item 3, after T3 Tots' `decline --redirect`): a
 * card in a run nobody can answer where it started (a routine's run, a channel chat's run) waits
 * its time (the routine wait, the channel session's idle limit), then the launcher declines it
 * (control/awayDecline.mjs, through the saved-rules answerer's session) and sends that run ONE
 * fixed note, `AWAY_REDIRECT_TEXT`, never anything that allows. The note's message id is derived
 * from the card (`awayMessageId`), so the chat itself says which cards went that way
 * (`awayDeclines`); the launcher's ledger (the rules audit) also has the ones whose note could not
 * be sent. The report lists them all (`awayDeclinedLine`): the routine's marker, the channel reply.
 * Pure (the adapter's policy linker only), so the launcher, notify and bot-web share it.
 */
import { linkApprovalTool } from "@open-bots/t3-adapter/policy";
import type { ChatItem, ThreadChatView } from "@open-bots/t3-adapter/types";

/** The one note a declined card's run gets (fixed: no card's words ever go back into the run). */
export const AWAY_REDIRECT_TEXT =
  "OpenBots declined this because you weren't there to decide. Don't run it again and don't work around the check; use a safer way or skip that step, and carry on.";

const AWAY_PREFIX = "openbots-away-";

/** FNV-1a over UTF-16 units, 32 bits, from `seed` (two seeds make the id's 64 bits). */
function fnv(text: string, seed: number): string {
  let hash = seed >>> 0;
  for (let at = 0; at < text.length; at += 1) {
    hash ^= text.charCodeAt(at);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** The note's message id for one card: the same card always gets the same id (T3 upserts a replay). */
export const awayMessageId = (requestId: string): string => `${AWAY_PREFIX}${fnv(requestId, 0x811c9dc5)}${fnv(requestId, 0x01234567)}`;

/** Whether a message is one of these notes (a run it starts is a follow-up of a declined card). */
export const isAwayMessageId = (messageId: string | null | undefined): boolean => typeof messageId === "string" && messageId.startsWith(AWAY_PREFIX);

export interface AwayDecline {
  readonly requestId: string;
  /** T3's request kind ("command", "file-change", …). */
  readonly kind: string;
  /** What it asked for: the command line, the file, the tool; null when the card names none. */
  readonly what: string | null;
  /** The note reached the run (false: the ledger says it couldn't be sent: REDIRECT_NOT_DELIVERED). */
  readonly delivered: boolean;
}

/** A card's kind in a word, for the report's "(command)". */
export function awayKindWord(kind: string): string {
  switch (kind) {
    case "command":
      return "command";
    case "file-change":
    case "file_change":
      return "file change";
    case "file-read":
      return "file read";
    case "mcp-elicitation":
      return "app";
    default:
      return "approval";
  }
}

/** What a card asks for, from its linked call (a command, the file, the tool's name), or null. */
export function awayCardWhat(chat: Pick<ThreadChatView, "items">, requestId: string, nativeId: string | null = null): string | null {
  const approvalItem = chat.items.find((item) => item.kind === "approval" && item.requestId === requestId) ?? null;
  const link = linkApprovalTool({ nativeId: nativeId ?? approvalItem?.nativeId ?? null, runId: approvalItem?.runId ?? null }, chat.items, approvalItem);
  const tool = link?.how === "native" ? link.tool : null;
  if (tool?.kind === "command") return tool.command.trim() || null;
  if (tool?.kind === "file_change") return tool.paths[0] ?? null;
  if (tool?.kind === "tool") return tool.toolName ?? tool.title ?? null;
  return null;
}

/**
 * The cards of run `runId` that were declined while nobody was there: declined, and their note is
 * in the chat (`awayMessageId`), or the launcher's ledger names them (`ledger`: its entries for
 * this run, which also carry the ones whose note was never sent). Oldest first.
 */
export function awayDeclines(
  chat: (Pick<ThreadChatView, "items"> & { readonly requests?: ThreadChatView["requests"] }) | null,
  runId: string | null,
  ledger: ReadonlyArray<AwayDecline> = [],
): ReadonlyArray<AwayDecline> {
  if (chat === null) return ledger;
  const notes = new Set(chat.items.flatMap((item) => (item.kind === "user" && isAwayMessageId(item.messageId) ? [item.messageId] : [])));
  const out: Array<AwayDecline> = [];
  const seen = new Set<string>();
  for (const item of chat.items as ReadonlyArray<ChatItem>) {
    if (item.kind !== "approval" || (runId !== null && item.runId !== runId) || seen.has(item.requestId)) continue;
    const request = (chat.requests ?? []).find((candidate) => candidate.id === item.requestId);
    if (!/^decline/i.test(String(request?.decision ?? ""))) continue;
    const recorded = ledger.find((entry) => entry.requestId === item.requestId);
    if (!notes.has(awayMessageId(item.requestId)) && recorded === undefined) continue;
    seen.add(item.requestId);
    out.push({ requestId: item.requestId, kind: item.requestKind, what: recorded?.what ?? awayCardWhat(chat, item.requestId, request?.nativeId ?? null), delivered: recorded?.delivered ?? true });
  }
  // What the ledger has that the chat's window doesn't (an older item, a card T3 already dropped).
  for (const entry of ledger) if (!seen.has(entry.requestId)) out.push(entry);
  return out;
}

/** One line of text, at most 80 characters, without backticks (it goes inside a code span). */
const codeText = (text: string): string => {
  const flat = text.replace(/\s+/gu, " ").replace(/`/gu, "'").trim();
  return flat.length > 80 ? `${flat.slice(0, 79).trimEnd()}…` : flat;
};

const verbOf = (kind: string): string => (kind === "command" ? "run" : kind === "file-change" || kind === "file_change" ? "change" : kind === "file-read" ? "read" : "use");

/**
 * The report's line: "Declined while you were away: run `rm -rf build` (command); change
 * `notes/a.md` (file change)". `detail: false` names only the kinds (a title-only surface). A card
 * whose note couldn't be sent says so. Null when there are none.
 */
export function awayDeclinedLine(declines: ReadonlyArray<AwayDecline>, options: { readonly detail?: boolean } = {}): string | null {
  if (declines.length === 0) return null;
  const parts = declines.map((decline) => {
    const word = awayKindWord(decline.kind);
    const named = options.detail !== false && decline.what !== null && codeText(decline.what) !== "";
    const notes = [...(named ? [word] : []), ...(decline.delivered ? [] : ["the note to carry on wasn't delivered"])];
    const what = named ? `${verbOf(decline.kind)} \`${codeText(decline.what!)}\`` : `${/^[aeiou]/u.test(word) ? "an" : "a"} ${word}`;
    return notes.length === 0 ? what : `${what} (${notes.join("; ")})`;
  });
  return `Declined while you were away: ${parts.join("; ")}`;
}
