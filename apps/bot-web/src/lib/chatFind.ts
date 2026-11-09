/**
 * `~/lib/chatFind`: find in one chat and its export, both from the server (the adapter's
 * `t3.search.findAtom` and `t3.search.transcript`, T3's `searchThread` and transcript endpoint), so
 * a long chat is searched and exported whole, not just the part on screen.
 *
 *   useChatFind(threadId, query, index)   ChatFindState, the query debounced; `index` moves the
 *                                         active match (Next / Previous wrap with `nextFindIndex`)
 *   chatMarkdown(transcript, names)       the export's text: a title, then each message in order
 *   exportChat(environmentId, threadId, names)   the transcript read now, as that text (or why not)
 *   chatFileName(title)                  `<title>.md`, safe on every file system
 *   saveChatExport(environmentId, threadId, names)   downloads the export; null when saved, else why not
 *
 * Wiring (the chat's own files): the find bar (features/chat/find) scrolls to `match.entryId` (the
 * message id) and marks its `occurrence`th match; the chat menu's Export chat is `saveChatExport`.
 */
import { useAtomValue } from "@effect/atom-react";
import { stripBudgetLine } from "@open-bots/bot-kit/limits";
import type { ChatFindState, ChatTranscript, EnvironmentId } from "@open-bots/t3-adapter";
import { useEffect, useState } from "react";

import { t3 } from "../connection/client";
import { useActiveEnvironment } from "../connection/hooks";
import { runCommand } from "./commands";
import { saveBytes } from "./files";

export const CHAT_FIND_DEBOUNCE_MS = 200;

export function useChatFind(threadId: string | null, query: string, index = 0): ChatFindState {
  const environmentId = useActiveEnvironment()?.environmentId ?? null;
  const trimmed = query.trim();
  const [settled, setSettled] = useState(trimmed);
  useEffect(() => {
    if (settled === trimmed) return;
    const timer = window.setTimeout(() => setSettled(trimmed), CHAT_FIND_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [trimmed, settled]);
  return useAtomValue(t3.search.findAtom(environmentId, threadId, settled, index));
}

/** The match after (`step` 1) or before (-1) `current`, wrapping round; 0 when there are none. */
export function nextFindIndex(current: number, total: number, step: 1 | -1): number {
  return total <= 0 ? 0 : (((current + step) % total) + total) % total;
}

/** A transcript as Markdown: the chat's title, then each message under who said it (as the chat shows it: no budget line). */
export function chatMarkdown(transcript: ChatTranscript, names: { readonly you: string; readonly bot: string }): string {
  const blocks = transcript.messages.map((message) => `**${message.role === "user" ? names.you : names.bot}**${message.at ? ` · ${message.at.slice(0, 16).replace("T", " ")}` : ""}\n\n${stripBudgetLine(message.text).trim()}`);
  return `# ${transcript.title || names.bot}\n\n${blocks.join("\n\n---\n\n")}\n`;
}

export async function exportChat(environmentId: EnvironmentId, threadId: string, names: { readonly you: string; readonly bot: string }): Promise<{ readonly ok: true; readonly text: string; readonly title: string } | { readonly ok: false; readonly error: string }> {
  const read = await runCommand(t3.search.transcript, { environmentId, threadId });
  return read.ok ? { ok: true, text: chatMarkdown(read.value, names), title: read.value.title || names.bot } : { ok: false, error: read.error };
}

/** The export's file name: the title without characters a file system refuses, at most 80 of them. */
export function chatFileName(title: string): string {
  const base = title.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+|[.\s]+$/g, "").slice(0, 80).trim();
  return `${base || "Chat"}.md`;
}

export async function saveChatExport(environmentId: EnvironmentId, threadId: string, names: { readonly you: string; readonly bot: string }): Promise<string | null> {
  const read = await exportChat(environmentId, threadId, names);
  if (!read.ok) return read.error;
  saveBytes(new TextEncoder().encode(read.text), chatFileName(read.title));
  return null;
}
