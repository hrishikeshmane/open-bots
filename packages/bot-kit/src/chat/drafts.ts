/**
 * Draft-card presentation for outbound connector calls (research 14 §1.4): the mockup's "New
 * email · Nothing sends until you approve" card, built from the tool input. Pure.
 */
import type { ChatToolInput } from "@open-bots/t3-adapter/types";

import { classifyConnectorTool, connectorTool, type ConnectorApp, type ConnectorCatalog } from "./connectors.ts";
import { visibleText } from "../bots/hidden.ts";
import { assessDestination, extractDestination, parseRawMessage, rawMessageHeaders, type DestinationContext, type DestinationView, type DraftDestination } from "./destination.ts";
import { namedAddress } from "./destinationInput.ts";

export interface OutboundDraft {
  readonly app: ConnectorApp;
  /** "email" in a mail app, or in an unknown app for a subject sent to an address; "message" for chat posts. */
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
  /**
   * What the call also carries that none of the above shows: a second text (`html` beside `body`,
   * Slack `blocks`), files, an encoded message. Named as the call names it; empty when the card shows it all.
   */
  readonly unshown: ReadonlyArray<string>;
}

const TO_KEYS = ["to", "recipient", "recipients", "channel", "channel_name", "channelId", "channel_id", "conversation", "email", "phone", "user", "chat_id"];
const SUBJECT_KEYS = ["subject", "title"];
const BODY_KEYS = ["body", "text", "message", "content", "markdown", "html", "description", "comment"];

function found(input: Readonly<Record<string, unknown>>, keys: ReadonlyArray<string>): { readonly key: string; readonly text: string } | null {
  for (const key of keys) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) return { key, text: value.trim() };
    if (Array.isArray(value)) {
      const parts = value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
      if (parts.length > 0) return { key, text: parts.join(", ") };
    }
  }
  return null;
}
const field = (input: Readonly<Record<string, unknown>>, keys: ReadonlyArray<string>) => found(input, keys)?.text ?? null;

/** Arguments that carry something people will see or get: any spelling of a text, a file, a layout. */
const CARRIES = /html|body|text|message|content|markdown|mrkdwn|block|attach|file|embed|media|image|photo|video|audio|document|subject|title|headline|summary|description|comment|caption|note|payload|template|raw|snippet|poll|location|metadata/;
/** Last word of an argument that only says how or which. */
const SAYS_HOW = /^(?:(?:content|mime|file|media|image|text|body|parse|message)?(?:types?|formats?|mode|encoding|count|size|version)|ts|language|locale)$/;
/** Last word of an argument that points at something kept elsewhere. */
const POINTS_AT = /^(?:ids?|keys?|refs?|uuids?|guids?)$/;
/** Things that go out when only their id is given: sending the id sends them. */
const SENT_BY_ID = /^(?:attach|attachments?|files?|media|images?|photos?|pictures?|videos?|audios?|voices?|documents?|docs?|templates?|snippets?|assets?|uploads?|blobs?|drafts?|polls?|embeds?|blocks?|contents?|notes?|pages?|sheets?|slides?|stickers?|animations?|contacts?|payloads?|html|body|text)$/;
/** The same with the id written on (`fileids`): no word of its own to read. */
const SENT_BY_ID_JOINED = /^(?:attachment|file|media|image|photo|video|audio|document|template|snippet|asset|upload|draft|content)s?ids?$/;
/** Where and who, not what: an id of the conversation itself. */
const CONVERSATION = /^(?:threads?|calendars?|users?|channels?|chats?|conversations?|teams?|workspaces?|guilds?|accounts?|rooms?|spaces?|repos?|repository|owner|orgs?|organizations?|projects?|tenants?|senders?|recipients?|clients?|requests?|idempotency|parents?|reply)$/;
/** An unknown argument with this much text is something the card must not leave out. */
const LONG_TEXT = 80;

