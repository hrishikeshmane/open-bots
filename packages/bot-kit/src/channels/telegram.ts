/**
 * Telegram (docs/hld/channels.md §2.2, M2): Bot API updates → the same `InboundEnvelope` Slack's
 * events become, and a reply's Markdown → Telegram's HTML. Pure: the gateway child classifies
 * every `getUpdates` result with this before it journals anything.
 *
 * The **closed list**: `TELEGRAM_HANDLED` names the only update type that can become owner text,
 * `message.private` (a message in a private chat from a person, with text, a caption or a file).
 * Every other type (`edited_message`, `callback_query`, `message_reaction`, `inline_query`,
 * `my_chat_member`, a group or channel message, …) is `ignored`: its offset moves on, it is
 * counted, never read. The table test (telegram.test.ts) fails a new handler until it is listed.
 *
 * Who it is: `teamId` is the BOT's numeric id (from `getMe`; the pairing is bound to it, so a code
 * sent to another bot never counts), `userId` the sender's `from.id`, `channel` the private chat's
 * id (the same number in a private chat). Telegram never sends a bot its own messages, so there is
 * no echo here: two pollers on one token get a 409 instead (§3.3).
 *
 * Forwarded text (`forward_origin`, the legacy `forward_from*`) and a reply's `quote` are someone
 * else's words: `quoted[]` with `from: null` (no name is passed on). Dedup is `update_id` (the
 * event id) and `telegram:<bot id>:<chat>:<message_id>` (the key).
 */
import type { InboundEnvelope, InboundFile, QuotedText } from "./envelope.ts";
import { codeDigits } from "./pairing.ts";
import { isoOf } from "./time.ts";

/** The closed list of Telegram update types that can carry owner text. */
export const TELEGRAM_HANDLED: ReadonlyArray<string> = Object.freeze(["message.private"]);

/** Every update field a Bot API update may carry besides `update_id` (Bot API 7–8). */
const UPDATE_FIELDS = [
  "message",
  "edited_message",
  "channel_post",
  "edited_channel_post",
  "business_connection",
  "business_message",
  "edited_business_message",
  "deleted_business_messages",
  "message_reaction",
  "message_reaction_count",
  "inline_query",
  "chosen_inline_result",
  "callback_query",
  "shipping_query",
  "pre_checkout_query",
  "purchased_paid_media",
  "poll",
  "poll_answer",
  "my_chat_member",
  "chat_member",
  "chat_join_request",
  "chat_boost",
  "removed_chat_boost",
] as const;

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);
/** A Telegram id (a number, or its digits) as a string, else null. */
const idOf = (value: unknown): string | null => (typeof value === "number" && Number.isSafeInteger(value) ? String(value) : typeof value === "string" && /^-?\d{1,20}$/u.test(value) ? value : null);

export type TelegramClassification = { readonly kind: "message"; readonly envelope: InboundEnvelope } | { readonly kind: "ignored"; readonly eventType: string };

/** The update's id, or null when it has none. */
export function telegramUpdateId(update: unknown): number | null {
  return isObject(update) && typeof update["update_id"] === "number" && Number.isSafeInteger(update["update_id"]) ? update["update_id"] : null;
}

/**
 * The name of what an update is: `message.<chat type>` (`message.private`, `message.group`,
 * `message.supergroup`, `message.channel`), or the update's field (`edited_message`,
 * `callback_query`, …). Never throws.
 */
export function telegramUpdateType(update: unknown): string {
  if (!isObject(update)) return "unknown";
  const field = UPDATE_FIELDS.find((name) => update[name] !== undefined) ?? Object.keys(update).find((name) => name !== "update_id");
  if (field === undefined) return "unknown";
  if (field !== "message") return field;
  const message = update["message"];
  const chatType = isObject(message) && isObject(message["chat"]) ? str(message["chat"]["type"]) : null;
  return chatType === null ? "message" : `message.${chatType}`;
}

