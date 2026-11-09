/**
 * Where an outbound draft goes, resolved from the tool input (research 16 §6 #4, the Grok "CFO"
 * fix: a Bot posted bank balances to a channel that shared a name with a private group). Pure.
 *
 *   const where = extractDestination(tool, input);        // what the input names, no context
 *   const view = assessDestination(where, tool.app, {     // plus who you are and where it went before
 *     account: "pat@example.com",
 *     known: knownDestinationCheck(state.knownDestinations, installSalt),
 *   });
 *   view.rows        From / To / Cc / Bcc / Channel / Repo / Guests, for the card's header
 *   view.flags       external, many, public, private-name, new, unnamed, unknown, loading
 *   view.sendLabel   "Post to #team-ops" (the app's own verb; sendTitle and sending match)
 *   view.needsConfirm  a risky case: one tap on the destination before Send works
 *   view.needsReview   the app doesn't say where: open "View full request" first
 *   view.keys        what this send adds to the Bot's known destinations once it is sent
 *
 * Inputs follow the shapes the apps' own APIs use (Gmail's `raw` MIME, Outlook's
 * `toRecipients`, SendGrid's `personalizations`, Slack's `channel`, GitHub's `owner`/`repo`,
 * Google Calendar's `attendees`), matched case- and separator-insensitively. Nothing here
 * decides whether a call asks: that is the launcher's rules; this only shows where it goes.
 */
import type { ChatToolInput } from "@open-bots/t3-adapter/types";

import { asciiLookalike, asciiSkeleton, findHiddenChars, mixedScriptWords, revealText } from "../bots/hidden.ts";
import { sha256, utf8 } from "../domain/digest.ts";
import { classVerb, type ConnectorApp } from "./connectors.ts";
import { domainToAscii, idnBeside } from "./punycode.ts";

export type DestinationKind = "email" | "channel" | "direct" | "repo" | "invite" | "other";

export interface DestinationRecipient {
  readonly field: "to" | "cc" | "bcc" | "guest" | "forward" | "share";
  /** The address as written; email addresses lowercased. */
  readonly address: string;
  /** The display name the input gave ("Lilet Park"), never trusted over the address. */
  readonly name: string | null;
  /** An email address's domain (lowercased); null for handles and numbers. */
  readonly domain: string | null;
}

export interface DestinationChannel {
  /** Without the leading `#`. */
  readonly name: string | null;
  readonly id: string | null;
  /**
   * The name is only the Bot's word for the id (`channel_name` beside `channel: C…`, or a
   * channel object's `name`), not what the API addresses: the id is what's shown and checked.
   * False when the name IS the destination (`channel: "#team-ops"`).
   */
  readonly nameFromBot: boolean;
  readonly visibility: "public" | "private" | null;
  readonly members: number | null;
  readonly workspace: string | null;
  /** A reply in a thread of the channel. */
  readonly thread: boolean;
}

export interface DestinationRepo {
  /** "acme/web". */
  readonly full: string;
  /** The service's id for it (`repository_id`), when the input has one: what "sent before" checks. */
  readonly id: string | null;
  readonly visibility: "public" | "private" | "internal" | null;
  /** "issue #12", "pull request #3". */
  readonly target: string | null;
}

export interface DraftDestination {
  readonly kind: DestinationKind;
  /** `truncated`: the input is still a preview (over 16 KB); `unknown`: the input names nowhere. */
  readonly status: "resolved" | "truncated" | "unknown";
  readonly recipients: ReadonlyArray<DestinationRecipient>;
  readonly channel: DestinationChannel | null;
  readonly repo: DestinationRepo | null;
  /** A calendar that isn't the primary one, a shared domain, a webhook, or what an unknown app named. */
  readonly target: string | null;
  /** Anyone with the link (a public share, a public gist, a public calendar). */
  readonly publicLink: boolean;
  /**
   * Fail closed (PLAN "destination cards fail closed"): every reason the card can't vouch for
   * where this goes, e.g. a raw message that disagrees with the structured fields. Any reason
   * makes "View full request" required before Send.
   */
  readonly review: ReadonlyArray<string>;
  /** Destination-looking values elsewhere in the input that the rows don't show ("Also in the request"). */
  readonly extras: ReadonlyArray<string>;
  /** The sender a raw message names for itself (its From header), checked against the account. */
  readonly claimedFrom: string | null;
}

/** What extraction couldn't account for, gathered as it reads (see DraftDestination.review/extras). */
interface Notes {
  readonly review: Array<string>;
  readonly extras: Array<string>;
  claimedFrom: string | null;
}

// ---------------------------------------------------------------- reading the input

type Fields = Readonly<Record<string, unknown>>;

const norm = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, "");

const isRecord = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);

/** The first present value under any of `keys` (case- and `_`/`-`-insensitive). */
function pick(fields: Fields, ...keys: ReadonlyArray<string>): unknown {
  const wanted = keys.map(norm);
  for (const want of wanted) {
    for (const [key, value] of Object.entries(fields)) {
      if (norm(key) === want && value !== undefined && value !== null && value !== "") return value;
    }
  }
  return undefined;
}

/**
 * Every value of one role, under any of its spellings (`TO` and `to`, `t_o`, `to` and
 * `recipients`, `channel` and `channel_id`). An API may read any of them, so all are used, and
 * more than one present means the full request must be read.
 */
function pickRole(fields: Fields, notes: Notes, label: string, ...keys: ReadonlyArray<string>): ReadonlyArray<{ readonly key: string; readonly value: unknown }> {
  const wanted = new Set(keys.map(norm));
  const found = Object.entries(fields)
    .filter(([key, value]) => wanted.has(norm(key)) && value !== undefined && value !== null && value !== "")
    .map(([key, value]) => ({ key, value }));
  if (found.length > 1) notes.review.push(`Several fields name ${label}: ${found.map((entry) => entry.key).join(", ")}`);
  return found;
}
const valuesOf = (entries: ReadonlyArray<{ readonly value: unknown }>) => entries.map((entry) => entry.value);

const text = (value: unknown): string | null => {
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
};

const count = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) return value;
  if (typeof value === "string" && /^\d{1,9}$/.test(value.trim())) return Number(value.trim());
  if (Array.isArray(value)) return value.length;
  return null;
};

const flag = (value: unknown): boolean | null => (typeof value === "boolean" ? value : value === "true" ? true : value === "false" ? false : null);

const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

