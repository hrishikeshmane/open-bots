/**
 * A Bot's channel chats in its roster line: a Bot talked to only in Slack or Telegram has no
 * message in its home chat, yet its line must not say "No messages yet". The channels store names
 * each surface's chats (`chats`: one per Bot); the owner's words come from
 * `GET /v1/channels/<surface>/messages?bot=` (read again when the surface delivers more), and the
 * newest of them is the Bot's preview while its home chat has none (`withChannelPreview`).
 */
import type { ChannelMessages, ChannelsList, ChannelSurface } from "@open-bots/bot-kit/control";
import type { ThreadPreview } from "@open-bots/t3-adapter";
import { useEffect, useMemo, useSyncExternalStore } from "react";

import { launcherControlClient, useLauncherControl } from "../../connection/control";
import { useChannels } from "../channels/store";

export interface ChannelPreviewTarget {
  readonly surface: ChannelSurface;
  readonly botId: string;
  /** Read again when this changes: the surface's delivered count. */
  readonly revision: string;
}

/** Every (surface, Bot) with a channel chat, once each. */
export function channelPreviewTargets(list: ChannelsList | null): ReadonlyArray<ChannelPreviewTarget> {
  const targets = new Map<string, ChannelPreviewTarget>();
  for (const view of list?.surfaces ?? []) {
    for (const chat of [...(view.chat ? [view.chat] : []), ...view.chats]) {
      const key = `${view.surface}\u0000${chat.botId}`;
      if (!targets.has(key)) targets.set(key, { surface: view.surface, botId: chat.botId, revision: String(view.counts.delivered) });
    }
  }
  return [...targets.values()];
}

/** The newest of the owner's channel messages (any surface) as a preview of theirs, or null when there are none. */
export function newestChannelPreview(lists: ReadonlyArray<ChannelMessages["messages"]>): ThreadPreview | null {
  let newest: ChannelMessages["messages"][number] | null = null;
  for (const message of lists.flat()) {
    if (message.text.trim() === "") continue;
    if (newest === null || (Date.parse(message.at) || 0) >= (Date.parse(newest.at) || 0)) newest = message;
  }
  return newest === null ? null : { messageId: newest.messageId, role: "user", text: newest.text, at: newest.at, fromUser: true, streaming: false };
}

/** The home chat's preview, or (it has none) the channel chats'. Undefined (not known yet) stays so. */
export function withChannelPreview(home: ThreadPreview | null | undefined, channel: ThreadPreview | null | undefined): ThreadPreview | null | undefined {
  return home === null && channel ? channel : home;
}

const cache = new Map<string, { readonly revision: string; readonly messages: ChannelMessages["messages"] }>();
const inFlight = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const emit = () => {
  version += 1;
  for (const listener of listeners) listener();
};

/** Each Bot's newest channel message as a preview (by slug), for the mounted roster list only. */
export function useChannelPreviews(enabled: boolean): ReadonlyMap<string, ThreadPreview> {
  const channels = useChannels(enabled ? 60_000 : null);
  const control = useLauncherControl();
  const targets = useMemo(() => (enabled ? channelPreviewTargets(channels.list) : []), [enabled, channels.list]);
  const seen = useSyncExternalStore(subscribe, () => version, () => version);
  useEffect(() => {
    const client = launcherControlClient(control);
    if (client === null) return;
    for (const target of targets) {
      const key = `${target.surface}\u0000${target.botId}`;
      if (cache.get(key)?.revision === target.revision || inFlight.has(key)) continue;
      inFlight.add(key);
      void client.channels.messages(target.surface, target.botId).then((result) => {
        inFlight.delete(key);
        // A failed read keeps what was read before (and is tried again on the next delivery).
        if (result.ok) cache.set(key, { revision: target.revision, messages: result.value.messages });
        emit();
      });
    }
  }, [targets, control]);
  return useMemo(() => {
    const byBot = new Map<string, Array<ChannelMessages["messages"]>>();
    for (const target of targets) {
      const read = cache.get(`${target.surface}\u0000${target.botId}`);
      if (read !== undefined) byBot.set(target.botId, [...(byBot.get(target.botId) ?? []), read.messages]);
    }
    const previews = new Map<string, ThreadPreview>();
    for (const [botId, lists] of byBot) {
      const preview = newestChannelPreview(lists);
      if (preview !== null) previews.set(botId, preview);
    }
    return previews;
    // seen: a read arrived.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targets, seen]);
}