/** The files a message carries (the largest photo size; documents, audio, video, voice, animation). */
function filesOf(message: Json): Array<InboundFile> {
  const out: Array<InboundFile> = [];
  const add = (file: unknown, fallbackName: string, fallbackMime: string) => {
    if (!isObject(file)) return;
    const id = str(file["file_id"]);
    if (id === null) return;
    const unique = str(file["file_unique_id"]) ?? id.slice(-12);
    out.push({
      id,
      name: str(file["file_name"]) ?? `${fallbackName}-${unique}`,
      size: typeof file["file_size"] === "number" && Number.isFinite(file["file_size"]) ? file["file_size"] : 0,
      mime: str(file["mime_type"]) ?? fallbackMime,
    });
  };
  if (Array.isArray(message["photo"]) && message["photo"].length > 0) {
    // Telegram lists a photo's sizes smallest first.
    const largest = message["photo"].filter(isObject).at(-1);
    if (largest !== undefined) add(largest, "photo", "image/jpeg");
    const last = out.at(-1);
    if (last !== undefined && !/\.[a-z0-9]{2,4}$/iu.test(last.name)) out[out.length - 1] = { ...last, name: `${last.name}.jpg` };
  }
  add(message["document"], "document", "application/octet-stream");
  add(message["audio"], "audio", "audio/mpeg");
  add(message["video"], "video", "video/mp4");
  add(message["voice"], "voice.ogg", "audio/ogg");
  add(message["video_note"], "video-note.mp4", "video/mp4");
  add(message["animation"], "animation.mp4", "video/mp4");
  return out;
}

const isForward = (message: Json) => message["forward_origin"] !== undefined || message["forward_from"] !== undefined || message["forward_from_chat"] !== undefined || message["forward_sender_name"] !== undefined || message["forward_date"] !== undefined;
/** A message the owner sent through an inline bot (`@somebot …`): that bot wrote the text, so it's someone else's words too (security review M2). */
const viaBot = (message: Json) => message["via_bot"] !== undefined && message["via_bot"] !== null;

/**
 * Classifies one `getUpdates` result. `botId`: the bot's own numeric id (`getMe`), the pairing's
 * and principal's `teamId`. A private message from a person with something in it is `message`;
 * everything else is `ignored` with its type (a bot's message is `bot_message`, an empty one
 * `message.private.empty`).
 */
export function telegramEnvelope(update: unknown, { botId }: { readonly botId: string | null }): TelegramClassification {
  const eventType = telegramUpdateType(update);
  if (!TELEGRAM_HANDLED.includes(eventType) || !isObject(update) || botId === null) return { kind: "ignored", eventType };
  const message = update["message"];
  if (!isObject(message) || !isObject(message["chat"]) || !isObject(message["from"])) return { kind: "ignored", eventType };
  const from = message["from"];
  if (from["is_bot"] === true) return { kind: "ignored", eventType: "bot_message" };
  const userId = idOf(from["id"]);
  const channel = idOf(message["chat"]["id"]);
  const messageId = idOf(message["message_id"]);
  const date = typeof message["date"] === "number" && Number.isFinite(message["date"]) ? message["date"] : null;
  const updateId = telegramUpdateId(update);
  if (userId === null || channel === null || messageId === null || date === null || updateId === null) return { kind: "ignored", eventType };
  const words = typeof message["text"] === "string" ? message["text"] : typeof message["caption"] === "string" ? message["caption"] : "";
  const quoted: Array<QuotedText> = [];
  let text = words;
  if (isForward(message) || viaBot(message)) {
    // A forward (or an inline bot's result) is someone else's message: all of it is quoted, none of it is the owner's.
    if (words.trim() !== "") quoted.push({ from: null, text: words });
    text = "";
  }
  const quote = message["quote"];
  if (isObject(quote) && typeof quote["text"] === "string" && quote["text"].trim() !== "") quoted.push({ from: null, text: quote["text"] });
  const files = filesOf(message);
  if (text.trim() === "" && quoted.length === 0 && files.length === 0) return { kind: "ignored", eventType: "message.private.empty" };
  return {
    kind: "message",
    envelope: {
      surface: "telegram",
      eventKey: telegramDedupKey({ botId, chat: channel, messageId }),
      eventId: `telegram:update:${updateId}`,
      principalKey: `telegram:${botId}:${userId}`,
      teamId: botId,
      userId,
      convKey: `telegram:${channel}`,
      channel,
      ts: messageId,
      text,
      files,
      quoted,
      at: isoOf(date * 1000),
    },
  };
}