/** One plain word, as an id, a type or a switch is written. */
const isOneWord = (text: string) => text.length <= LONG_TEXT && /^[\x21-\x7e]*$/.test(text);
/** Words, or a layout written as text: something to read rather than a setting. */
const saysSomething = (text: string) => text.length > LONG_TEXT || /[\n\r]/.test(text) || (/[A-Za-z]/.test(text) && /[\s{}"<>]/.test(text)) || /[^\x00-\x7f]/.test(text);
/** An argument's name as its words: `fileIds`, `file_ids` and `FILE-IDS` are "file", "ids". */
const wordsOf = (key: string) =>
  key
    .slice(0, 200)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
/** A written address, name or place as its parts, for comparing with the rows. */
const placeParts = (text: string) =>
  text
    .toLowerCase()
    .split(/[,;<>"|]/)
    .map((part) => part.trim().replace(/^(?:[#@]|mailto:)/, ""))
    .filter(Boolean);

/** Everything the card's rows say about where it goes. */
function shownPlaces(destination: DraftDestination): ReadonlySet<string> {
  const { recipients, channel, repo, target, extras } = destination;
  return new Set([...recipients.flatMap((one) => [one.address, one.name]), channel?.name, channel?.id, channel?.workspace, repo?.full, ...(repo?.full.split("/") ?? []), target, ...extras.map((extra) => extra.slice(extra.indexOf(": ") + 2))].flatMap((text) => (text ? placeParts(text) : [])));
}

/**
 * The arguments the card doesn't show (`unshown`): `shown` are the ones it does, `texts` what it
 * says, `places` where it says the call goes.
 */
function unshownArguments(values: Readonly<Record<string, unknown>>, shown: ReadonlySet<string>, texts: ReadonlyArray<string | null>, places: ReadonlySet<string>): ReadonlyArray<string> {
  // With no text on the card, an id is what says what goes: a kept draft, a message sent on.
  const noText = texts.every((text) => text === null);
  const carries = (key: string, value: unknown, depth: number): boolean => {
    if (depth > 12) return true;
    if (Array.isArray(value)) return value.some((entry) => carries(key, entry, depth + 1));
    if (typeof value === "object" && value !== null) return Object.entries(value).some(([name, entry]) => carries(POINTS_AT.test(name.toLowerCase()) ? `${key}_${name}` : name, entry, depth + 1) || (CARRIES.test(key.toLowerCase()) && hasText(entry, depth + 1)));
    const words = wordsOf(key);
    const last = words.at(-1) ?? "";
    const joined = SENT_BY_ID_JOINED.test(last);
    const pointsAt = joined || POINTS_AT.test(last);
    if (typeof value === "number") value = pointsAt || SENT_BY_ID.test(last) ? String(value) : "";
    if (typeof value !== "string") return false;
    const text = value.trim();
    if (text === "" || texts.includes(text)) return false;
    if (isOneWord(text)) {
      const of = words.slice(0, -1);
      if (pointsAt) return joined || of.some((word) => SENT_BY_ID.test(word)) || (noText && !of.some((word) => CONVERSATION.test(word)));
      if (SAYS_HOW.test(last)) return false;
    }
    if (CARRIES.test(words.join(""))) return true;
    return saysSomething(text) && !placeParts(text).every((part) => places.has(part));
  };
  return Object.entries(values)
    .filter(([key, value]) => !shown.has(key) && carries(key, value, 0))
    .map(([key]) => visibleText(key));
}

const hasText = (value: unknown, depth: number): boolean =>
  typeof value === "string" ? value.trim() !== "" : typeof value !== "object" || value === null || depth > 12 ? depth > 12 : Object.values(value).some((entry) => hasText(entry, depth + 1));

/** "Lilet Park" from "Lilet Park <lilet.park@northwind.example>", for the card's To line. */
export function displayRecipient(to: string): string {
  return to
    .split(",")
    .map((part) => {
      const name = namedAddress(part)?.name.replace(/^"|"$/g, "").trim();
      return name && !name.includes('"') ? name : part.trim();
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
  const rawText = typeof values.raw === "string" ? (parseRawMessage(values.raw)?.text ?? null) : null;
  const to = field(values, TO_KEYS) ?? raw?.to ?? (destination.recipients.filter((recipient) => recipient.field === "to").map((recipient) => recipient.address).join(", ") || null);
  // A calendar event is named by its `summary`.
  const subjectField = found(values, tool.app.kind === "calendar" ? ["summary", ...SUBJECT_KEYS] : SUBJECT_KEYS);
  const bodyField = found(values, BODY_KEYS);
  const written = { subject: subjectField?.text ?? raw?.subject ?? null, body: bodyField?.text ?? (rawText?.trim() || null) };
  // Shown with what doesn't show spelled out: the card must never read as another message.
  const subject = written.subject === null ? null : visibleText(written.subject, { prose: true });
  const body = written.body === null ? null : visibleText(written.body, { prose: true });
  // A title alone is no email: an issue and an event have one too.
  const kind = tool.app.kind === "email" ? "email" : tool.app.kind === "chat" ? "message" : tool.app.kind === "other" && subject !== null && destination.kind === "email" ? "email" : "generic";
  const shownKeys = new Set([subjectField?.key, bodyField?.key, ...(bodyField === null && rawText !== null && (subjectField === null || raw?.subject === subjectField.text) ? ["raw"] : [])].filter((key) => key !== undefined));
  // A post's card has no subject line.
  if (kind === "message" && subjectField !== null) shownKeys.delete(subjectField.key);
  const unshown = unshownArguments(values, shownKeys, [kind === "message" ? null : written.subject, written.body], shownPlaces(destination));
  if (kind === "email") {
    return { app: tool.app, kind, title: "New email", subtitle: "Nothing sends until you approve", to, subject, body, sendLabel: "Send", destination, unshown };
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
      unshown,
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
    unshown,
  };
}

/**
 * A draft assessed for its card: where it goes (`assessDestination`), and the full request to read
 * first when the call carries more than the card shows.
 */
export function assessDraftCard(draft: Pick<OutboundDraft, "destination" | "app" | "unshown">, context: DestinationContext = {}): DestinationView {
  const view = assessDestination(draft.destination, draft.app, context);
  if (draft.unshown.length === 0 || view.status === "truncated") return view;
  return { ...view, needsReview: true, review: [`It also carries what this card doesn't show: ${draft.unshown.join(", ")}`, ...view.review] };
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
