/**
 * The chat feed's small rules and words, each pure and tested on its own: what a card's note and
 * refusal say, which reply a steer cut, a memory edit's line, how long a run worked, which rows fold
 * behind it. feed.ts's deriver reads them; they never read the deriver.
 */
import {
  isPlaceholderText,
} from "@open-bots/t3-adapter/policy";
import type {
  ChatItem,
  ThreadChatView,
} from "@open-bots/t3-adapter/types";

import { runStopCause, stoppedLabel } from "./stops.ts";
import { epochOf, formatClock, formatDuration } from "./format.ts";
import { ownerAttended, type RunOrigin } from "../handoffs/origin.ts";
import { ANSWERED_ELSEWHERE } from "./questions.ts";
import { dayCaption, isoAt } from "./format.ts";
import type { BotFeedRow, ChannelSurfaceName, FeedOptions } from "./feedRows.ts";

/** The line of a card the Bot's permission level answered (the launcher's `level:<level>` use). */
/** The key of `FeedOptions.modelNames`: a model is its provider instance's slug. */
export function modelNameKey(instanceId: string | null | undefined, slug: string): string {
  return `${instanceId ?? ""}\u0000${slug}`;
}

export const ALLOWED_BY_LEVEL = "Allowed by its permissions";

/** Messages more than this far apart start a new run under its own time stamp (shell design §3). */
export const TIME_GAP_MS = 60 * 60_000;

/**
 * The stamp over a run of messages (shell design §3), the day and the time always: "Today 3:38 PM",
 * "Yesterday 9:10 PM", "Monday 9:10 PM", "Oct 12 8:05 AM", "Oct 12, 2025 8:05 AM".
 */
export function timeCaption(epoch: number, options: Pick<FeedOptions, "now" | "locale" | "timeZone">): string {
  return `${dayCaption(epoch, options.now, options.locale, options.timeZone)} ${formatClock(isoAt(epoch), options.locale, options.timeZone) ?? ""}`.trim();
}

export const TERMINAL_RUN = new Set(["completed", "interrupted", "failed", "cancelled", "rolled_back"]);

/** The line of a card the launcher declined because nobody was there (bot-kit routines/away, the away decliner). */
export const AWAY_DECLINED_TEXT = "Declined while you were away";

/** The Start fresh line's words: where the new conversation begins, and the one waiting for the next message. */
export const FRESH_BOUNDARY = {
  started: "Started fresh",
  next: "Your next message starts fresh",
  note: "It doesn't see the messages above. Memory, routines and files stay.",
} as const;

/** A run that did work and completed with no reply at all (no text, card or error). */
export const NO_REPLY_TEXT = "It finished without replying";

/** A codex-bots approval the gate has not answered yet (FeedOptions.approvalGate). */
export const CODEX_GATE_CHECKING = "Checking that this runs in the Bot's sandbox…";

/** How a channel's messages are attributed in the chat ("via Slack", "via Telegram"). */
export const CHANNEL_ATTRIBUTION: Readonly<Record<ChannelSurfaceName, string>> = { slack: "via Slack", telegram: "via Telegram" };

/** A channel chat's delivered message before (or without) the owner's words from the launcher. */
export const CHANNEL_PLACEHOLDER: Readonly<Record<ChannelSurfaceName, string>> = { slack: "Message from Slack", telegram: "Message from Telegram" };

/** Text that opens like a channel frame (bot-kit channels `channelFrame`): `<channel-<nonce> …>`. */
const CHANNEL_FRAME_START = /^\s*<channel-[0-9a-f]{8}(?:\s[^<>]*)?>/u;

/**
 * Whether a message's text is shaped like a channel frame. Shape only: it decides nothing about
 * who wrote it, only that the raw tags are never shown in a channel chat (FeedOptions.channel).
 */
export function looksLikeChannelFrame(text: string): boolean {
  return CHANNEL_FRAME_START.test(text);
}

/** The second sentence of a handoff or room card's note: a phone's room card leaves it out (its two buttons say it). */
export const ONCE_ONLY_NOTE = "Allow once or Deny: nothing here is kept for later.";

/** A card note without ONCE_ONLY_NOTE ("Asked in Launch crew."): a room's card at 390, kept short. */
export const withoutOnceOnly = (note: string | null): string | null => (note === null ? null : note.replace(` ${ONCE_ONLY_NOTE}`, "") || null);