/**
 * `telegram:<bot id>:<chat>:<message_id>`: the dedup key and the base of the host's message ids. The
 * bot's id is in it because a new bot's message ids start again at 1 in the same private chat (the
 * chat id is the owner's own id): without it a reconnect with a new bot would reuse an old delivery's id.
 */
export const telegramDedupKey = (at: { readonly botId: string; readonly chat: string; readonly messageId: string }) => `telegram:${at.botId}:${at.chat}:${at.messageId}`;

/** `@username` of a message's sender (what the confirm card shows beside the numeric id), or null. */
export function telegramSenderName(update: unknown): string | null {
  const message = isObject(update) && isObject(update["message"]) ? update["message"] : null;
  const from = message !== null && isObject(message["from"]) ? message["from"] : null;
  const username = from === null ? null : str(from["username"]);
  return username !== null && /^[A-Za-z0-9_]{3,64}$/u.test(username) ? `@${username}` : null;
}

/** `/start` (bare, or with the deep link's payload, or `/start@thebot`): `{ payload }`, else null. */
export function startCommand(text: string): { readonly payload: string } | null {
  const match = /^\s*\/start(?:@[A-Za-z0-9_]{3,64})?(?:\s+(.*))?$/su.exec(text);
  return match === null ? null : { payload: (match[1] ?? "").trim() };
}

/**
 * The pairing code a Telegram message carries: the six digits alone, or `/start <code>` (what the
 * connect sheet's `t.me/<bot>?start=<code>` link sends), else null.
 */
export function telegramCodeDigits(text: string): string | null {
  const start = startCommand(text);
  return codeDigits(start === null ? text : start.payload);
}

/** `t.me/<bot>?start=<code>`: one tap in Telegram sends `/start <code>`. Null for a bad username or code. */
export function telegramStartLink(username: string | null, code: string | null = null): string | null {
  const name = String(username ?? "").replace(/^@/u, "");
  if (!/^[A-Za-z0-9_]{5,32}$/u.test(name)) return null;
  return code !== null && /^\d{6}$/u.test(code) ? `https://t.me/${name}?start=${code}` : `https://t.me/${name}`;
}

// ---- out: Markdown → Telegram HTML -------------------------------------------------------------

/** Telegram's own limit on a message's text (after its HTML is parsed). */
export const TELEGRAM_TEXT_MAX = 4096;

/** `&`, `<`, `>` and `"` as Telegram's HTML takes them (the only entities it knows). */
export const escapeTelegramHtml = (text: string): string => text.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;").replace(/"/gu, "&quot;");

const HOLE_OPEN = "\uE000";
const HOLE_CLOSE = "\uE001";

/**
 * A reply's Markdown (bot-kit `renderReply`'s text, OpenBots' own lines) as Telegram HTML, safe:
 * everything is escaped first, then only these become tags: fenced code (`<pre><code>`), inline
 * code, `**bold**`/`__bold__`, `*italic*`/`_italic_`, `~~strike~~`, `# headings` (bold), `> quotes`
 * (`<blockquote>`) and `[label](https://…)` / `mailto:` links (any other link keeps its label only).
 * Every tag it writes is closed where it opens; a reply Telegram still can't parse is sent as plain
 * text by the gateway (`telegramPlain`).
 */
