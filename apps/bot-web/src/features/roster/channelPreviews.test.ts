import { normalizeSlackView, normalizeTelegramView, type ChannelsList } from "@open-bots/bot-kit/control";
import { toRosterRow } from "@open-bots/bot-kit/roster";
import type { ThreadSummary } from "@open-bots/t3-adapter";
import { describe, expect, it } from "vite-plus/test";

import { channelPreviewTargets, newestChannelPreview, withChannelPreview } from "./channelPreviews";
import { toRosterInput } from "./model";

const list = (): ChannelsList => ({
  surfaces: [
    normalizeSlackView({ surface: "slack", chat: { botId: "ana", threadId: "s-ana" }, chats: [{ botId: "ana", threadId: "s-ana" }], counts: { delivered: 3 } }),
    normalizeTelegramView({ surface: "telegram", chats: [{ botId: "ana", threadId: "t-ana" }, { botId: "scout", threadId: "t-scout" }], counts: { delivered: 7 } }),
  ],
  whatsapp: { available: false, reason: "" },
});

describe("a Bot's channel chats in its roster line", () => {
  it("names each (surface, Bot) chat once, read again on the surface's next delivery", () => {
    expect(channelPreviewTargets(list())).toEqual([
      { surface: "slack", botId: "ana", revision: "3" },
      { surface: "telegram", botId: "ana", revision: "7" },
      { surface: "telegram", botId: "scout", revision: "7" },
    ]);
    expect(channelPreviewTargets(null)).toEqual([]);
  });

  it("the newest of the owner's words across surfaces, as theirs", () => {
    const preview = newestChannelPreview([
      [{ messageId: "m1", text: "from slack", at: "2026-10-22T09:00:00.000Z" }],
      [
        { messageId: "m2", text: "from telegram", at: "2026-10-22T10:00:00.000Z" },
        { messageId: "m3", text: "  ", at: "2026-10-22T11:00:00.000Z" },
      ],
    ]);
    expect(preview).toMatchObject({ messageId: "m2", role: "user", text: "from telegram", fromUser: true });
    expect(newestChannelPreview([[], []])).toBeNull();
  });

  it("never says No messages yet for a Bot whose Slack or Telegram chat has messages", () => {
    const homeThread = { id: "home", updatedAt: "2026-10-21T00:00:00.000Z", status: "idle", hasPendingApprovals: false, hasPendingUserInput: false } as unknown as ThreadSummary;
    const record = { slug: "ana", project: null, homeThread, spec: null, state: null };
    const line = (preview: Parameters<typeof toRosterInput>[1]) => toRosterRow(toRosterInput(record, preview)).statusLine;
    const channel = newestChannelPreview([[{ messageId: "m2", text: "what's on today?", at: "2026-10-22T10:00:00.000Z" }]]);
    expect(line(withChannelPreview(null, undefined))).toBe("No messages yet");
    expect(line(withChannelPreview(null, channel))).toBe("You: what's on today?");
    // The home chat's own message wins; not known yet stays blank.
    expect(withChannelPreview({ messageId: "h", role: "assistant", text: "Hi", at: null, fromUser: false, streaming: false }, channel)?.text).toBe("Hi");
    expect(withChannelPreview(undefined, channel)).toBeUndefined();
  });
});
