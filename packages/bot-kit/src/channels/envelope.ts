/**
 * Platform events → the one shape the channels host reads (docs/hld/channels.md §3.1, §4.1
 * layer 1). The gateway child classifies every Socket Mode envelope with this before it journals
 * anything; the host and bot-web read the same `InboundEnvelope`.
 *
 * The **closed list**: `SLACK_HANDLED` names the only event type that can become owner text
 * (`message.im`: a plain DM, or one with files). Every other type (`app_mention`,
 * `message.channels`, `reaction_added`, `block_actions`, `view_submission`, `slash_commands`,
 * `message_changed`, …) is `ignored`: acked, counted, never read. `slackEventType` names each one,
 * so the table test (envelope.test.ts) fails a new handler until it is listed there too.
 *
 * The gateway's own posts come back as message events from the app's bot user (`echo`): never
 * text, only their `block_id`s (the two-gateway nonce detector, §3.3). Only OUR bot's posts are
 * echoes (`user` is our bot user, or `bot_id` is our bot id from auth.test); any other bot's
 * message (`bot_id` / `bot_profile` / `bot_message` from someone else) is `ignored` as
 * `bot_message`, so a foreign app can never feed the nonce detector. The gateway also requires an
 * echo to be in the paired DM.
 *
 * Quoted text (a shared or forwarded message, `attachments[]` with `is_share`/`from_url`/
 * `original_url`, and their `message_blocks`) becomes `quoted[]` with `from: null`: the design
 * never resolves a display name (no `users:read`). Pure: no node imports.
 */
import { isoOf } from "./time.ts";

export type ChannelSurface = "slack" | "telegram";

export interface InboundFile {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly mime: string;
  /** Where Slack serves it (`url_private_download`), for the gateway's download only. */
  readonly url?: string;
  /** The gateway's downloaded copy (relative to the channels dir: `incoming/<dir>/<file>`). */
  readonly path?: string;
  /** Why there is no copy: too_large | unavailable | download_failed. */
  readonly error?: string;
}

export interface QuotedText {
  /** Always null on Slack: no name is ever resolved. */
  readonly from: string | null;
  readonly text: string;
}

export interface InboundEnvelope {
  readonly surface: ChannelSurface;
  /** `slack:<channel>:<ts>` (Telegram: `telegram:<chat>:<message_id>`): the dedup key and the base of the host's message ids. */
  readonly eventKey: string;
  readonly eventId: string | null;
  /** `slack:<teamId>:<userId>` */
  readonly principalKey: string;
  /**
   * The sender's workspace. There is deliberately no organization here: a payload's `enterprise_id`
   * is the INSTALLATION's (a Slack Connect DM from another workspace carries ours), so the gateway
   * asks Slack for the sender's own, and only on an org-wide install (gateway.mjs `senderOrg`).
   */
  readonly teamId: string;
  readonly userId: string;
  /** `slack:<channel>` */
  readonly convKey: string;
  readonly channel: string;
  readonly ts: string;
  readonly text: string;
  readonly files: ReadonlyArray<InboundFile>;
  readonly quoted: ReadonlyArray<QuotedText>;
  /** ISO time from `ts`. */
  readonly at: string;
}

export interface ChannelPrincipal {
  readonly surface: ChannelSurface;
  readonly kind: "owner";
  readonly teamId: string;
  readonly userId: string;
  readonly convId: string;
  readonly pairedAt?: string;
}

export type SlackClassification =
  | { readonly kind: "message"; readonly envelope: InboundEnvelope }
  | { readonly kind: "echo"; readonly blockIds: ReadonlyArray<string>; readonly channel: string | null; readonly ts: string | null }
  | { readonly kind: "ignored"; readonly eventType: string };

/** The closed list of Slack event types that can carry owner text. */
export const SLACK_HANDLED: ReadonlyArray<string> = Object.freeze(["message.im"]);

/** Message subtypes that are still a person's plain message (anything else is its own type). */
const PLAIN_SUBTYPES = new Set(["file_share"]);

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);

/** `message.<channel_type>` for a message event, its subtype's name when it has one other than file_share. */
function messageType(event: Json): string {
  const subtype = str(event["subtype"]);
  if (subtype !== null && !PLAIN_SUBTYPES.has(subtype)) return subtype;
  const kind = str(event["channel_type"]);
  if (kind === "im") return "message.im";
  if (kind === "channel") return "message.channels";
  if (kind === "group") return "message.groups";
  if (kind === "mpim") return "message.mpim";
  if (kind === "app_home") return "message.app_home";
  // Without channel_type (some history pages): a D… channel is a DM.
  const channel = str(event["channel"]);
  if (channel !== null && channel.startsWith("D")) return "message.im";
  return "message";
}

