// The channels host's files under <state>/channels/ (host.mjs is their one writer while it runs), named
// here for the modules that read them without the host (held.mjs, statusLine.mjs), and the clean-up a
// deleted Bot's channel chats get (control/server.mjs).
import { readChannelsJson, writeChannelsJson } from "./config.mjs";

/** host.json: named once, in journal.mjs (whose cursor reader reads it too). */
export { HOST_FILE } from "./journal.mjs";
export const OUTBOX_FILE = "outbox.json";
export const CHATS_FILE = "chats.json";
/**
 * The owner's words behind every delivered message id, by chat (`{ chats: { <threadId>: { botId,
 * surface } }, messages: { <messageId>: { threadId, text, at } } }`): what the app's "via Slack"
 * bubbles show. Never pruned with the records and kept through a Disconnect: the chat outlives
 * both, and without it the bubbles would show the raw frame. Newest MAX_WORDS kept.
 */
export const WORDS_FILE = "words.json";
/** The chats.json key of a Bot's chat on a surface: the plain `<surface>` for the first, `<surface>:<botId>` for the router's others. */
export const chatKeyOf = (surface, botId) => `${surface}:${botId}`;

/** Removes a deleted Bot's channel chat binding and the owner's words in its chats; what went: `{ chats, messages }`. */
export function forgetChannelBot(paths, botId) {
  const removed = { chats: 0, messages: 0 };
  const chats = readChannelsJson(paths, [CHATS_FILE]);
  if (chats !== null && typeof chats === "object") {
    const kept = Object.fromEntries(Object.entries(chats).filter(([, chat]) => chat?.botId !== botId));
    removed.chats = Object.keys(chats).length - Object.keys(kept).length;
    if (removed.chats > 0) writeChannelsJson(paths, [CHATS_FILE], kept);
  }
  const words = readChannelsJson(paths, [WORDS_FILE]);
  if (words !== null && typeof words === "object") {
    const gone = new Set(Object.entries(words.chats ?? {}).filter(([, chat]) => chat?.botId === botId).map(([threadId]) => threadId));
    if (gone.size > 0) {
      const messages = Object.fromEntries(Object.entries(words.messages ?? {}).filter(([, entry]) => !gone.has(entry?.threadId)));
      removed.messages = Object.keys(words.messages ?? {}).length - Object.keys(messages).length;
      writeChannelsJson(paths, [WORDS_FILE], { version: 1, chats: Object.fromEntries(Object.entries(words.chats).filter(([threadId]) => !gone.has(threadId))), messages });
    }
  }
  return removed;
}
