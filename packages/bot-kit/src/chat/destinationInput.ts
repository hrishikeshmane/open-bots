/**
 * A destination's shapes and how it is read from a tool's input (destination.ts's
 * `extractDestination`): the field pickers, each app's own shape (Gmail, Outlook, SendGrid, Slack,
 * GitHub, Google Calendar), and the catch-all scan for anything else that looks like a place.
 * Pure; it names what the input says and decides nothing.
 */
import type { ChatToolInput } from "@open-bots/t3-adapter/types";
import type { ConnectorApp } from "./connectors.ts";
import { MAX_RAW_MESSAGE, parseRawMessage } from "./rawMessage.ts";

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

export const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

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

/** `Name <address>` or `"Name" <address>` as its two parts, or null. Looked for with plain searches: a long name takes no longer than any text. */
export function namedAddress(entry: string): { readonly name: string; readonly address: string } | null {
  const text = entry.trim();
  if (!text.endsWith(">")) return null;
  const quote = text.startsWith('"') ? text.indexOf('"', 1) : -1;
  const quoted = quote > 0 && text.slice(quote + 1).trimStart().startsWith("<");
  const open = text.indexOf("<", quoted ? quote : 0);
  const address = open < 0 ? "" : text.slice(open + 1, -1);
  if (address === "" || address.includes(">")) return null;
  return { name: (quoted ? text.slice(1, quote) : text.slice(0, open)).trim(), address };
}

function addressOf(entry: string): { readonly address: string; readonly name: string | null } | null {
  const named = namedAddress(entry);
  const raw = (named ? named.address : entry).trim().replace(/^mailto:/i, "");
  if (!raw) return null;
  const name = named?.name || null;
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

const IN_ADDRESS = /[^\s@<>"',;:()[\]]/;
const DOMAIN = /^[^\s@<>"',;:()[\]]+\.[A-Za-z]{2,}/;

/** The addresses in a text: around each "@", so a long text without one takes no longer than any other. */
export function emailsIn(value: string): ReadonlyArray<string> {
  const found = new Set<string>();
  const parts = value.split("@");
  /** Where the last address ended in the part before the "@". */
  let used = 0;
  for (let index = 0; index + 1 < parts.length; index += 1) {
    const before = parts[index]!;
    let from = before.length;
    while (from > used && IN_ADDRESS.test(before[from - 1]!)) from -= 1;
    const domain = from < before.length ? DOMAIN.exec(parts[index + 1]!)?.[0] : undefined;
    used = domain?.length ?? 0;
    if (domain !== undefined) found.add(`${before.slice(from)}@${domain}`.toLowerCase());
  }
  return [...found];
}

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
