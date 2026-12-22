// A stub Telegram Bot API for the Telegram gateway's tests and e2es (docs/hld/channels.md §7):
// `/bot<token>/<method>` and `/file/bot<token>/<path>` on one loopback port. Its URL reaches the
// gateway only through gateway.json `telegramApi` (a dev test config: OPEN_BOTS_DEV_TELEGRAM_TEST_SERVICE
// for a dev launcher); nothing here talks to the network.
//
//   const tg = await startTelegramStub({ botToken, username, name?, holdMs? })
//   tg.url                                http://127.0.0.1:<port>
//   tg.message({ from, text?, chat?, chatType?, caption?, document?, photo?, forward?, quote?, date?, isBot?, username? })
//                                         a `message` update (from: a user id; private chat by default); returns it
//   tg.update(raw)                        any update (update_id added); returns it
//   tg.conflict(times)                    the next `times` getUpdates answer 409 Conflict (another poller)
//   tg.rateLimit(method, retryAfterS, times)   the next `times` calls of `method` answer 429 with retry_after
//   tg.refuseHtml(times)                  the next `times` HTML sendMessages answer 400 "can't parse entities"
//   tg.addFile({ name, content, mime? })  a file getFile knows: `{ file_id, file_unique_id, file_size, file_name, mime_type }`
//   tg.calls / sent / actions / documents / polls / webhookDeletes
//   tg.confirmed                          the highest offset a getUpdates confirmed (updates below it are gone)
//   await tg.waitFor(predicate, timeoutMs); await tg.close()
//
// Like Telegram: updates are kept until a getUpdates with a higher offset confirms them; a long
// poll is held until an update arrives or `min(timeout, holdMs)` passes; a second getUpdates while
// one is held ends the held one with 409 ("terminated by other getUpdates request"); a request
// with another token answers 401; HTML that isn't Telegram's (unknown or unbalanced tags, an
// unknown entity) answers 400 "can't parse entities".
import * as crypto from "node:crypto";
import * as http from "node:http";

const ALLOWED_TAGS = new Set(["b", "strong", "i", "em", "u", "ins", "s", "strike", "del", "code", "pre", "a", "blockquote", "tg-spoiler", "span"]);

/** Whether Telegram's HTML parse mode would take `text` (tags balanced and known, entities known). */
export function telegramHtmlOk(text) {
  const stack = [];
  for (const match of String(text).matchAll(/<(\/?)([a-z-]+)((?:\s[^<>]*)?)>|<|&(#\d+|#x[0-9a-f]+|[a-z]+);|&/gi)) {
    if (match[0] === "<" || match[0] === "&") return false;
    if (match[4] !== undefined) {
      if (!/^(lt|gt|amp|quot|#\d+|#x[0-9a-f]+)$/i.test(match[4])) return false;
      continue;
    }
    const [, close, tag] = match;
    if (!ALLOWED_TAGS.has(tag.toLowerCase())) return false;
    if (close) {
      if (stack.pop() !== tag.toLowerCase()) return false;
    } else stack.push(tag.toLowerCase());
  }
  return stack.length === 0;
}

function multipartFields(raw, contentType) {
  const boundary = /boundary=([^;]+)/.exec(contentType)?.[1];
  const fields = {};
  if (!boundary) return fields;
  for (const part of raw.toString("latin1").split(`--${boundary}`)) {
    const split = part.indexOf("\r\n\r\n");
    if (split === -1) continue;
    const head = part.slice(0, split);
    const name = /name="([^"]+)"/.exec(head)?.[1];
    if (!name) continue;
    const body = part.slice(split + 4).replace(/\r\n$/, "");
    const filename = /filename="([^"]*)"/.exec(head)?.[1];
    fields[name] = filename === undefined ? Buffer.from(body, "latin1").toString("utf8") : { filename, bytes: Buffer.from(body, "latin1") };
  }
  return fields;
}