/**
 * The name of what an envelope's payload is: an Events API type (`message.im`, `app_mention`,
 * `reaction_added`, `message_changed`, …), an interactive payload type (`block_actions`,
 * `view_submission`, `shortcut`, …) or `slash_commands`. Never throws.
 */
export function slackEventType(payload: unknown): string {
  if (!isObject(payload)) return "unknown";
  if (str(payload["command"]) !== null) return "slash_commands";
  const type = str(payload["type"]);
  if (type === "event_callback") {
    const event = payload["event"];
    if (!isObject(event)) return "unknown";
    const eventType = str(event["type"]);
    if (eventType === null) return "unknown";
    return eventType === "message" ? messageType(event) : eventType;
  }
  return type ?? "unknown";
}

/** ISO time for a Slack ts ("1729600443.000200"). */
export function tsToIso(ts: string): string {
  const [seconds = "0", fraction = "0"] = ts.split(".");
  const ms = Number(seconds) * 1000 + Math.floor(Number(`0.${fraction}`) * 1000);
  return isoOf(Number.isFinite(ms) ? ms : 0);
}

/** Every text element in rich-text / section blocks, joined (a forwarded message's `message_blocks`). */
function blocksText(blocks: unknown, depth = 0): string {
  if (depth > 8 || !Array.isArray(blocks)) return "";
  const out: Array<string> = [];
  for (const block of blocks) {
    if (!isObject(block)) continue;
    if (typeof block["text"] === "string") out.push(block["text"]);
    else if (isObject(block["text"]) && typeof block["text"]["text"] === "string") out.push(block["text"]["text"]);
    if (block["type"] === "link" && typeof block["url"] === "string" && typeof block["text"] !== "string") out.push(block["url"]);
    if (Array.isArray(block["elements"])) out.push(blocksText(block["elements"], depth + 1));
    if (isObject(block["message"]) && Array.isArray(block["message"]["blocks"])) out.push(blocksText(block["message"]["blocks"], depth + 1));
  }
  return out.filter((part) => part !== "").join("");
}

function quotedOf(event: Json): Array<QuotedText> {
  const quoted: Array<QuotedText> = [];
  const attachments = Array.isArray(event["attachments"]) ? event["attachments"] : [];
  for (const attachment of attachments) {
    if (!isObject(attachment)) continue;
    const shared = attachment["is_share"] === true || str(attachment["from_url"]) !== null || str(attachment["original_url"]) !== null;
    const blocks = attachment["message_blocks"];
    if (!shared && !Array.isArray(blocks)) continue;
    const fromBlocks = Array.isArray(blocks) ? blocks.map((item) => blocksText(isObject(item) && isObject(item["message"]) ? item["message"]["blocks"] : [item])).filter((text) => text !== "").join("\n") : "";
    const text = str(attachment["text"]) ?? (fromBlocks !== "" ? fromBlocks : null) ?? str(attachment["fallback"]) ?? str(attachment["pretext"]) ?? "";
    if (text.trim() !== "") quoted.push({ from: null, text });
  }
  return quoted;
}

function filesOf(event: Json): Array<InboundFile> {
  const files = Array.isArray(event["files"]) ? event["files"] : [];
  const out: Array<InboundFile> = [];
  for (const file of files) {
    if (!isObject(file)) continue;
    const id = str(file["id"]);
    if (id === null) continue;
    const url = str(file["url_private_download"]) ?? str(file["url_private"]);
    const unavailable = file["mode"] === "tombstone" || file["file_access"] === "check_file_info" || url === null;
    out.push({
      id,
      name: str(file["name"]) ?? str(file["title"]) ?? id,
      size: typeof file["size"] === "number" && Number.isFinite(file["size"]) ? file["size"] : 0,
      mime: str(file["mimetype"]) ?? "application/octet-stream",
      ...(unavailable ? { error: "unavailable" } : { url: url ?? "" }),
    });
  }
  return out;
}

/** The `block_id`s of a message's blocks (an echo's nonce tags). */
function blockIdsOf(event: Json): Array<string> {
  const blocks = Array.isArray(event["blocks"]) ? event["blocks"] : [];
  return blocks.flatMap((block) => (isObject(block) && typeof block["block_id"] === "string" ? [block["block_id"]] : []));
}