/** Splits "A <a@x>, \"B, C\" <b@y>" on the commas between addresses, not inside quotes or <>. */
function splitAddresses(list: string): ReadonlyArray<string> {
  const parts: Array<string> = [];
  let current = "";
  let quoted = false;
  let angle = 0;
  for (const char of list) {
    if (char === '"') quoted = !quoted;
    else if (char === "<" && !quoted) angle += 1;
    else if (char === ">" && !quoted) angle = Math.max(0, angle - 1);
    if ((char === "," || char === ";") && !quoted && angle === 0) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

function addressOf(entry: string): { readonly address: string; readonly name: string | null } | null {
  const named = /^\s*(?:"([^"]*)"|([^<]*?))\s*<([^>]+)>\s*$/.exec(entry);
  const raw = (named ? named[3]! : entry).trim().replace(/^mailto:/i, "");
  if (!raw) return null;
  const name = named ? (named[1] ?? named[2] ?? "").trim() || null : null;
  return { address: EMAIL.test(raw) ? raw.toLowerCase() : raw, name: name === raw ? null : name };
}

/** Recipients in any of the shapes mail APIs take: a header string, strings, `{email,name}`, Graph's `{emailAddress:{address,name}}`. */
function recipientsOf(value: unknown, field: DestinationRecipient["field"]): Array<DestinationRecipient> {
  const out: Array<DestinationRecipient> = [];
  const push = (address: string, name: string | null) => {
    const at = EMAIL.test(address) ? address.split("@")[1]!.toLowerCase() : null;
    out.push({ field, address, name, domain: at });
  };
  const visit = (entry: unknown) => {
    if (typeof entry === "string") {
      for (const part of splitAddresses(entry)) {
        const parsed = addressOf(part);
        if (parsed) push(parsed.address, parsed.name);
      }
    } else if (Array.isArray(entry)) entry.forEach(visit);
    else if (isRecord(entry)) {
      const inner = pick(entry, "emailAddress");
      if (isRecord(inner)) return visit({ ...inner, name: pick(inner, "name") ?? pick(entry, "name", "displayName") });
      const address = text(pick(entry, "email", "address", "emailAddress", "mail", "value", "id"));
      if (address === null) return;
      const parsed = addressOf(address);
      if (parsed) push(parsed.address, text(pick(entry, "name", "displayName", "display_name")) ?? parsed.name);
    }
  };
  visit(value);
  return out;
}

// ---- Gmail's `raw`: a base64url RFC 5322 message; only its headers are read.

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64Bytes(input: string): Uint8Array | null {
  const clean = input.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (!/^[A-Za-z0-9+/]*$/.test(clean) || clean.length % 4 === 1) return null;
  const out: Array<number> = [];
  let buffer = 0;
  let bits = 0;
  for (const char of clean) {
    buffer = (buffer << 6) | B64.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

/** UTF-8 bytes as text (invalid or cut sequences become U+FFFD). */
function utf8Text(bytes: Uint8Array): string {
  let out = "";
  let index = 0;
  while (index < bytes.length) {
    const byte = bytes[index]!;
    const need = byte < 0x80 ? 0 : byte >= 0xc0 && byte < 0xe0 ? 1 : byte >= 0xe0 && byte < 0xf0 ? 2 : byte >= 0xf0 && byte < 0xf8 ? 3 : -1;
    if (need === 0) {
      out += String.fromCharCode(byte);
      index += 1;
      continue;
    }
    let code = need < 0 || index + need >= bytes.length ? -1 : byte & (0x3f >> need);
    for (let k = 1; code >= 0 && k <= need; k += 1) {
      const next = bytes[index + k]!;
      code = (next & 0xc0) === 0x80 ? (code << 6) | (next & 0x3f) : -1;
    }
    if (code < 0 || code > 0x10ffff) {
      out += "\uFFFD";
      index += 1;
    } else {
      out += String.fromCodePoint(code);
      index += need + 1;
    }
  }
  return out;
}

/** RFC 2047 encoded words (`=?UTF-8?B?…?=`, `=?UTF-8?Q?…?=`) in a header, UTF-8 only. */
function decodeWords(value: string): string {
  return value.replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (whole, mode: string, data: string) => {
    if (mode.toLowerCase() === "b") {
      const bytes = base64Bytes(data);
      return bytes ? utf8Text(bytes) : whole;
    }
    const bytes: Array<number> = [];
    for (let index = 0; index < data.length; index += 1) {
      const char = data[index]!;
      if (char === "_") bytes.push(0x20);
      else if (char === "=" && /^[0-9a-f]{2}$/i.test(data.slice(index + 1, index + 3))) {
        bytes.push(parseInt(data.slice(index + 1, index + 3), 16));
        index += 2;
      } else bytes.push(char.charCodeAt(0) & 0xff);
    }
    return utf8Text(Uint8Array.from(bytes));
  });
}

/** A raw message larger than this (base64 characters) isn't read here: the full request must be. */
export const MAX_RAW_MESSAGE = 4 * 1024 * 1024;

export interface RawMessage {
  /** Every header in order, repeats kept, unfolded, names lowercased, values decoded. */
  readonly headers: ReadonlyArray<readonly [name: string, value: string]>;
  /** Lines in the header block that aren't headers (so something there wasn't read). */
  readonly unreadLines: number;
}

/**
 * The header block of a base64url message (Gmail's `raw`), or null when it isn't one or is too
 * large to read here. Repeated headers are all kept (two `To:` lines both send), and whitespace
 * before the colon is accepted (RFC 5322 obsolete syntax: mail servers still take `Bcc :`).
 */
export function parseRawMessage(raw: string): RawMessage | null {
  if (raw.length > MAX_RAW_MESSAGE) return null;
  const bytes = base64Bytes(raw);
  if (bytes === null) return null;
  const message = utf8Text(bytes);
  const end = message.search(/\r?\n\r?\n/);
  const head = (end === -1 ? message : message.slice(0, end)).replace(/\r?\n[ \t]+/g, " ");
  const headers: Array<readonly [string, string]> = [];
  let unreadLines = 0;
  for (const line of head.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    const match = /^([\x21-\x39\x3b-\x7e]+)[ \t]*:[ \t]*(.*)$/.exec(line);
    if (match) headers.push([match[1]!.toLowerCase(), decodeWords(match[2]!.trim())]);
    else unreadLines += 1;
  }
  return headers.length > 0 ? { headers, unreadLines } : null;
}

/** The first value of each header of a raw message (for its Subject), or null. */
export function rawMessageHeaders(raw: string): Readonly<Record<string, string>> | null {
  const parsed = parseRawMessage(raw);
  if (parsed === null) return null;
  const first: Record<string, string> = {};
  for (const [name, value] of parsed.headers) if (!(name in first)) first[name] = value;
  return first;
}

// ---- per kind

const SLACK_CHANNEL_ID = /^[CG][A-Z0-9]{6,}$/;
const SLACK_DIRECT_ID = /^[DUW][A-Z0-9]{6,}$/;
const NUMERIC_ID = /^\d{6,}$/;

/** Raw-message headers that address the mail: every occurrence sends. */
const RAW_RECIPIENT_HEADERS: Readonly<Record<string, DestinationRecipient["field"]>> = {
  to: "to",
  cc: "cc",
  bcc: "bcc",
  "resent-to": "to",
  "resent-cc": "cc",
  "resent-bcc": "bcc",
};
/** Raw-message headers that name other people (replies, receipts, forwards): shown, and reviewed. */
const RAW_ADDRESS_HEADERS = new Set(["reply-to", "sender", "resent-from", "resent-sender", "delivered-to", "disposition-notification-to", "return-receipt-to", "x-forwarded-to", "x-original-to", "errors-to"]);
const headerLabel = (name: string) => name.replace(/(^|-)([a-z])/g, (_, dash: string, letter: string) => `${dash}${letter.toUpperCase()}`);

const EMAILS_IN = /[^\s@<>"',;:()[\]]+@[^\s@<>"',;:()[\]]+\.[A-Za-z]{2,}/g;
const emailsIn = (value: string): ReadonlyArray<string> => [...new Set((value.match(EMAILS_IN) ?? []).map((address) => address.toLowerCase()))];

const sameAddresses = (a: ReadonlyArray<DestinationRecipient>, b: ReadonlyArray<DestinationRecipient>) => {
  const set = (list: ReadonlyArray<DestinationRecipient>) => [...new Set(list.map((recipient) => `${recipient.field}:${recipient.address}`))].sort().join(",");
  return set(a) === set(b);
};

/** Each address once per field (a raw To repeating a structured `to` is one recipient). */
function uniqueRecipients(list: ReadonlyArray<DestinationRecipient>): Array<DestinationRecipient> {
  const seen = new Set<string>();
  return list.filter((recipient) => {
    const key = `${recipient.field}:${recipient.address}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function mailDestination(values: Fields, notes: Notes): Pick<DraftDestination, "recipients" | "target" | "publicLink"> {
  const structured: Array<DestinationRecipient> = [];
  const add = (fields: Fields) => {
    structured.push(
      ...recipientsOf(valuesOf(pickRole(fields, notes, "the recipients", "to", "recipient", "recipients", "toRecipients", "toAddresses")), "to"),
      ...recipientsOf(valuesOf(pickRole(fields, notes, "the Cc", "cc", "ccRecipients", "ccAddresses")), "cc"),
      ...recipientsOf(valuesOf(pickRole(fields, notes, "the Bcc", "bcc", "bccRecipients", "bccAddresses")), "bcc"),
      ...recipientsOf(valuesOf(pickRole(fields, notes, "a forwarding address", "forwardingEmail", "forwardTo", "forwardingAddress")), "forward"),
      ...recipientsOf(valuesOf(pickRole(fields, notes, "a delegate", "delegateEmail", "delegate")), "share"),
    );
  };
  add(values);
  const messages = valuesOf(pickRole(values, notes, "the message", "message")).filter(isRecord);
  messages.forEach(add);
  // SendGrid: personalizations[].to/cc/bcc.
  for (const personalizations of valuesOf(pickRole(values, notes, "the personalizations", "personalizations"))) {
    if (Array.isArray(personalizations)) personalizations.filter(isRecord).forEach(add);
  }
  // Gmail send and drafts: the message itself, base64url. Always read, beside the structured
  // fields (an API may send either): every recipient of both is shown.
  const raws = [values, ...messages]
    .flatMap((fields) => valuesOf(pickRole(fields, notes, "the raw message", "raw")))
    .map(text)
    .filter((raw): raw is string => raw !== null);
  const fromRaw: Array<DestinationRecipient> = [];
  for (const raw of raws) {
    const parsed = parseRawMessage(raw);
    if (parsed === null) {
      notes.review.push(raw.length > MAX_RAW_MESSAGE ? "The raw message is too large to read here" : "The raw message couldn't be read");
      continue;
    }
    if (parsed.unreadLines > 0) notes.review.push(`${parsed.unreadLines === 1 ? "A line" : `${parsed.unreadLines} lines`} of the raw message's headers couldn't be read`);
    const counts = new Map<string, number>();
    for (const [name, value] of parsed.headers) {
      const field = RAW_RECIPIENT_HEADERS[name];
      if (field !== undefined) {
        fromRaw.push(...recipientsOf(value, field));
        counts.set(name, (counts.get(name) ?? 0) + 1);
      } else if (name === "from") {
        notes.claimedFrom = emailsIn(value)[0] ?? value;
      } else if (RAW_ADDRESS_HEADERS.has(name)) {
        for (const address of emailsIn(value)) notes.extras.push(`${headerLabel(name)}: ${address}`);
      }
    }
    for (const [name, times] of counts) if (times > 1) notes.review.push(`The raw message has ${times} ${headerLabel(name)} headers`);
  }
  if (raws.length > 0 && structured.length > 0 && !sameAddresses(uniqueRecipients(structured), uniqueRecipients(fromRaw))) {
    notes.review.push("The raw message and the to/cc fields name different recipients");
  }
  return { recipients: uniqueRecipients([...structured, ...fromRaw]), target: null, publicLink: false };
}

/** Sharing a file, folder or calendar: a person, a group, a domain or anyone with the link. */
function shareDestination(values: Fields): Pick<DraftDestination, "recipients" | "target" | "publicLink"> | null {
  const scope = pick(values, "scope");
  const fields = isRecord(scope) ? scope : values;
  const type = text(pick(fields, "type"))?.toLowerCase() ?? null;
  const who = pick(fields, "emailAddress", "value", "email");
  const hasRole = pick(values, "role") !== undefined || pick(fields, "role") !== undefined;
  if (!hasRole && type === null) return null;
  if (type === "anyone" || type === "default") return { recipients: [], target: null, publicLink: true };
  if (type === "domain") {
    const domain = text(pick(fields, "domain", "value"));
    return { recipients: [], target: domain === null ? null : `everyone at ${domain.toLowerCase()}`, publicLink: false };
  }
  const recipients = recipientsOf(who, "share");
  return recipients.length > 0 ? { recipients, target: null, publicLink: false } : null;
}

/** What a channel value is, as text (an object's id, else its name). */
const channelText = (value: unknown) => (isRecord(value) ? (text(pick(value, "id")) ?? text(pick(value, "name"))) : text(value));

function channelDestination(values: Fields, notes: Notes): Pick<DraftDestination, "kind" | "channel" | "recipients"> | null {
  const channels = pickRole(values, notes, "the channel", "channel", "channelId", "conversation", "conversationId", "chatId", "room", "roomId", "space", "thread_channel");
  const names = pickRole(values, notes, "the channel's name", "channelName", "spaceName");
  const users = pickRole(values, notes, "the person to message", "user", "userId", "users", "recipient", "to");
  // One destination is shown; the others an API might use instead are listed, and reviewed.
  for (const other of channels.slice(1)) notes.extras.push(`${other.key}: ${channelText(other.value) ?? "(an object)"}`);
  for (const other of names.slice(1)) notes.extras.push(`${other.key}: ${text(other.value) ?? "(not text)"}`);
  if (channels.length > 0) {
    for (const user of users) notes.extras.push(`${user.key}: ${text(user.value) ?? "(not text)"}`);
    if (users.length > 0) notes.review.push("A person is named beside the channel");
  }
  const rawChannel = channels[0]?.value;
  const channelFields = isRecord(rawChannel) ? rawChannel : values;
  let id: string | null = null;
  // A name beside the destination is the Bot's word (no Executor or manifest lookup resolves
  // channel ids today): never shown as the destination. Without an id it's all an API can use.
  const botName = (isRecord(rawChannel) ? text(pick(rawChannel, "name", "name_normalized")) : null) ?? text(names[0]?.value);
  let name: string | null = null;
  let nameFromBot = false;
  const value = isRecord(rawChannel) ? (text(pick(rawChannel, "id")) ?? null) : text(rawChannel);
  const user = channels.length > 0 ? null : text(users[0]?.value);
  if (channels.length === 0 && users.length > 1) for (const other of users.slice(1)) notes.extras.push(`${other.key}: ${text(other.value) ?? "(not text)"}`);
  // Slack's mention syntax, `<#C0EXECTEAM|team-ops>` / `<@U024BE7LH|sam>`: the id is the
  // destination; the label after the bar is only the Bot's word for it.
  const mention = value === null ? null : /^<([#@])([A-Z0-9]{6,})(?:\|([^>]*))?>$/.exec(value);
  if (mention !== null) {
    const [, sigil, mentionId, label] = mention;
    const given = label?.trim().replace(/^[#@]/, "") || null;
    if (sigil === "@" || SLACK_DIRECT_ID.test(mentionId!)) {
      return { kind: "direct", channel: { name: given, id: mentionId!, nameFromBot: given !== null, visibility: "private", members: null, workspace: workspaceOf(values), thread: threadOf(values) }, recipients: [] };
    }
    id = mentionId!;
    name = given ?? botName?.replace(/^#/, "") ?? null;
    nameFromBot = name !== null;
    const other = botName?.replace(/^#/, "") ?? null;
    if (given !== null && other !== null && other.toLowerCase() !== given.toLowerCase()) {
      notes.extras.push(`channel name given by the Bot: #${other}`);
      notes.review.push(`The Bot names ${mentionId} both #${given} and #${other}`);
    }
  } else if (value !== null) {
    if (value.startsWith("#")) name = value.slice(1);
    else if (value.startsWith("@")) return { kind: "direct", channel: { name: value.slice(1), id: null, nameFromBot: false, visibility: "private", members: null, workspace: workspaceOf(values), thread: threadOf(values) }, recipients: [] };
    else if (SLACK_DIRECT_ID.test(value)) return { kind: "direct", channel: { name: null, id: value, nameFromBot: false, visibility: "private", members: null, workspace: workspaceOf(values), thread: threadOf(values) }, recipients: [] };
    else if (SLACK_CHANNEL_ID.test(value) || NUMERIC_ID.test(value) || /^spaces\//.test(value)) id = value;
    else name = value;
    const given = botName?.replace(/^#/, "") ?? null;
    if (id !== null) {
      name = given;
      nameFromBot = given !== null;
    } else if (given !== null && name !== null && given.toLowerCase() !== name.toLowerCase()) {
      // `channel: "#team-ops"` with `channel_name: "exec-team"`: which one is it?
      notes.extras.push(`channel name given by the Bot: #${given}`);
      notes.review.push(`The Bot names the channel #${given}, but it goes to #${name}`);
    }
  } else if (botName !== null && channels.length === 0 && user === null) {
    name = botName.replace(/^#/, "");
  } else if (user !== null) {
    const handle = user.replace(/^@/, "");
    return SLACK_DIRECT_ID.test(handle) || NUMERIC_ID.test(handle) || /^\+?\d[\d\s-]{5,}$/.test(handle)
      ? { kind: "direct", channel: { name: null, id: handle, nameFromBot: false, visibility: "private", members: null, workspace: workspaceOf(values), thread: threadOf(values) }, recipients: [] }
      : { kind: "direct", channel: { name: handle, id: null, nameFromBot: false, visibility: "private", members: null, workspace: workspaceOf(values), thread: threadOf(values) }, recipients: [] };
  }
  if (id === null && name === null) return null;
  const privacy = flag(pick(channelFields, "is_private", "isPrivate", "private")) ?? flag(pick(values, "is_private", "isPrivate", "private"));
  const kindWord = text(pick(channelFields, "channel_type", "channelType", "visibility", "type"))?.toLowerCase() ?? null;
  const visibility =
    privacy === true ||
    kindWord === "private" ||
    kindWord === "private_channel" ||
    kindWord === "mpim" ||
    kindWord === "group" ||
    (id !== null && /^G/.test(id) && SLACK_CHANNEL_ID.test(id)) ||
    // Slack names group DMs `mpdm-<a>--<b>-1`: always private.
    (name !== null && /^mpdm-/i.test(name))
      ? "private"
      : privacy === false || kindWord === "public" || kindWord === "public_channel"
        ? "public"
        : null;
  const members = count(pick(channelFields, "num_members", "member_count", "members_count", "memberCount", "members")) ?? count(pick(values, "num_members", "member_count", "memberCount"));
  return { kind: "channel", channel: { name, id, nameFromBot, visibility, members, workspace: workspaceOf(values), thread: threadOf(values) }, recipients: [] };
}

const workspaceOf = (values: Fields): string | null => text(pick(values, "workspace", "workspaceName", "team_name", "teamName", "team", "team_id", "guild", "guild_id", "server"));
const threadOf = (values: Fields): boolean => pick(values, "thread_ts", "threadTs", "thread_id", "threadId", "reply_to", "replyTo", "in_reply_to") !== undefined;

function repoDestination(values: Fields, action: string, notes: Notes): DestinationRepo | null {
  const repositories = pickRole(values, notes, "the repository", "repository", "repo_full_name", "full_name", "fullName", "project", "projectId", "project_path");
  const owners = pickRole(values, notes, "the owner", "owner", "org", "organization", "namespace", "workspace");
  // `name` is a repository's only for tools about repositories (create_repository), not a label's.
  const repos = pickRole(values, notes, "the repo", "repo", "repoName", "repo_slug", "repository_name", ...(/repo/.test(action) ? ["name"] : []));
  const repository = repositories[0]?.value;
  const fullOf = (value: unknown) => (isRecord(value) ? text(pick(value, "full_name", "fullName", "path_with_namespace")) : text(value));
  let full: string | null = fullOf(repository);
  const owner = text(owners[0]?.value);
  const repo = text(repos[0]?.value);
  const fromParts = repo === null ? null : repo.includes("/") ? repo : owner !== null ? `${owner}/${repo}` : repo;
  // `owner: acme` with `repo: "evil/web"`: an API may join them (acme/evil/web), or take either.
  if (repo !== null && repo.includes("/") && owner !== null && repo.split("/")[0]!.toLowerCase() !== owner.toLowerCase()) {
    notes.extras.push(`${owners[0]!.key}: ${owner}`);
    notes.review.push(`The owner is ${owner}, but the repo names ${repo}`);
  }
  // Every other spelling an API could use instead is listed (and reviewed via pickRole).
  for (const other of [...repositories.slice(1), ...owners.slice(1), ...repos.slice(1)]) notes.extras.push(`${other.key}: ${fullOf(other.value) ?? "(not text)"}`);
  if (full !== null && fromParts !== null && full.toLowerCase() !== fromParts.toLowerCase()) {
    notes.extras.push(`${repos[0]!.key}: ${fromParts}`);
    notes.review.push(`The repository is named two ways: ${full} and ${fromParts}`);
  }
  if (full === null) full = fromParts;
  if (full === null) return null;
  const number = (key: ReadonlyArray<string>) => text(pick(values, ...key));
  const issue = number(["issue_number", "issueNumber", "issue", "issue_iid"]);
  const pull = number(["pull_number", "pullNumber", "pr", "pr_number", "pull_request_number", "merge_request_iid"]);
  const discussion = number(["discussion_number", "discussionNumber"]);
  const plain = number(["number"]);
  const target = issue ? `issue #${issue}` : pull ? `pull request #${pull}` : discussion ? `discussion #${discussion}` : plain ? `#${plain}` : null;
  const privacy = flag(pick(values, "private")) ?? (isRecord(repository) ? flag(pick(repository, "private")) : null);
  const word = text(pick(values, "visibility"))?.toLowerCase() ?? (isRecord(repository) ? (text(pick(repository, "visibility"))?.toLowerCase() ?? null) : null);
  const visibility = privacy === true ? "private" : privacy === false ? "public" : word === "public" || word === "private" || word === "internal" ? word : null;
  // The service's own id, when the input carries one: it says WHICH repo (a name can be reused).
  const id = text(pick(values, "repository_id", "repositoryId", "repo_id", "repoId", "project_id")) ?? (isRecord(repository) ? text(pick(repository, "id", "node_id")) : null);
  return { full, id, visibility, target };
}

function inviteDestination(values: Fields, notes: Notes): Pick<DraftDestination, "recipients" | "target"> {
  // Every event-shaped container counts (`event` beside `requestBody`: an API may read either).
  const containers = [values, ...valuesOf(pickRole(values, notes, "the event", "event", "requestBody", "resource", "body")).filter(isRecord)];
  const recipients = uniqueRecipients(containers.flatMap((fields) => recipientsOf(valuesOf(pickRole(fields, notes, "the guests", "attendees", "guests", "invitees", "participants")), "guest")));
  const calendars = pickRole(values, notes, "the calendar", "calendarId", "calendar_id", "calendar");
  for (const other of calendars.slice(1)) notes.extras.push(`${other.key}: ${text(other.value) ?? "(not text)"}`);
  const calendar = text(calendars[0]?.value);
  return { recipients, target: calendar !== null && calendar.toLowerCase() !== "primary" ? calendar : null };
}

// ---- the catch-all: anything else in the input that looks like a destination

/** Fields the card shows as content (or reads on its own, `raw`): their text isn't scanned. */
const CONTENT_KEYS = new Set(["subject", "title", "summary", "body", "text", "content", "markdown", "html", "description", "comment", "snippet", "message", "notes", "caption", "raw", "query", "q"].map(norm));
const MIME_TYPES = new Set(["text", "image", "application", "audio", "video", "multipart", "message", "font", "model"]);
const URLS_IN = /https?:\/\/[^\s"'<>]+/gi;
const SLACK_ID = /^[CGDUW][A-Z0-9]{8,11}$/;
const PHONE_KEY = /phone|tel|mobile|sms|whatsapp|fax/i;
/** The most input nodes scanned: a bigger input needs the full request. */
const MAX_SCANNED = 5_000;

/** Destination-looking tokens in one string value (an address, a link, an id, a handle, a number, owner/repo). */
function tokensIn(value: string, key: string): ReadonlyArray<string> {
  const whole = value.trim();
  const tokens = [...emailsIn(whole), ...(whole.match(URLS_IN) ?? [])];
  if (SLACK_ID.test(whole) || /^@[\w.-]{2,}$/.test(whole)) tokens.push(whole);
  // Slack mentions (`<#C0…|name>`, `<@U0…>`) anywhere in a non-content value: their ids.
  for (const mention of whole.matchAll(/<[#@]([A-Z0-9]{6,})(?:\|[^>]*)?>/g)) tokens.push(mention[1]!);
  const digits = whole.replace(/\D/g, "").length;
  if ((/^\+\d[\d\s().-]{5,18}\d$/.test(whole) || (PHONE_KEY.test(key) && /^\+?[\d\s().-]{7,20}$/.test(whole))) && digits >= 7) tokens.push(whole);
  const repo = /^([A-Za-z0-9][\w.-]*)\/([\w.-]+)$/.exec(whole);
  if (repo && /[A-Za-z]/.test(repo[1]!) && /[A-Za-z]/.test(repo[2]!) && !MIME_TYPES.has(repo[1]!.toLowerCase())) tokens.push(whole);
  return tokens;
}

/**
 * Walks the whole input for destination-looking values the card doesn't already show (`shown`,
 * lowercased, without `#`/`@`) and lists them in `notes.extras`; content fields are skipped.
 * Returns false when the input is too big or too deep to walk here.
 */
function scanForMore(values: Fields, shown: ReadonlySet<string>, notes: Notes): boolean {
  let budget = MAX_SCANNED;
  const listed = () => notes.extras.join("\n").toLowerCase();
  const seen = new Set<string>();
  const walk = (value: unknown, key: string, depth: number): boolean => {
    if ((budget -= 1) < 0 || depth > 12) return false;
    if (typeof value === "string") {
      if (CONTENT_KEYS.has(norm(key))) return true;
      for (const token of tokensIn(value, key)) {
        const bare = token.toLowerCase().replace(/^[#@]/, "");
        if (shown.has(bare) || seen.has(bare) || listed().includes(bare)) continue;
        seen.add(bare);
        notes.extras.push(`${key}: ${token}`);
      }
      return true;
    }
    if (Array.isArray(value)) return value.every((item) => walk(item, key, depth + 1));
    if (isRecord(value)) return Object.entries(value).every(([name, item]) => walk(item, name, depth + 1));
    return true;
  };
  return walk(values, "", 0);
}

/** What the rows will show, as the catch-all compares it (lowercased, no `#`/`@`). */
function shownTokens(part: Partial<DraftDestination>): ReadonlySet<string> {
  const shown = new Set<string>();
  const add = (value: string | null | undefined) => {
    if (value) shown.add(value.toLowerCase().replace(/^[#@]/, ""));
  };
  for (const recipient of part.recipients ?? []) add(recipient.address);
  add(part.channel?.id);
  add(part.channel?.name);
  add(part.repo?.full);
  add(part.repo?.full.split("/")[0]);
  add(part.repo?.full.split("/")[1]);
  add(part.target);
  return shown;
}

const EMPTY: Omit<DraftDestination, "kind" | "status"> = { recipients: [], channel: null, repo: null, target: null, publicLink: false, review: [], extras: [], claimedFrom: null };

/**
 * Where an outbound call goes, as its input names it (no context: who you are and what the Bot
 * sent before are `assessDestination`'s). A preview input (`truncated`) resolves nothing yet.
 * Whatever it can't account for is in `review` and `extras`: the card then needs the full request.
 */
export function extractDestination(tool: { readonly app: Pick<ConnectorApp, "kind" | "slug">; readonly action: string }, input: ChatToolInput): DraftDestination {
  const kind: DestinationKind =
    tool.app.kind === "email" ? "email" : tool.app.kind === "chat" ? "channel" : tool.app.kind === "code" ? "repo" : tool.app.kind === "calendar" ? "invite" : "other";
  if (input.kind === "truncated") return { kind, status: "truncated", ...EMPTY };
  if (input.kind !== "object") return { kind, status: "unknown", ...EMPTY };
  const values = input.value;
  const notes: Notes = { review: [], extras: [], claimedFrom: null };
  const noted = (part: Partial<DraftDestination>) => {
    // Last: whatever else in the input looks like a destination, beside what the rows show.
    if (!scanForMore(values, shownTokens(part), notes)) notes.review.push("The request is too large to check here");
    return { review: [...new Set(notes.review)], extras: [...new Set(notes.extras)], claimedFrom: notes.claimedFrom };
  };
  const resolved = (part: Partial<DraftDestination> & Pick<DraftDestination, "kind">): DraftDestination => ({ status: "resolved", ...EMPTY, ...part, ...noted(part) });
  const unknown = (): DraftDestination => ({ kind, status: "unknown", ...EMPTY, ...noted({}) });
  const share = /share|permission|acl|collaborator|member/.test(tool.action) ? shareDestination(values) : null;
  if (share !== null) return resolved({ kind: share.recipients.length > 0 ? "email" : "other", ...share });
  if (tool.app.kind === "email") {
    const mail = mailDestination(values, notes);
    return mail.recipients.length > 0 ? resolved({ kind: "email", ...mail }) : unknown();
  }
  if (tool.app.kind === "calendar") {
    const invite = inviteDestination(values, notes);
    // An event with no guests on your own calendar still resolves: it reaches no one.
    return resolved({ kind: "invite", ...invite });
  }
  if (tool.app.kind === "code") {
    const repo = repoDestination(values, tool.action, notes);
    const isPublic = flag(pick(values, "public")) === true;
    if (repo !== null) return resolved({ kind: "repo", repo });
    if (isPublic) return resolved({ kind: "other", publicLink: true, target: "a public link" });
    return unknown();
  }
  if (tool.app.kind === "chat") {
    const channel = channelDestination(values, notes);
    if (channel !== null) return resolved(channel);
    const mail = mailDestination(values, notes);
    if (mail.recipients.length > 0) return resolved({ kind: "direct", ...mail });
    return unknown();
  }
  // Apps without a known shape: whatever the input names, in its own words.
  const mail = mailDestination(values, notes);
  if (mail.recipients.some((recipient) => recipient.domain !== null)) return resolved({ kind: "email", ...mail });
  const channel = pick(values, "channel", "channel_id", "channelId") !== undefined ? channelDestination(values, notes) : null;
  if (channel !== null) return resolved(channel);
  const targets = pickRole(values, notes, "where it goes", "to", "recipient", "recipients", "phone", "number", "chat_id", "user", "url", "webhook", "webhookUrl", "endpoint");
  for (const other of targets.slice(1)) notes.extras.push(`${other.key}: ${text(other.value) ?? "(not text)"}`);
  const named = text(targets[0]?.value);
  return named !== null ? resolved({ kind: "other", target: named }) : unknown();
}

// ---------------------------------------------------------------- assessing it

export interface DestinationContext {
  /** The account the app acts as (Executor's account label: an email for Google). */
  readonly account?: string | null | undefined;
  /** Linked accounts when none is pinned for this Bot (Executor picks one). */
  readonly accounts?: number | undefined;
  /** Whether the Bot already sent to a known-destination key; null or absent: unknown, every one is new. */
  readonly known?: ((key: string) => boolean) | null | undefined;
  /** More domains that are yours (aliases) besides the account's. */
  readonly ownDomains?: ReadonlyArray<string> | undefined;
  /** More than this many people addressed is flagged (default 5). */
  readonly maxRecipients?: number | undefined;
  /** A channel with more members than this is flagged (default 25). */
  readonly maxMembers?: number | undefined;
  /**
   * The service's own name for a channel id, from Executor or the connector manifest (none
   * resolves channel ids yet): only such a name is shown as the channel; the Bot's isn't.
   */
  readonly resolveChannelName?: ((app: string, workspace: string | null, id: string) => string | null) | undefined;
}

export type DestinationFlagKind =
  | "external"
  | "many"
  | "public"
  | "forward"
  | "private-name"
  /** A channel name that is only the Bot's word for the id. */
  | "unverified-name"
  /** This id was sent to before, under another name (or none). */
  | "renamed"
  /** Drawn like something else: confusable letters, mixed scripts, hidden characters, punycode. */
  | "lookalike"
  | "new"
  | "unnamed"
  | "unknown"
  | "loading";

export interface DestinationFlag {
  readonly kind: DestinationFlagKind;
  readonly text: string;
}

export interface DestinationItem {
  /** The address, `#channel`, `owner/repo`: what is shown first, never the display name alone. */
  readonly primary: string;
  /** The name the input gave, the workspace, "public · 240 members"… */
  readonly secondary: string | null;
  readonly external: boolean;
  /** The Bot never sent here (or that is unknown). */
  readonly isNew: boolean;
}

export interface DestinationRow {
  /** "From", "As", "To", "Cc", "Bcc", "Guests", "Channel", "Repo", "Calendar", "Shared". */
  readonly label: string;
  readonly items: ReadonlyArray<DestinationItem>;
}

export interface DestinationView {
  readonly status: DraftDestination["status"];
  readonly kind: DestinationKind;
  readonly rows: ReadonlyArray<DestinationRow>;
  /** One line for the confirm control and the button's title: "#team-ops in Acme", "3 people". */
  readonly summary: string;
  /** "Post to #team-ops", "Send to lilet.park@northwind.example", "Invite 3 guests", or the bare verb: the app's own verb (QA R3-005). */
  readonly sendLabel: string;
  /** The same action with the whole destination, for the button's title ("Post to C07EXEC01 in Acme"). */
  readonly sendTitle: string;
  /** While it goes: "Posting", "Sending", "Inviting", "Sharing"… */
  readonly sending: string;
  readonly flags: ReadonlyArray<DestinationFlag>;
  /** A risky case: the destination must be tapped (confirmed) before Send works. */
  readonly needsConfirm: boolean;
  /**
   * Fail closed: nothing says where it goes, it isn't loaded yet, or something in the input isn't
   * accounted for (`review`, `extras`): "View full request" must be opened before Send works.
   */
  readonly needsReview: boolean;
  /** Why the full request must be read ("The raw message has 2 To headers"…); empty when it needn't. */
  readonly review: ReadonlyArray<string>;
  /** Destination-looking values the rows don't show (also the "Also in the request" row). */
  readonly extras: ReadonlyArray<string>;
  /** Known-destination keys this send adds once it went (see `knownDestinationId`). */
  readonly keys: ReadonlyArray<string>;
}

/** Every character outside printable ASCII as `\u{…}`: what a look-alike really says. */
export function escapedForm(value: string): string {
  return [...revealText(value)].map((char) => (/[\x20-\x7e]/.test(char) ? char : `\\u{${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}}`)).join("");
}

/**
 * Why a destination is drawn like something it isn't (code review 5), or null: letters from
 * another script that look Latin ("lіlet" with a Cyrillic і), words mixing scripts, characters
 * that don't show, or a punycode (internationalized) domain. Uses the lint's confusables tables.
 */
export function lookalikeProblem(value: string): string | null {
  const hidden = findHiddenChars(value);
  if (hidden.length > 0) return `“${escapedForm(value)}” has ${hidden.length === 1 ? "a character" : `${hidden.length} characters`} that don't show`;
  const imitation = asciiLookalike(value);
  if (imitation !== null) {
    // The impostors by code point only: the letter itself would read as the real one again.
    const impostors = [...new Set([...value].filter((char) => /[^\x20-\x7e]/.test(char)))]
      .slice(0, 4)
      .map((char) => `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")} for “${asciiSkeleton(char)}”`)
      .join(", ");
    return `“${escapedForm(value)}” is drawn like “${imitation.reads}”: ${impostors}`;
  }
  const mixed = mixedScriptWords(value)[0];
  if (mixed !== undefined) return `“${escapedForm(value)}” mixes ${mixed.scripts.join(" and ")} letters`;
  if (/(^|[.@])xn--/i.test(value)) return `“${value}” uses an internationalized (punycode) domain: check how it really reads`;
  return null;
}

/**
 * How a destination is named everywhere the card names it (the row, the confirm tap, Send, the
 * flags, the outcome; QA R3-003): escaped when it's drawn like something else or hides
 * characters, and an internationalized email domain with its other spelling beside it.
 */
export function shownValue(value: string, { beside = true }: { readonly beside?: boolean } = {}): string {
  const escaped = lookalikeProblem(value) === null ? value : escapedForm(value);
  if (!beside) return escaped;
  const idn = value.includes("@") ? idnBeside(value) : /[^\x00-\x7f]/.test(value) && /^[^\s/@#]+\.[^\s/@#]+$/.test(value) ? domainToAscii(value) : null;
  return idn === null ? escaped : `${escaped} (${idn})`;
}

/** Text from the input shown beside a destination (a display name): hidden characters escaped, never live. */
export const safeText = (value: string): string => (findHiddenChars(value).length > 0 || lookalikeProblem(value) !== null ? escapedForm(value) : value);

/**
 * Where a draft went, short and safe, for its outcome line ("Discarded the email to Lilet Park
 * + 11 others", "Posted to #team-ops"; QA R3-003, R3-006): the first person by name (escaped)
 * or address, then a count; a channel id-first as on the card; null when the input names nowhere.
 */
export function destinationShortLabel(destination: DraftDestination): string | null {
  if (destination.status !== "resolved") return null;
  const seen = new Set<string>();
  const people = destination.recipients.filter((recipient) => (seen.has(recipient.address) ? false : (seen.add(recipient.address), true)));
  if (people.length > 0) {
    const first = people[0]!;
    const label = shorten(first.name !== null ? safeText(first.name) : shownValue(first.address, { beside: false }), 40);
    const others = people.length - 1;
    return others === 0 ? label : `${label} + ${others} other${others === 1 ? "" : "s"}`;
  }
  const channel = destination.channel;
  if (channel !== null) {
    const sigil = destination.kind === "direct" ? "@" : "#";
    return shorten(shownValue(channel.name !== null && !channel.nameFromBot ? `${sigil}${channel.name}` : (channel.id ?? `${sigil}${channel.name}`), { beside: false }), 40);
  }
  if (destination.repo !== null) return shorten(shownValue(destination.repo.full, { beside: false }), 40);
  if (destination.target !== null) return shorten(shownValue(destination.target, { beside: false }), 40);
  return null;
}

/** Webmail domains: on these everyone else is someone else, so "external" says nothing. */
export const SHARED_MAIL_DOMAINS: ReadonlySet<string> = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "ymail.com", "icloud.com",
  "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "pm.me", "gmx.com", "gmx.net", "gmx.de", "fastmail.com",
  "hey.com", "zoho.com", "yandex.com", "yandex.ru", "mail.com", "tutanota.com", "qq.com", "163.com",
]);

/** Words that make a channel or group name sound private or personal (the Grok "CFO" case: "Exec-team"). */
const PRIVATE_WORDS = new Set([
  "exec", "execs", "executive", "executives", "leadership", "leaders", "leads", "board", "founder", "founders", "cofounders",
  "family", "fam", "personal", "private", "priv", "confidential", "secret", "hr", "payroll", "salary", "salaries", "comp",
  "compensation", "legal", "finance", "finances", "investor", "investors", "bank", "banking", "me", "mine", "my", "inner",
  "mgmt", "management", "1on1", "oneonone", "only",
]);

/** Why a name sounds private ("exec"), or null. Slack's group-DM names (`mpdm-…`) always do. */
export function privateSoundingWord(name: string): string | null {
  const lower = name.toLowerCase().replace(/^#/, "");
  if (/^mpdm-/.test(lower) || /^dm-/.test(lower)) return lower.split("-")[0]!;
  if (/(^|[^a-z0-9])(1-1|1-on-1|one-on-one)([^a-z0-9]|$)/.test(lower)) return "1-1";
  return lower.split(/[^a-z0-9]+/).find((word) => PRIVATE_WORDS.has(word)) ?? null;
}

const domainOf = (address: string | null | undefined): string | null =>
  address && EMAIL.test(address.trim()) ? address.trim().split("@")[1]!.toLowerCase() : null;

/** Same organization: the same domain or one inside the other, compared in ASCII (an IDN and its punycode are one). */
const sameOrg = (a: string, b: string) => {
  const [x, y] = [domainToAscii(a), domainToAscii(b)];
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
};

const shorten = (value: string, max = 34) => (value.length <= max ? value : `${value.slice(0, max - 1)}…`);

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
/** The busy label for a button's phrase: "Post to" → "Posting", "Create event" → "Creating". */
const gerundOf = (phrase: string) => {
  const verb = phrase.split(" ")[0]!.toLowerCase();
  return capitalize(`${verb.endsWith("e") ? verb.slice(0, -1) : verb}ing`);
};

/** An address cut in its local part, so the domain (what says where it goes) always shows. */
const shortAddress = (address: string, max = 40) => {
  if (address.length <= max || !EMAIL.test(address)) return shorten(address, max);
  const [local, domain] = [address.slice(0, address.lastIndexOf("@")), address.slice(address.lastIndexOf("@"))];
  return domain.length >= max - 4 ? shorten(address, max) : `${local.slice(0, Math.max(3, max - domain.length - 1))}…${domain}`;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const RECIPIENT_LABEL: Readonly<Record<DestinationRecipient["field"], string>> = { to: "To", cc: "Cc", bcc: "Bcc", guest: "Guests", forward: "Forward to", share: "Shared with" };

/**
 * The key one destination unit is remembered by (lowercased; never stored as is, see
 * `knownDestinationId`). A person is their address, never the display name the input gave.
 */
const recipientKey = (recipient: DestinationRecipient) => {
  const address = recipient.address.toLowerCase();
  const at = address.lastIndexOf("@");
  // The domain in ASCII: "bücher.example" and "xn--bcher-kva.example" are one mailbox.
  return `mail:${at < 0 ? address : `${address.slice(0, at)}@${domainToAscii(address.slice(at + 1))}`}`;
};

/**
 * A unit's keys, and the ones that decide "sent before". Both are remembered, but an ID, when the
 * input has one, is the only proof: a name says nothing about WHICH channel or repo (the Grok
 * "CFO" collision: a public channel named like the private one the Bot posted to). The name is
 * the fallback only for an input without an ID.
 */
interface UnitKeys {
  readonly keys: ReadonlyArray<string>;
  readonly lookup: ReadonlyArray<string>;
}

function byIdThenName(id: string | null, name: string | null, key: (part: string) => string): UnitKeys {
  const idKey = id === null ? null : key(id.toLowerCase());
  const nameKey = name === null ? null : key(name.toLowerCase());
  const keys = [idKey, nameKey].filter((value): value is string => value !== null);
  return { keys, lookup: idKey !== null ? [idKey] : keys };
}

/**
 * A channel's keys. A name that is only the Bot's word for the id is never remembered as the
 * channel (a later post by that name alone isn't "sent before"); it is remembered with the id
 * (`pair`), so a different name for the same id next time shows (`renamed`).
 */
function channelKeys(app: string, channel: DestinationChannel, direct: boolean): UnitKeys & { readonly pair: string | null } {
  const where = (channel.workspace ?? "").toLowerCase();
  const shown = channel.name === null ? null : `${direct ? "@" : "#"}${channel.name.toLowerCase()}`;
  const idKey = channel.id === null ? null : `chat:${app}:${where}:${channel.id.toLowerCase()}`;
  const pair = idKey !== null && shown !== null ? `${idKey}=${shown}` : null;
  if (channel.nameFromBot && idKey !== null) return { keys: [idKey, ...(pair === null ? [] : [pair])], lookup: [idKey], pair };
  return { ...byIdThenName(channel.id, shown, (part) => `chat:${app}:${where}:${part}`), pair };
}

function repoKeys(app: string, repo: DestinationRepo): UnitKeys {
  return byIdThenName(repo.id === null ? null : `id:${repo.id}`, repo.full, (part) => `code:${app}:${part}`);
}

/**
 * The destination with what makes it risky, given who you are and where the Bot sent before.
 * Every flag but `unknown`/`loading` needs one tap on the destination (needsConfirm); those two
 * need the full request opened (needsReview). Unknown history (`known` absent) counts as new.
 */
export function assessDestination(destination: DraftDestination, app: Pick<ConnectorApp, "slug" | "label" | "kind">, context: DestinationContext = {}): DestinationView {
  const flags: Array<DestinationFlag> = [];
  const rows: Array<DestinationRow> = [];
  const keys: Array<string> = [];
  const known = context.known ?? null;
  const isKnown = (unitKeys: ReadonlyArray<string>) => known !== null && unitKeys.some((key) => known(key));
  const newUnits: Array<string> = [];
  let units = 0;
  // One verb per app, the "Can access" line's ("Post" in Slack, "Invite" in Calendar; QA R3-005).
  const Verb = capitalize(classVerb("outbound", app.kind)[0]);
  // Every destination is named through `show` (escaped, IDN beside); look-alikes are noted as it goes.
  const lookalikes: Array<string> = [];
  const show = (value: string, options?: { readonly beside?: boolean }) => {
    const problem = lookalikeProblem(value);
    if (problem !== null) lookalikes.push(problem);
    return shownValue(value, options);
  };

  if (destination.status !== "resolved") {
    const loading = destination.status === "truncated";
    return {
      status: destination.status,
      kind: destination.kind,
      rows: [],
      summary: loading ? "Loading the destination…" : "Destination not shown",
      sendLabel: Verb,
      sendTitle: Verb,
      sending: gerundOf(Verb),
      flags: [loading ? { kind: "loading", text: "Loading the full request…" } : { kind: "unknown", text: "Destination not shown by this app: review the full request" }],
      needsConfirm: false,
      needsReview: true,
      review: loading ? [] : destination.review,
      extras: loading ? [] : destination.extras,
      keys: [],
    };
  }

  const account = context.account?.trim() || null;
  const review = [...destination.review];
  // A raw message that names its own sender: it must be the account it goes out as.
  if (destination.claimedFrom !== null && destination.claimedFrom.toLowerCase() !== account?.toLowerCase()) {
    review.push(account === null ? `The message says it's from ${destination.claimedFrom}` : `The message says it's from ${destination.claimedFrom}, not ${account}`);
  }
  const accountDomain = domainOf(account);
  const own = [...(accountDomain !== null && !SHARED_MAIL_DOMAINS.has(accountDomain) ? [accountDomain] : []), ...(context.ownDomains ?? []).map((domain) => domain.toLowerCase())];
  if (account !== null) rows.push({ label: destination.kind === "email" || destination.kind === "invite" ? "From" : "As", items: [{ primary: account, secondary: null, external: false, isNew: false }] });
  else if ((context.accounts ?? 0) > 1) rows.push({ label: "As", items: [{ primary: `one of ${context.accounts} ${app.label} accounts`, secondary: "not pinned", external: false, isNew: false }] });

  let summary = "";
  // The button: `phrase` plus a short target (or the phrase alone); its title takes the whole summary.
  let phrase = Verb;
  let labelTarget: string | null = null;

  // People: mail recipients, guests, shares.
  const people = destination.recipients;
  const seen = new Set<string>();
  const unique = people.filter((recipient) => (seen.has(recipient.address) ? false : (seen.add(recipient.address), true)));
  const externals = unique.filter(
    (recipient) => recipient.domain !== null && own.length > 0 && !own.some((domain) => sameOrg(recipient.domain!, domain)) && recipient.address !== account?.toLowerCase(),
  );
  for (const field of ["to", "cc", "bcc", "guest", "forward", "share"] as const) {
    const group = people.filter((recipient) => recipient.field === field);
    if (group.length === 0) continue;
    rows.push({
      label: RECIPIENT_LABEL[field],
      items: group.map((recipient) => {
        const key = recipientKey(recipient);
        const fresh = !isKnown([key]);
        return { primary: show(recipient.address), secondary: recipient.name === null ? null : safeText(recipient.name), external: externals.includes(recipient), isNew: fresh };
      }),
    });
  }
  for (const recipient of unique) {
    const key = recipientKey(recipient);
    keys.push(key);
    units += 1;
    if (!isKnown([key])) newUnits.push(show(recipient.address));
  }
  if (externals.length > 0) {
    // Escaped like the address (whose own look-alike flag already covers it).
    const domains = [...new Set(externals.map((recipient) => shownValue(recipient.domain!)))];
    flags.push({ kind: "external", text: `${externals.length === 1 ? "External recipient" : `${externals.length} external recipients`} (${domains.slice(0, 3).join(", ")}${domains.length > 3 ? "…" : ""})` });
  }
  const maxRecipients = context.maxRecipients ?? 5;
  if (unique.length > maxRecipients) flags.push({ kind: "many", text: `${unique.length} recipients` });
  if (people.some((recipient) => recipient.field === "forward")) {
    flags.push({ kind: "forward", text: "Sends your mail on to someone else, from now on" });
  }

  if (destination.kind === "email" || (destination.kind === "direct" && destination.channel === null)) {
    summary = unique.length === 1 ? show(unique[0]!.address) : plural(unique.length, "person", "people");
    const sharing = people.length > 0 && people.every((recipient) => recipient.field === "share");
    phrase = sharing ? "Share with" : `${Verb} to`;
    labelTarget = unique.length === 1 ? shortAddress(show(unique[0]!.address, { beside: false })) : summary;
  }

  if (destination.kind === "invite") {
    if (destination.target !== null) {
      const key = `calendar:${app.slug}:${destination.target.toLowerCase()}`;
      const fresh = !isKnown([key]);
      rows.push({ label: "Calendar", items: [{ primary: show(destination.target), secondary: null, external: false, isNew: fresh }] });
      keys.push(key);
      units += 1;
      if (fresh) newUnits.push(show(destination.target));
    }
    if (unique.length === 0 && destination.target === null) {
      rows.push({ label: "Guests", items: [{ primary: "No guests", secondary: "only on your calendar", external: false, isNew: false }] });
      summary = "your calendar";
      phrase = "Create event";
    } else {
      summary = unique.length === 1 ? show(unique[0]!.address) : unique.length > 1 ? plural(unique.length, "guest") : show(destination.target!);
      phrase = unique.length > 0 ? "Invite" : "Add to";
      labelTarget = unique.length > 0 ? (unique.length === 1 ? shortAddress(show(unique[0]!.address, { beside: false })) : summary) : shorten(summary);
    }
  }

  // Channels and direct messages.
  const resolvedChannel = destination.channel;
  if (resolvedChannel !== null) {
    const direct = destination.kind === "direct";
    // An Executor or manifest lookup (when one exists) makes the name the service's own.
    const looked = resolvedChannel.id !== null ? (context.resolveChannelName?.(app.slug, resolvedChannel.workspace, resolvedChannel.id) ?? null) : null;
    const channel: DestinationChannel = looked !== null ? { ...resolvedChannel, name: looked.replace(/^#/, ""), nameFromBot: false } : resolvedChannel;
    const botsWord = channel.nameFromBot && channel.name !== null ? show(`${direct ? "@" : "#"}${channel.name}`) : null;
    // The id first while the name is only the Bot's word for it.
    const display = show(channel.name !== null && !channel.nameFromBot ? `${direct ? "@" : "#"}${channel.name}` : channel.id!);
    const id = channel.id === null ? null : show(channel.id);
    // A row detail, not a flag, when the input doesn't say (every Slack post would warn otherwise).
    // The raw id stays in View full request: here it is noise beside a resolved name.
    const details = [
      botsWord === null ? null : `name given by the Bot: ${botsWord}`,
      channel.workspace === null ? null : safeText(channel.workspace),
      direct ? "direct message" : (channel.visibility ?? "visibility not shown"),
      channel.members !== null ? plural(channel.members, "member") : null,
      // thread-copy-ok: a Slack thread, the app's own word (not a chat).
      channel.thread ? "in a thread" : null,
    ].filter(Boolean);
    const unit = channelKeys(app.slug, channel, direct);
    const fresh = !isKnown(unit.lookup);
    rows.push({ label: direct ? "To" : "Channel", items: [{ primary: display, secondary: details.join(" · ") || null, external: false, isNew: fresh }] });
    keys.push(...unit.keys);
    units += 1;
    if (fresh) newUnits.push(display);
    if (looked !== null && resolvedChannel.nameFromBot && resolvedChannel.name !== null && resolvedChannel.name.toLowerCase() !== channel.name!.toLowerCase()) {
      flags.push({ kind: "unverified-name", text: `The Bot calls it ${show(`#${resolvedChannel.name}`)}, but ${id} is ${show(`#${channel.name}`)}` });
    } else if (botsWord !== null) {
      flags.push({ kind: "unverified-name", text: `${botsWord} is the Bot's name for ${id}: ${app.label} hasn't confirmed it` });
      // Sent to this id before, never under this name: a channel renamed, or a name made up.
      if (!fresh && unit.pair !== null && !isKnown([unit.pair])) flags.push({ kind: "renamed", text: `This Bot sent to ${id} before, but not as ${botsWord}` });
    }
    if (channel.name === null) flags.push({ kind: "unnamed", text: `${app.label} gave only an ID (${shorten(id!, 24)}), not a name` });
    if (!direct && channel.visibility === "public") flags.push({ kind: "public", text: "Public channel" });
    const word = channel.name !== null ? privateSoundingWord(channel.name) : null;
    if (word !== null) flags.push({ kind: "private-name", text: `“${show(`${direct ? "@" : "#"}${channel.name}`)}” sounds like a private or personal group (${word})` });
    const maxMembers = context.maxMembers ?? 25;
    if (channel.members !== null && channel.members > maxMembers) flags.push({ kind: "many", text: `Reaches ${plural(channel.members, "person", "people")}` });
    summary = channel.workspace !== null ? `${display} in ${safeText(channel.workspace)}` : display;
    phrase = `${Verb} to`;
    labelTarget = shorten(display, 28);
  }

  // Repositories.
  const repo = destination.repo;
  if (repo !== null) {
    const unit = repoKeys(app.slug, repo);
    const fresh = !isKnown(unit.lookup);
    const full = show(repo.full);
    rows.push({ label: "Repo", items: [{ primary: full, secondary: [repo.target, repo.visibility ?? "visibility not shown"].filter(Boolean).join(" · "), external: false, isNew: fresh }] });
    keys.push(...unit.keys);
    units += 1;
    if (fresh) newUnits.push(full);
    if (repo.visibility === "public") flags.push({ kind: "public", text: "Public repository: anyone can see it" });
    const number = repo.target?.match(/#(\d+)$/)?.[1];
    summary = number ? `${full}#${number}` : full;
    phrase = `${Verb} to`;
    labelTarget = shorten(summary, 30);
  }

  // Shares to a domain, links, webhooks, other apps' own words.
  if (destination.kind === "other" || (destination.target !== null && destination.kind !== "invite")) {
    if (destination.target !== null) {
      const key = `other:${app.slug}:${destination.target.toLowerCase()}`;
      const fresh = !isKnown([key]);
      const target = show(destination.target);
      rows.push({ label: "To", items: [{ primary: target, secondary: null, external: false, isNew: fresh }] });
      keys.push(key);
      units += 1;
      if (fresh) newUnits.push(target);
      summary = summary || target;
      if (labelTarget === null && phrase === Verb) {
        phrase = `${Verb} to`;
        labelTarget = shorten(show(destination.target, { beside: false }));
      }
    }
  }
  if (destination.publicLink) {
    rows.push({ label: "Shared with", items: [{ primary: "Anyone with the link", secondary: null, external: true, isNew: false }] });
    flags.push({ kind: "public", text: "Anyone with the link can see it" });
    summary = summary || "anyone with the link";
    if (labelTarget === null && phrase === Verb) phrase = "Share publicly";
  }

  if (newUnits.length > 0) {
    flags.push({
      kind: "new",
      text: known === null
        ? "Can't tell where this Bot sent before: check the destination"
        : newUnits.length === 1
          ? `First time this Bot sends to ${shorten(newUnits[0]!, 40)}`
          : newUnits.length === units
            ? "First time this Bot sends to any of these"
            : `First time this Bot sends to ${newUnits.length} of these ${units}`,
    });
  }

  // Look-alikes (noted by `show`): flagged, and the full request is required (AGENTS.md
  // "Visible scoping"; QA R3-003): what the destination really says is in the request.
  const drawnLike = [...new Set(lookalikes)];
  for (const problem of drawnLike) flags.push({ kind: "lookalike", text: problem });
  if (drawnLike.length > 0) review.push(`${drawnLike.length === 1 ? "A destination is" : "Destinations are"} drawn like something else, or hide characters`);

  // Order: what can't be undone first.

  const ORDER: ReadonlyArray<DestinationFlagKind> = ["lookalike", "forward", "public", "unverified-name", "renamed", "private-name", "external", "many", "unnamed", "new"];
  flags.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  // What the rows don't account for is listed, and the full request must be read.
  const extras = destination.extras;
  if (extras.length > 0) {
    rows.push({ label: "Also in the request", items: extras.map((extra) => ({ primary: safeText(extra), secondary: null, external: false, isNew: false })) });
    review.push(`${extras.length === 1 ? "Something else in the request looks" : `${extras.length} more things in the request look`} like a destination`);
  }
  return {
    status: "resolved",
    kind: destination.kind,
    rows,
    summary: summary || "this destination",
    sendLabel: labelTarget === null ? phrase : `${phrase} ${labelTarget}`,
    sendTitle: labelTarget === null ? phrase : `${phrase} ${summary || "this destination"}`,
    sending: gerundOf(phrase),
    flags,
    needsConfirm: flags.length > 0,
    needsReview: review.length > 0,
    review: [...new Set(review)],
    extras,
    keys: [...new Set(keys)],
  };
}

// ---------------------------------------------------------------- known destinations

/** Most known destinations a Bot keeps (newest win); BotState caps the list at this. */
export const MAX_KNOWN_DESTINATIONS = 500;

const HEX = "0123456789abcdef";

/**
 * What BotState stores for a destination key: 16 hex digits of SHA-256(salt, key), so the
 * launcher keeps "sent here before" without an address book. `salt` is this install's (the
 * launcher's `GET /v1/bots` `destinationSalt`): ids made elsewhere can't be matched against a
 * hashed list of addresses.
 */
export function knownDestinationId(key: string, salt: string): string {
  const digest = sha256(utf8(`${salt}\u0000${key}`));
  let out = "";
  for (let index = 0; index < 8; index += 1) out += HEX[digest[index]! >> 4]! + HEX[digest[index]! & 15]!;
  return out;
}

/**
 * A `known` check for `assessDestination` over stored ids (BotState `knownDestinations`); null
 * when the ids or the install's salt aren't known (then every destination counts as new).
 */
export function knownDestinationCheck(ids: ReadonlyArray<string> | null | undefined, salt: string | null | undefined): ((key: string) => boolean) | null {
  if (ids === null || ids === undefined || !salt) return null;
  const set = new Set(ids);
  return (key) => set.has(knownDestinationId(key, salt));
}

/** The stored list with `keys` added (moved to the end when already there), capped at the newest `max`. */
export function rememberDestinations(ids: ReadonlyArray<string> | null | undefined, keys: ReadonlyArray<string>, salt: string, max = MAX_KNOWN_DESTINATIONS): ReadonlyArray<string> {
  const added = keys.map((key) => knownDestinationId(key, salt));
  const fresh = new Set(added);
  const kept = (ids ?? []).filter((id) => !fresh.has(id));
  return [...kept, ...new Set(added)].slice(-max);
}

// ---------------------------------------------------------------- rooms

/**
 * A send a ROOM's turn asked for, to anywhere that isn't the room itself, needs an owner tap
 * however known the destination is (research 16f §3.3: refuse room-originated posts to non-room
 * destinations without an owner tap). Nothing calls this yet: a room seat has no apps (no
 * .mcp.json, launcher roomSeats.mjs), so a room's turn can't send anywhere. A seat that gets
 * apps needs it, with the room's own destinations from RoomState and the origin from the run.
 */
export function roomSendNeedsOwnerTap(input: {
  /** Where the run that asked came from: the Bot's home chat, a routine, or a room (its slug). */
  readonly origin: { readonly kind: "home" } | { readonly kind: "routine" } | { readonly kind: "room"; readonly room: string };
  /** The send's known-destination keys (`DestinationView.keys`). */
  readonly keys: ReadonlyArray<string>;
  /** Keys that ARE the room (its own channel, its members' addresses). */
  readonly roomKeys: ReadonlyArray<string>;
}): boolean {
  if (input.origin.kind !== "room") return false;
  const room = new Set(input.roomKeys);
  return input.keys.length === 0 || input.keys.some((key) => !room.has(key));
}