export async function startTelegramStub({ botToken, username = "openbots_test_bot", name = "Test Bot", holdMs = 1500 } = {}) {
  if (typeof botToken !== "string" || !/^\d+:/.test(botToken)) throw new Error("the stub needs a bot token like 123:ABC…");
  const botId = Number(botToken.split(":")[0]);
  const updates = [];
  let nextUpdateId = 100_000 + Math.floor(Math.random() * 1000);
  let nextMessageId = 1;
  let confirmed = 0;
  let conflicts = 0;
  let refuseHtml = 0;
  const limits = new Map();
  const files = new Map();
  const calls = [];
  const sent = [];
  const actions = [];
  const documents = [];
  const polls = [];
  let webhookDeletes = 0;
  /** The held long poll: `{ finish(updates | "conflict") }`, or null. */
  let held = null;
  const waiters = new Set();
  const changed = () => {
    for (const waiter of [...waiters]) waiter();
  };

  function push(update) {
    const full = { update_id: nextUpdateId++, ...update };
    updates.push(full);
    if (held) held.finish(null);
    changed();
    return full;
  }

  const answer = (response, status, body) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };
  const ok = (response, result) => answer(response, 200, { ok: true, result });
  const fail = (response, code, description, parameters) => answer(response, code, { ok: false, error_code: code, description, ...(parameters ? { parameters } : {}) });

  async function getUpdates(params, response) {
    const offset = Number(params.offset ?? 0);
    if (offset > confirmed) confirmed = offset;
    // Confirmed updates are gone, as at Telegram.
    for (let index = updates.length - 1; index >= 0; index -= 1) if (updates[index].update_id < confirmed) updates.splice(index, 1);
    polls.push({ offset, timeout: Number(params.timeout ?? 0), at: Date.now() });
    changed();
    if (conflicts > 0) {
      conflicts -= 1;
      return fail(response, 409, "Conflict: terminated by other getUpdates request; make sure that only one bot instance is running");
    }
    // A newer poll ends the held one with 409, like Telegram.
    if (held) held.finish("conflict");
    const ready = () => updates.filter((update) => update.update_id >= offset).slice(0, Number(params.limit ?? 100));
    let list = ready();
    const wait = Math.min(Number(params.timeout ?? 0) * 1000, holdMs);
    if (list.length === 0 && wait > 0) {
      const outcome = await new Promise((resolve) => {
        const timer = setTimeout(() => finish(null), wait);
        const me = {
          finish(value) {
            finish(value);
          },
        };
        function finish(value) {
          clearTimeout(timer);
          if (held === me) held = null;
          resolve(value);
        }
        held = me;
        response.on("close", () => finish(null));
      });
      if (outcome === "conflict") return fail(response, 409, "Conflict: terminated by other getUpdates request; make sure that only one bot instance is running");
      list = ready();
    }
    ok(response, list);
  }

  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", async () => {
      const raw = Buffer.concat(chunks);
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const file = /^\/file\/bot([^/]+)\/(.+)$/.exec(url.pathname);
      if (file) {
        if (file[1] !== botToken) return fail(response, 401, "Unauthorized");
        const entry = [...files.values()].find((candidate) => candidate.file_path === file[2]);
        if (!entry) return fail(response, 404, "Not Found");
        response.writeHead(200, { "content-type": entry.mime_type ?? "application/octet-stream", "content-length": entry.bytes.length });
        return response.end(entry.bytes);
      }
      const match = /^\/bot([^/]+)\/([A-Za-z]+)$/.exec(url.pathname);
      if (!match) return fail(response, 404, "Not Found");
      if (match[1] !== botToken) return fail(response, 401, "Unauthorized");
      const method = match[2];
      const type = String(request.headers["content-type"] ?? "");
      let params = {};
      if (type.includes("multipart/form-data")) params = multipartFields(raw, type);
      else if (raw.length > 0) {
        try {
          params = JSON.parse(raw.toString("utf8"));
        } catch {
          return fail(response, 400, "Bad Request: invalid JSON");
        }
      }
      calls.push({ method, params: method === "sendDocument" ? { ...params, document: params.document ? { filename: params.document.filename, size: params.document.bytes.length } : null } : params, at: Date.now() });
      changed();
      const limit = limits.get(method);
      if (limit && limit.times > 0) {
        limit.times -= 1;
        return fail(response, 429, `Too Many Requests: retry after ${limit.retryAfterS}`, { retry_after: limit.retryAfterS });
      }
      switch (method) {
        case "getMe":
          return ok(response, { id: botId, is_bot: true, first_name: name, username, can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false });
        case "deleteWebhook":
          webhookDeletes += 1;
          return ok(response, true);
        case "getUpdates":
          return getUpdates(params, response);
        case "sendMessage": {
          if (params.parse_mode === "HTML" && (refuseHtml > 0 || !telegramHtmlOk(params.text))) {
            if (refuseHtml > 0) refuseHtml -= 1;
            return fail(response, 400, "Bad Request: can't parse entities: unsupported start tag at byte offset 0");
          }
          if (typeof params.text !== "string" || params.text.length === 0) return fail(response, 400, "Bad Request: message text is empty");
          const message = { message_id: nextMessageId++, date: Math.floor(Date.now() / 1000), chat: { id: Number(params.chat_id), type: "private" }, text: params.text };
          sent.push({ chatId: String(params.chat_id), text: params.text, parseMode: params.parse_mode ?? null, messageId: message.message_id, at: Date.now() });
          changed();
          return ok(response, message);
        }
        case "sendChatAction":
          actions.push({ chatId: String(params.chat_id), action: params.action, at: Date.now() });
          changed();
          return ok(response, true);
        case "getFile": {
          const entry = files.get(params.file_id);
          if (!entry) return fail(response, 400, "Bad Request: invalid file_id");
          if (entry.file_size > 20 * 1024 * 1024) return fail(response, 400, "Bad Request: file is too big");
          return ok(response, { file_id: entry.file_id, file_unique_id: entry.file_unique_id, file_size: entry.file_size, file_path: entry.file_path });
        }
        case "sendDocument": {
          const document = params.document;
          if (!document?.bytes) return fail(response, 400, "Bad Request: there is no document in the request");
          documents.push({ chatId: String(params.chat_id), filename: document.filename, bytes: document.bytes, caption: params.caption ?? null, at: Date.now() });
          changed();
          return ok(response, { message_id: nextMessageId++, date: Math.floor(Date.now() / 1000), chat: { id: Number(params.chat_id), type: "private" }, document: { file_id: `doc${documents.length}`, file_name: document.filename } });
        }
        default:
          return fail(response, 404, "Not Found: method not found");
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;

  return {
    url: `http://127.0.0.1:${port}`,
    botId: String(botId),
    username,
    message({ from, text, chat, chatType = "private", caption, document, photo, forward, quote, date, isBot = false, username: senderName } = {}) {
      const chatId = chat ?? from;
      return push({
        message: {
          message_id: nextMessageId++,
          date: date ?? Math.floor(Date.now() / 1000),
          chat: { id: Number(chatId), type: chatType },
          from: { id: Number(from), is_bot: isBot, first_name: "Person", ...(senderName ? { username: senderName } : {}) },
          ...(text !== undefined ? { text } : {}),
          ...(caption !== undefined ? { caption } : {}),
          ...(document ? { document } : {}),
          ...(photo ? { photo } : {}),
          ...(forward ? { forward_origin: { type: "hidden_user", date: Math.floor(Date.now() / 1000) - 60, sender_user_name: "Someone" } } : {}),
          ...(quote ? { quote: { text: quote, position: 0 } } : {}),
        },
      });
    },
    update: (raw) => push(raw),
    conflict(times = 1) {
      conflicts += times;
    },
    rateLimit(method, retryAfterS, times = 1) {
      limits.set(method, { retryAfterS, times });
    },
    refuseHtml(times = 1) {
      refuseHtml += times;
    },
    /** @param {{ name: string, content: string | Buffer, mime?: string, size?: number }} file `size`: what the stub claims, when not the real one */
    addFile({ name: fileName, content, mime = "application/octet-stream", size }) {
      const bytes = Buffer.isBuffer(content) ? content : Buffer.from(String(content));
      const id = `F${crypto.randomBytes(6).toString("hex")}`;
      const entry = { file_id: id, file_unique_id: id.slice(1, 9), file_size: size ?? bytes.length, file_name: fileName, mime_type: mime, file_path: `documents/file_${files.size + 1}${/\.[a-z0-9]+$/i.exec(fileName)?.[0] ?? ""}`, bytes };
      files.set(id, entry);
      return { file_id: entry.file_id, file_unique_id: entry.file_unique_id, file_size: entry.file_size, file_name: fileName, mime_type: mime };
    },
    calls,
    sent,
    actions,
    documents,
    polls,
    get webhookDeletes() {
      return webhookDeletes;
    },
    get confirmed() {
      return confirmed;
    },
    get pending() {
      return updates.length;
    },
    waitFor(predicate, timeoutMs = 10_000) {
      return new Promise((resolve, reject) => {
        const check = () => {
          let value;
          try {
            value = predicate();
          } catch {
            value = false;
          }
          if (value) {
            waiters.delete(check);
            clearTimeout(timer);
            resolve(value);
          }
        };
        const timer = setTimeout(() => {
          waiters.delete(check);
          reject(new Error("the stub Telegram didn't see it in time"));
        }, timeoutMs);
        waiters.add(check);
        check();
      });
    },
    async close() {
      held?.finish(null);
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
