// Telegram, the M2 seam (docs/hld/channels.md §2.2, §3.1, §3.3). Nothing runs here in M1; the
// gateway knows only Slack. What M2 adds, in this file, behind the same gateway contract:
//
//   - `deleteWebhook` at start (a webhook and getUpdates exclude each other), then a `getUpdates`
//     long poll (timeout 30) over the channels egress, host-allowlisted to `api.telegram.org`;
//   - the persisted `offset` (cursors.json): an update is journaled and fsync'ed before the
//     offset moves past it (journal first, like Slack's ack); dedup on `update_id`;
//   - one poller per token is Telegram's own rule: a second gets 409 Conflict, and after 3
//     consecutive 409s the gateway stands down (`other: "other-host"`);
//   - the owner by numeric `from.id` in a `private` chat, `/start` then the pairing code;
//     `sendMessage` (escaped HTML), `sendChatAction` typing every ~4.5 s, `getFile` for files in;
//     `retry_after` honoured like Slack's Retry-After.

/** Throws: Telegram is not part of M1. */
export function createTelegramSurface() {
  throw new Error("Telegram arrives in M2");
}