export function telegramHtml(markdown: string): string {
  const holes: Array<string> = [];
  const hole = (html: string) => `${HOLE_OPEN}${holes.push(html) - 1}${HOLE_CLOSE}`;
  let text = markdown.replace(/[\uE000\uE001]/gu, "");
  // Fenced code first: nothing inside is formatting.
  text = text.replace(/^ {0,3}(`{3,}|~{3,})[ \t]*([A-Za-z0-9_+-]{0,32})[^\n]*\n([\s\S]*?)\n {0,3}\1[`~]*[ \t]*$/gmu, (_all, _fence: string, lang: string, body: string) => hole(lang ? `<pre><code class="language-${lang}">${escapeTelegramHtml(body)}</code></pre>` : `<pre>${escapeTelegramHtml(body)}</pre>`));
  text = text.replace(/`([^`\n]+)`/gu, (_all, code: string) => hole(`<code>${escapeTelegramHtml(code)}</code>`));
  // Links before escaping (their URL is checked raw), their label formatted with the rest.
  text = text.replace(/\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"]*")?\)/gu, (_all, label: string, url: string) => {
    if (!/^(https?:\/\/|mailto:)/iu.test(url)) return label;
    return `${hole(`<a href="${escapeTelegramHtml(url)}">`)}${label}${hole("</a>")}`;
  });
  text = escapeTelegramHtml(text);
  const inline = (line: string) =>
    line
      .replace(/\*\*(?=\S)([^*\n]*?\S)\*\*/gu, "<b>$1</b>")
      .replace(/(?<![\w_])__(?=\S)([^_\n]*?\S)__(?![\w_])/gu, "<b>$1</b>")
      .replace(/(?<![\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*])/gu, "<i>$1</i>")
      .replace(/(?<![\w_])_(?=[^\s_])([^_\n]*?[^\s_])_(?![\w_])/gu, "<i>$1</i>")
      .replace(/~~(?=\S)([^~\n]*?\S)~~/gu, "<s>$1</s>");
  const lines = text.split("\n");
  const out: Array<string> = [];
  let quote: Array<string> = [];
  const flushQuote = () => {
    if (quote.length > 0) out.push(`<blockquote>${quote.join("\n")}</blockquote>`);
    quote = [];
  };
  for (const line of lines) {
    const quoted = /^ {0,3}&gt; ?(.*)$/u.exec(line);
    if (quoted) {
      quote.push(inline(quoted[1]!));
      continue;
    }
    flushQuote();
    const heading = /^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/u.exec(line);
    if (heading) out.push(`<b>${inline(heading[1]!)}</b>`);
    else out.push(inline(line.replace(/^(\s*)[-*+]\s+/u, "$1• ")));
  }
  flushQuote();
  return out.join("\n").replace(new RegExp(`${HOLE_OPEN}(\\d+)${HOLE_CLOSE}`, "gu"), (_all, index: string) => holes[Number(index)] ?? "");
}

/** Telegram HTML back to plain text (the gateway's fallback when Telegram refuses the HTML). */
export function telegramPlain(html: string): string {
  return html
    .replace(/<a href="([^"]*)">([\s\S]*?)<\/a>/gu, (_all, href: string, label: string) => (label === href ? label : `${label} (${href})`))
    .replace(/<\/?(?:b|i|u|s|code|pre|blockquote|tg-spoiler)(?:\s[^>]*)?>/gu, "")
    .replace(/&quot;/gu, '"')
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&amp;/gu, "&");
}

/** One line OpenBots posts itself, as the Telegram gateway sends it. */
export const telegramLine = (text: string): { readonly html: string } => ({ html: telegramHtml(text) });

/** A rendered reply (`renderReply`) as the Telegram gateway sends it: the reply, then the AI-generated line in italics. */
export function telegramReply(rendered: { readonly text: string; readonly disclaimer: string | null }): { readonly html: string } {
  const body = telegramHtml(rendered.text);
  return { html: rendered.disclaimer === null ? body : `${body}\n\n<i>${escapeTelegramHtml(rendered.disclaimer)}</i>` };
}

/** What's left to do at Telegram after a Disconnect (a bot token can't be revoked through the API). */
export const TELEGRAM_REVOKE_STEPS: ReadonlyArray<string> = ["Telegram: open @BotFather › /revoke › choose this bot, so the old token stops working.", "Or /deletebot there if you don't want the bot any more."];

/** BotFather's steps, for the connect sheet and the guide. */
export const BOTFATHER_STEPS: ReadonlyArray<string> = [
  "In Telegram, open @BotFather and send /newbot.",
  "Give it a name (what you'll see in the chat) and a username ending in “bot”.",
  "BotFather answers with a token like 123456789:AA…: copy it.",
];