/**
 * Whether a message event is our own bot's post: `user` is our bot user (and its `bot_id`, when
 * both are known, is ours too), or its `bot_id` is our bot id.
 */
function isOwnPost(event: Json, botUserId: string | null, botId: string | null): boolean {
  const eventBotId = str(event["bot_id"]);
  if (botUserId !== null && event["user"] === botUserId) return botId === null || eventBotId === null || eventBotId === botId;
  return botId !== null && eventBotId === botId;
}

/**
 * Classifies an Events API payload (an `events_api` envelope's `payload`; an interactive or
 * slash-command payload too). `botUserId` / `botId`: the app's bot user and bot id (auth.test),
 * whose posts are echoes; any other bot's message is `ignored` (`bot_message`).
 */
export function slackEnvelope(payload: unknown, { botUserId, botId = null }: { readonly botUserId: string | null; readonly botId?: string | null }): SlackClassification {
  const eventType = slackEventType(payload);
  const event = isObject(payload) && isObject(payload["event"]) ? payload["event"] : null;
  if (event !== null && event["type"] === "message") {
    if (isOwnPost(event, botUserId, botId)) return { kind: "echo", blockIds: blockIdsOf(event), channel: str(event["channel"]), ts: str(event["ts"]) };
    const fromBot = str(event["bot_id"]) !== null || isObject(event["bot_profile"]) || event["subtype"] === "bot_message";
    if (fromBot) return { kind: "ignored", eventType: "bot_message" };
  }
  if (!SLACK_HANDLED.includes(eventType) || event === null || !isObject(payload)) return { kind: "ignored", eventType };
  const channel = str(event["channel"]);
  const ts = str(event["ts"]);
  const userId = str(event["user"]);
  const teamId = str(event["team"]) ?? str(event["user_team"]) ?? str(payload["team_id"]);
  if (channel === null || ts === null || userId === null || teamId === null) return { kind: "ignored", eventType };
  return {
    kind: "message",
    envelope: {
      surface: "slack",
      eventKey: dedupKey({ channel, ts }),
      eventId: str(payload["event_id"]),
      principalKey: principalKeyOf({ teamId, userId }),
      teamId,
      userId,
      convKey: `slack:${channel}`,
      channel,
      ts,
      text: typeof event["text"] === "string" ? event["text"] : "",
      files: filesOf(event),
      quoted: quotedOf(event),
      at: tsToIso(ts),
    },
  };
}

/**
 * A message from `conversations.history` (gap-fill) as if it had arrived on the socket: same
 * classification, no event id. `teamId`: the workspace's (history messages may lack `team`).
 */
export function historyEnvelope(message: unknown, { teamId, channel, botUserId = null, botId = null }: { readonly teamId: string; readonly channel: string; readonly botUserId?: string | null; readonly botId?: string | null }): SlackClassification {
  if (!isObject(message)) return { kind: "ignored", eventType: "unknown" };
  const event: Json = { ...message, type: "message", channel, channel_type: "im" };
  return slackEnvelope({ type: "event_callback", team_id: teamId, event_id: null, event }, { botUserId, botId });
}

/** `slack:<teamId>:<userId>` */
export function principalKeyOf(who: { readonly teamId: string; readonly userId: string }): string {
  return `slack:${who.teamId}:${who.userId}`;
}

/** `slack:<channel>:<ts>`: the first dedup key (gap-fill copies have no event id). */
export function dedupKey(at: { readonly channel: string; readonly ts: string }): string {
  return `slack:${at.channel}:${at.ts}`;
}

/**
 * The one gate: the envelope is the paired owner's, in the paired DM. Exact match on team, user
 * and conversation (`teamId` is the event's own `team` when Slack sends one, so a Slack Connect
 * guest with the same user id in another workspace is not the owner); bot and edited messages
 * never reach here (`slackEnvelope` makes them echo/ignored).
 */
export function isOwner(envelope: InboundEnvelope, principal: ChannelPrincipal | null | undefined): boolean {
  if (principal === null || principal === undefined) return false;
  // Telegram's teamId is the bot's own id (the pairing is bound to it), its convId the private chat's.
  return principal.kind === "owner" && principal.surface === envelope.surface && envelope.teamId === principal.teamId && envelope.userId === principal.userId && envelope.channel === principal.convId;
}

