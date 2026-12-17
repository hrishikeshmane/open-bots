/**
 * Draft-card presentation for outbound connector calls (research 14 §1.4): the mockup's "New
 * email · Nothing sends until you approve" card, built from the tool input. Pure.
 */
import type { ChatToolInput } from "@open-bots/t3-adapter/types";

import { classifyConnectorTool, connectorTool, type ConnectorApp, type ConnectorCatalog } from "./connectors.ts";
import { extractDestination, rawMessageHeaders, type DraftDestination } from "./destination.ts";

export interface OutboundDraft {
  readonly app: ConnectorApp;
  /** "email" when it has a subject or the app is a mail app, "message" for chat posts. */
  readonly kind: "email" | "message" | "generic";
  /**
   * Card title: "New email", "Post in #team-ops?", "Send this?". The card's chip names the app, so
   * the title and the subtitle never do (as on an approval card: its app named once). Where no chip
   * is beside it (the dock's "Also waiting"), `decisionLabel` names the app.
   */
  readonly title: string;
  readonly subtitle: string;
  /** Recipient(s) or channel, as written in the input. */
  readonly to: string | null;
  readonly subject: string | null;
  readonly body: string | null;
  /** The primary button: "Send" or "Post". */
  readonly sendLabel: string;
  /**
   * Where it goes, resolved from the input (recipients, channel, repo, guests), with no context
   * yet: `assessDestination` adds the account, the flags and the Send label.
   */
  readonly destination: DraftDestination;
}

const TO_KEYS = ["to", "recipient", "recipients", "channel", "channel_name", "channelId", "channel_id", "conversation", "email", "phone", "user", "chat_id"];
const SUBJECT_KEYS = ["subject", "title"];
const BODY_KEYS = ["body", "text", "message", "content", "markdown", "html", "description", "comment"];

function field(input: Readonly<Record<string, unknown>>, keys: ReadonlyArray<string>): string | null {
  for (const key of keys) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (Array.isArray(value)) {
      const parts = value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
      if (parts.length > 0) return parts.join(", ");
    }
  }
  return null;
}

/** "Lilet Park" from "Lilet Park <lilet.park@northwind.example>", for the card's To line. */
export function displayRecipient(to: string): string {
  return to
    .split(",")
    .map((part) => {
      const named = /^\s*"?([^"<]+?)"?\s*<[^>]+>\s*$/.exec(part);
      return (named ? named[1]! : part).trim();
    })
    .filter(Boolean)
    .join(", ");
}

/**
 * The draft for an outbound connector tool call, or null when the tool is not an outbound
 * connector tool. `input` may still be truncated (over 16 KB on the wire): then `body` is null and
 * the caller fetches the full item (`needsFullInput`).
 */
export function presentOutboundDraft(toolName: string | null | undefined, input: ChatToolInput, toolSourceKey?: string | null, known?: ConnectorCatalog | null): OutboundDraft | null {
  // The same connector rule as the approval gate (bare `<app>_` names and toolSource included).
  const tool = connectorTool(toolName, toolSourceKey, known);
  if (tool === null || classifyConnectorTool(tool) !== "outbound") return null;
  const values = input.kind === "object" ? input.value : {};
  const destination = extractDestination(tool, input);
  // Gmail's own send takes the whole message (`raw`): its headers say who and what.
  const raw = typeof values.raw === "string" ? rawMessageHeaders(values.raw) : null;
  const to = field(values, TO_KEYS) ?? raw?.to ?? (destination.recipients.filter((recipient) => recipient.field === "to").map((recipient) => recipient.address).join(", ") || null);
  const subject = field(values, SUBJECT_KEYS) ?? raw?.subject ?? null;
  const body = field(values, BODY_KEYS);
  const kind = tool.app.kind === "email" || subject !== null ? "email" : tool.app.kind === "chat" ? "message" : "generic";
  if (kind === "email") {
    return { app: tool.app, kind, title: "New email", subtitle: "Nothing sends until you approve", to, subject, body, sendLabel: "Send", destination };
  }
  if (kind === "message") {
    // Where it goes as the API will address it: the id while a name beside it is only the Bot's word.
    const channel = destination.channel;
    const where = channel?.name && !channel.nameFromBot ? `${destination.kind === "direct" ? "@" : "#"}${channel.name}` : (channel?.id ?? to ?? "a conversation");
    return {
      app: tool.app,
      kind,
      title: `Post in ${where}?`,
      subtitle: "Nothing posts until you approve",
      to,
      subject: null,
      body,
      sendLabel: "Post",
      destination,
    };
  }
  return {
    app: tool.app,
    kind,
    title: "Send this?",
    subtitle: "Nothing leaves until you approve",
    to,
    subject,
    body,
    sendLabel: "Send",
    destination,
  };
}

/** True when the input is the wire's preview and the full item must be fetched (`thread.getItem`). */
export const draftNeedsFullInput = (input: ChatToolInput): boolean => input.kind === "truncated";

/**
 * "Edit" on a draft declines it and sends your note as the next message. The note's message id
 * names the draft's request (`openbots-edit:<key>:<unique>`), and T3 keeps message ids, so every
 * device and every reload can tell an edit from a discard ("Asked for changes to the email…").
 * The key is a short hash of the request id (runtime request ids run to hundreds of characters).
 */
const EDIT_PREFIX = "openbots-edit:";

/** FNV-1a (32-bit) of a string, as 8 hex digits: a cheap identity, not a security digest. */
export function shortDigest(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** The draft's short key: FNV-1a of the request id. */
export const draftEditKey = (requestId: string): string => shortDigest(requestId);

/** The message id for an edit note on the draft whose approval is `requestId`. */
export function draftEditMessageId(requestId: string, unique: string): string {
  return `${EDIT_PREFIX}${draftEditKey(requestId)}:${unique}`;
}

/** The draft key an edit note's message id names, or null for any other message. */
export function draftEditKeyOfMessageId(messageId: string | null | undefined): string | null {
  if (!messageId || !messageId.startsWith(EDIT_PREFIX)) return null;
  const match = /^([0-9a-f]{8}):./.exec(messageId.slice(EDIT_PREFIX.length));
  return match ? match[1]! : null;
}
