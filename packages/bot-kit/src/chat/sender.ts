/**
 * Who sent a message on the owner's side of a chat, as T3 records it, and how the UI names them
 * (research 29 WP12, arena E). Provenance with a name comes only from the launcher's ledger (a peer
 * bubble); these are the rows it doesn't know: another agent's message, or the server's.
 */
import { REMOVED_TAG_TEXT, stripTagLike } from "../handoffs/envelope.ts";
import { stripBudgetLine } from "../limits/budgetLine.ts";
import { splitQuote } from "./messageActions.ts";

export type MessageSender = "agent" | "server" | null;

/** "agent" when an agent wrote it (or another thread sent it), "server" for the server's own, null for the owner. */
export function messageSender(message: { readonly createdBy?: string | null; readonly creationSource?: string | null; readonly senderThreadId?: string | null }): MessageSender {
  if (message.createdBy === "agent" || message.senderThreadId) return "agent";
  if (message.creationSource === "server") return "server";
  return null;
}

/** The line above the bubble ("Sent by another agent"), null for the owner's own. */
export const senderAttribution = (sender: MessageSender): string | null => (sender === "agent" ? "Sent by another agent" : sender === "server" ? "Sent by the server" : null);

/** The author a message's sheet and a quote of it name: never "You" for words the owner didn't write. */
export const senderAuthor = (sender: MessageSender): string => (sender === "agent" ? "Another agent" : sender === "server" ? "The server" : "You");

/**
 * Another sender's message as the owner reads, copies or quotes it: every word kept (the task
 * too), every tag-shaped sequence (`<handoff-…>`, `</task-…>`) taken out, and a line that held
 * only tags dropped. The bytes the Bot read are unchanged; this is only how they show.
 */
export function withoutEnvelopeTags(text: string): string {
  const lines: Array<string> = [];
  for (const line of text.split("\n")) {
    const stripped = stripTagLike(line);
    if (stripped.removed === 0) {
      lines.push(line);
      continue;
    }
    const words = stripped.text.split(REMOVED_TAG_TEXT).join("").trim();
    if (words !== "") lines.push(words);
  }
  return lines.join("\n").replace(/\n{3,}/gu, "\n\n").trim();
}

const filesWord = (files: number) => (files === 1 ? "a file" : `${files} files`);

/**
 * A one-line summary of another sender's message (a queue line): its first line with words,
 * after the budget line, a quote and any tag-shaped envelope text (`<handoff-…>`) are taken out,
 * so a raw envelope never shows. Only files: "Sent a file" / "Sent 2 files". Else "A message".
 */
export function foldSummary(text: string, files = 0): string {
  const body = splitQuote(stripBudgetLine(text)).text;
  for (const line of body.split("\n")) {
    const words = stripTagLike(line).text.split(REMOVED_TAG_TEXT).join(" ").replace(/\s+/gu, " ").trim();
    if (/[\p{L}\p{N}]/u.test(words)) return words;
  }
  return files > 0 ? `Sent ${filesWord(files)}` : "A message";
}

/**
 * What a folded message from another agent says after "Another agent" (arena E, T3 #23135's fold):
 * "sent a message", or "sent a file" / "sent 2 files" when it is only files. None of its words: an
 * unledgered agent message is a stranger's, read on a tap.
 */
export function agentFoldSummary(text: string, files: number): string {
  return files > 0 && foldSummary(text) === "A message" ? `sent ${filesWord(files)}` : "sent a message";
}