/** A channel's name in a sentence ("Asked from Slack."). */
export const CHANNEL_NAMES: Readonly<Record<ChannelSurfaceName, string>> = { slack: "Slack", telegram: "Telegram" };

/**
 * On a card asked during a handoff run: who handed it over. In a Bot's
 * channel chat (`channel`: the launcher names it among the ledger's chats, so its runs are
 * handoff-class) it says where the request came from instead.
 */
export function handoffCardNote(origin: RunOrigin, fromName: string | null, channel: ChannelSurfaceName | null = null): string | null {
  if (channel !== null && origin === "handoff") return `Asked from ${CHANNEL_NAMES[channel]}. ${ONCE_ONLY_NOTE}`;
  // A room seat's card: `fromName` is the room's name.
  if (origin === "room") return `Asked in ${fromName ?? "a group chat"}. ${ONCE_ONLY_NOTE}`;
  if (origin === "handoff") return `Asked during a handoff${fromName ? ` from ${fromName}` : ""}. ${ONCE_ONLY_NOTE}`;
  // Nobody can tell (origin "unknown"): no line; the card says enough (FLOW-WALK A9).
  return null;
}

/**
 * Why a card a Bot wrote into its reply (a routine proposal, an app request) can't be used in this
 * run, or null (security r1 MEDIUM-3: depth 1 is about what a handed-over request can set up, not
 * only about handing on). Only the owner's run or a routine's may propose; a run a handoff or an
 * answer started may not, and neither may one nobody can attribute. While the ledger can't be read
 * the run's own message decides (a delivery is always server-made, so it is never the owner's).
 */
export function cardRefusal(kind: "proposal" | "app-request", origin: RunOrigin): string | null {
  if (ownerAttended(origin)) return null;
  if (origin === "handoff") return kind === "proposal" ? "Bots can't add routines from a handoff." : "Bots can't ask for apps from a handoff.";
  if (origin === "room") return kind === "proposal" ? "Bots can't add routines from a group chat." : "Bots can't ask for apps from a group chat.";
  return kind === "proposal" ? "OpenBots couldn't tell what started this, so it can't add a routine." : "OpenBots couldn't tell what started this, so it can't ask for an app.";
}

/**
 * The note T3 leaves in a run a shutdown or a restart cut (ProviderRuntimeRecoveryService: a
 * `system_notice` with the run's `server-recovery` signal id, "Cancelled because the server shut
 * down before the provider work completed."). It survives a reload (it is in the thread's record),
 * so the cut reply's mark does too (qa-fresh Q-05).
 */
export function isServerCutNotice(item: Pick<ChatItem, "id" | "kind">): boolean {
  return item.kind === "notice" && item.id.endsWith(":signal:server-recovery");
}

/**
 * How soon after a steer a reply that was still being written must end for the steer to have cut
 * it (the fake agent: ~0.1 s). Longer, and the reply ran to its own end with the steer waiting.
 */
const STEER_CUT_MS = 2_000;

/** The chip under a reply a message sent while it was written cut short (a steer, a Deny that redirects). */
export const STEER_CUT_CHIP = "Your message redirected it";

/**
 * The replies a message sent while they were still being written cut short (qa-fresh Q-03): the
 * assistant message just before a steer in its run, written before the steer and ended within
 * `STEER_CUT_MS` after it. Assistant item id → the steer's item id.
 */
export function steerCutReplies(items: ReadonlyArray<ChatItem>): ReadonlyMap<string, string> {
  const cut = new Map<string, string>();
  for (let index = 0; index < items.length; index += 1) {
    const steer = items[index]!;
    if (steer.kind !== "user" || (steer.inputIntent !== "steer" && steer.inputIntent !== "promoted_queued_to_steer")) continue;
    const at = epochOf(steer.startedAt ?? steer.updatedAt);
    if (at === null) continue;
    for (let back = index - 1; back >= 0; back -= 1) {
      const reply = items[back]!;
      if (reply.kind === "user") break;
      if (reply.kind !== "assistant" || reply.runId !== steer.runId) continue;
      const started = epochOf(reply.startedAt);
      const ended = epochOf(reply.completedAt);
      if (reply.text.trim() !== "" && started !== null && ended !== null && started < at && ended >= at && ended - at <= STEER_CUT_MS) cut.set(reply.id, steer.id);
      break;
    }
  }
  return cut;
}

