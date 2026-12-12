/**
 * What the delete dialog says goes and stays (RC-09, FI-05): the conversation outside the Bot's
 * folder (the launcher's `transcripts` in the folder info: Claude's transcripts of its sessions,
 * Codex's session logs, T3's logs of its chats) and what OpenBots keeps on purpose. Pure, so the
 * sentences are tested.
 */
import type { BotTranscriptsInfo, BotTranscriptsRemoval } from "@open-bots/bot-kit/control";

/** "604 KB", "1.4 MB": decimal units, like a file manager. */
export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10} ${units[unit]}`;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * The "goes" line for the conversation outside the folder, or null when there is none to name
 * (nothing there, or the launcher couldn't say: then `deleteKeptLines` covers it).
 */
export function transcriptsLine(info: BotTranscriptsInfo | null | undefined): string | null {
  const codex = info?.codexSessions ?? 0;
  if (!info || (info.sessions === 0 && info.files === 0 && info.providerLogs === 0 && codex === 0)) return null;
  const parts = [
    info.sessions === 1 ? "Claude's transcript of its session" : info.sessions > 1 ? `Claude's transcripts of its ${plural(info.sessions, "session")}` : info.files > 0 ? "Claude's transcripts of its sessions" : null,
    codex === 1 ? "Codex's log of its session" : codex > 1 ? `Codex's logs of its ${plural(codex, "session")}` : null,
    info.providerLogs > 0 ? "the server's logs of its chat" : null,
  ].filter((part): part is string => part !== null);
  const listed = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]!;
  // A line of its own: "The server's logs…" when they start it.
  return `${listed.charAt(0).toUpperCase()}${listed.slice(1)} (${formatBytes(info.bytes)}), outside the folder`;
}

/**
 * What stays, in order: what the launcher can't or won't remove of the conversation, then what
 * OpenBots keeps by design. `managed`: the folder is the launcher's to delete (else it and what
 * Claude or Codex filed under it stay); `transcripts` undefined: a launcher that predates removing
 * them. `codex`: the Bot runs on Codex, or Codex logged sessions of it (its databases keep a copy).
 */
export function deleteKeptLines(input: { readonly managed: boolean; readonly transcripts: BotTranscriptsInfo | null | undefined; readonly codex?: boolean }): ReadonlyArray<string> {
  const codex = input.codex === true || (input.transcripts?.codexSessions ?? 0) > 0;
  const logs = codex ? "Claude's transcripts and Codex's session logs of its chats" : "Claude's transcripts of its chats";
  const lines: Array<string> = [];
  if (!input.managed) lines.push(`${logs}, filed under that folder`);
  else if (input.transcripts === undefined) lines.push(`${logs}: OpenBots on your computer is too old to remove them (update it, then delete)`);
  else if (input.transcripts === null) lines.push(`Possibly ${logs}: OpenBots couldn't list them`);
  else if (input.transcripts.kept.length > 0) lines.push(`Part of its transcripts: ${input.transcripts.kept.length === 1 ? input.transcripts.kept[0] : `${input.transcripts.kept.length} entries OpenBots won't remove (a link or a non-file on the way)`}`);
  // T3's thread delete (server 0.1.15) sets deleted_at and runs its thread-content.purge effect:
  // the chat's events, messages, runs and title go; its ids and times (the thread row, run attempts,
  // provider turns, checkpoints) stay.
  lines.push("A note in the server's database that the chat existed (its ids and times): the server erases a deleted chat's messages");
  // Codex indexes each thread (title, first message) and keeps its items in its own SQLite files
  // under the codex-bots home; it has no delete (only archive), and they are shared by every Codex Bot.
  if (codex) lines.push("Its chats' copy in Codex's own databases (chat list and history, in the codex-bots home): Codex can't erase a chat, and OpenBots doesn't edit them");
  // grants.mjs archives the connectors audit on revoke and never serves it to a new Bot on the slug.
  // "if it had apps" holds for every Bot (a Codex one may have had them before a move: review R4).
  lines.push("The record of which app tools it used (names and times, no contents), if it had apps");
  return lines;
}

/**
 * Whether the Bot has connector settings for the delete to remove: every Claude Bot, and a Codex
 * Bot that still holds grants from before a move (`withModelState` keeps them; review R4).
 */
export function hasAppSettings(input: { readonly onCodex: boolean; readonly grants: number }): boolean {
  return !input.onCodex || input.grants > 0;
}

/**
 * The "goes" line for the launcher's state of the Bot. `apps` false: a Codex Bot with no grants
 * has no connector settings to name (CP-07); one moved from Claude keeps its grants until the delete.
 */
export function localStateLine(input: { readonly apps: boolean }): string {
  return input.apps ? "Its local state: placement, tag, connector settings" : "Its local state: placement and tag";
}

/** After the delete: a sentence for what the launcher reported it couldn't remove, or null. */
export function deleteLeftoversNotice(transcripts: BotTranscriptsRemoval | null): string | null {
  if (transcripts === null || transcripts.kept.length === 0) return null;
  const first = transcripts.kept[0]!;
  return `Deleted, but ${transcripts.kept.length === 1 ? "one part of its transcripts" : `${transcripts.kept.length} parts of its transcripts`} stayed: ${first}${transcripts.kept.length > 1 ? " …" : ""}`;
}

/**
 * What the delete does to the Bot's Slack (or Telegram) link (QA design note; P3-4: the launcher
 * removes the binding and the owner's words with the Bot: words.json, the records' text and frames in
 * each surface's host file, and their journal lines, host.mjs `botDeleted`). `goes`: its channel chat
 * and the words the chat sent it, kept on this computer (what still waits for the next Bot stays until
 * Review); `kept`: the platform's own copy, and the connection, which waits for another Bot. Both null
 * when the Bot has nothing to do with that surface.
 */
export function channelDeleteLines(surface: "slack" | "telegram", input: { readonly bound: boolean; readonly hasChat: boolean }): { readonly goes: string | null; readonly kept: string | null } {
  if (!input.bound && !input.hasChat) return { goes: null, kept: null };
  const name = surface === "telegram" ? "Telegram" : "Slack";
  const place = surface === "telegram" ? "Your chat in Telegram" : "Your DM in Slack";
  return {
    goes: input.hasChat ? `Its ${name} chat, and this computer's copy of what you sent it from ${name}` : null,
    kept: input.bound ? `${place} (${name} keeps its copy) and the ${name} connection: it waits until you pick another Bot in Settings › Channels` : `${place}: ${name} keeps its copy`,
  };
}

/** Slack's (the M1 name). */
export const slackDeleteLines = (input: { readonly bound: boolean; readonly hasChat: boolean }) => channelDeleteLines("slack", input);