/** The default memory rule: the Bot's private memory files (bot-kit domain/files.ts names). */
export function defaultIsMemoryPath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/");
  const name = normalized.split("/").at(-1) ?? normalized;
  return name === "MEMORY.md" || name === "USER.md" || name === "SOUL.md" || name === "DREAMS.md" || /(^|\/)memory\//.test(normalized);
}

/**
 * A finished edit of the Bot's memory in plain words, or null when it touched any other file (a
 * file in its folder keeps its name: the owner can open it). USER.md is what it knows about the
 * owner; MEMORY.md and memory/ are its memory. The step list (a details view) keeps the names.
 */
export function memoryEditLine(paths: ReadonlyArray<string>): string | null {
  const kinds = new Set<"you" | "memory" | "other">();
  for (const path of paths) {
    const normalized = path.replace(/\\/g, "/");
    const name = normalized.split("/").at(-1) ?? normalized;
    kinds.add(name === "USER.md" ? "you" : name === "MEMORY.md" || /(^|\/)memory\//.test(normalized) ? "memory" : "other");
  }
  if (kinds.size === 0 || kinds.has("other")) return null;
  return kinds.size === 2 ? "Updated its memory and what it knows about you" : kinds.has("you") ? "Updated what it knows about you" : "Memory updated";
}

/** What an approval card says when the provider gave nothing concrete (never an empty card). */
export const NO_COMMAND_DETAIL = "A command. The Bot didn't share the exact line.";
export const NO_DETAIL = "The Bot didn't say what this does.";

/**
 * A card's target when the provider sent nothing concrete (T3's "Ran command" placeholder): what is
 * known instead, so the card always names something (v0.7 §0). The tool by name, else what the run
 * was working on (the message that started it, or its routine), else the plain fallback.
 */
export function unnamedTargetDetail(input: { readonly requestKind: string; readonly command: boolean; readonly toolName: string | null; readonly workingOn: string | null }): string {
  const tool = input.toolName !== null && !isPlaceholderText(input.toolName) ? input.toolName.trim() : null;
  if (!input.command && tool !== null) return `Uses ${tool}. The Bot didn't share the details.`;
  const task = input.workingOn === null ? "" : clampWords(input.workingOn, 60);
  // An envelope (a channel's frame, a handoff, the intro's marker) is not the owner's words.
  if (task === "" || /^[<[]/.test(task)) return input.command ? NO_COMMAND_DETAIL : NO_DETAIL;
  const what = input.command ? "A command" : input.requestKind === "file-change" ? "A file change" : input.requestKind === "file-read" ? "A file read" : "A step";
  return `${what} for “${task}”. The Bot didn't share the exact ${input.command ? "line" : "details"}.`;
}
/** The note on a permission form that can only be denied here. */
export const UNSAFE_FORM_NOTE = "This form would remember the permission, so it can't be allowed from here.";
/**
 * The note on a file-change card: T3 sends only the path. Claude's permission callback gets the
 * whole Write/Edit input, but T3 forwards none of it, and its wire strips a file change's diff
 * (FOUNDATION "Upstream asks"). Said on the card, so nobody thinks they saw the change (RC-10).
 */
export const FILE_CONTENT_NOTE = "The server doesn't send the file's new content with this request, so it can't be shown here.";

/** "Northwind Q4 renewal is…": a preview clamped at a word boundary. */
export function clampWords(text: string, max = 40): string {
  const line = text.trim().split(/\r?\n/, 1)[0] ?? "";
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.5 ? cut.slice(0, space) : cut).replace(/[\s,;:—-]+$/u, "")}…`;
}

/**
 * Time a run spent waiting on the user (approval, question and secret cards), overlaps merged.
 * With `until` (the run's end), a wait counts up to it: a card answered after its run had ended
 * (Stop left it open) is not the run's time ("You stopped after 35s" read "<1s"), and one never
 * answered waited until the end.
 */
export function waitingMs(runItems: ReadonlyArray<ChatItem>, until: number | null = null, { retries = false }: { readonly retries?: boolean } = {}): number {
  const spans = runItems
    .filter((item) => item.kind === "approval" || item.kind === "question" || item.kind === "secret" || (retries && item.kind === "error" && item.retry !== null && item.retry !== undefined))
    .map((item) => {
      const end = epochOf(item.completedAt);
      return [epochOf(item.startedAt), until === null ? end : Math.min(end ?? until, until)] as const;
    })
    .filter((span): span is readonly [number, number] => span[0] !== null && span[1] !== null && span[1] > span[0])
    .toSorted((a, b) => a[0] - b[0]);
  let total = 0;
  let cursor = -Infinity;
  for (const [from, to] of spans) {
    const begin = Math.max(from, cursor);
    if (to > begin) total += to - begin;
    cursor = Math.max(cursor, to);
  }
  return total;
}

/**
 * Duration and label of a settled run's fold, or null while it is active. Waiting on you does not
 * count, and neither do the provider's retries (a retry item's span: QA v0.4 bug 11, "Worked for
 * 8m" was mostly a 403's ten retries).
 */
export function deriveWorkedFor(
  run: Pick<ThreadChatView["runs"][number], "status" | "startedAt" | "completedAt" | "workStartedAt"> | undefined,
  runItems: ReadonlyArray<ChatItem>,
): { readonly label: string; readonly durationMs: number | null } | null {
  if (!run || !TERMINAL_RUN.has(run.status)) return null;
  const start = epochOf(run.workStartedAt ?? run.startedAt);
  const end = epochOf(run.completedAt);
  let durationMs = start !== null && end !== null ? Math.max(0, end - start - waitingMs(runItems, end, { retries: true })) : null;
  if (durationMs === null && runItems.length > 0) {
    // Web's fallback: first item start to the last item's end.
    const first = epochOf(runItems[0]!.startedAt ?? runItems[0]!.updatedAt);
    const last = Math.max(...runItems.map((item) => epochOf(item.completedAt ?? item.updatedAt) ?? 0));
    durationMs = first !== null && last > 0 ? Math.max(0, last - first) : null;
  }
  // Under a second reads as "<1s" (T3's "1ms" is precise but odd in a chat).
  const time = durationMs === null ? null : durationMs < 1_000 ? "<1s" : formatDuration(durationMs);
  // Who stopped it, in plain words (T3 #24299): you, OpenBots, an agent or the provider.
  if (run.status === "interrupted") return { label: stoppedLabel(runStopCause(runItems), time), durationMs };
  return { label: time ? `Worked for ${time}` : "Worked", durationMs };
}

/**
 * A finished turn's rows that fold behind its "Worked for" line with the tool steps (simplify-v04
 * change 6, Fable decision 3): your own one-time allow, your answer, a memory update and the
 * server's restart note, and what the Bot's permission level let run (the level you chose: Grok's
 * seamless default, the work log keeps it). Never a deny, a failure, anything a rule or a session
 * grant allowed ("Allowed by rule", "Allowed (this session)", "Always allowed"), a level that beat
 * your Deny, "Created routine", an injection warning or provenance: those happened without you or
 * against you, so they stay in the chat.
 */
export function foldsWithTurn(row: Pick<BotFeedRow, "kind"> & { readonly icon?: unknown; readonly text?: unknown; readonly tag?: unknown }): boolean {
  if (row.kind === "outcome") return (row.icon === "allowed" && (row.text === "Allowed once" || row.text === ALLOWED_BY_LEVEL)) || (row.icon === "answered" && row.text !== ANSWERED_ELSEWHERE);
  if (row.kind === "chip") return row.icon === "memory" || row.tag === "server-note";
  return false;
}

/** The computer's confirm card (docs/hld/computer-use.md `preview_confirm`): the same words on Claude and Codex. */
export const COMPUTER_CONFIRM_TITLE = "Allow this in the browser?";
/** When neither the call nor the host says what it would do (never the provider's prompt). */
export const COMPUTER_CONFIRM_NO_SUMMARY = "Your Bot wants to go ahead in its browser.";

/** Approved drafts' calls by request id, from the feed's outcome rows (see `delivery`). */
export function draftDeliveries(rows: ReadonlyArray<BotFeedRow>): ReadonlyMap<string, boolean | null> {
  const out = new Map<string, boolean | null>();
  for (const row of rows) if (row.kind === "outcome" && row.delivery) out.set(row.delivery.requestId, row.delivery.succeeded);
  return out;
}
