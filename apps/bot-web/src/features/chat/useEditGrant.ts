/**
 * A Claude Bot chat's "Allow edits this session" as the launcher keeps it (its handAllows.mjs):
 * whether it holds (the chat's "Edits allowed this session · Revoke" chip), the edits it allowed by
 * itself (the feed's "Allowed (this session) · Edited X"), and its cards that wait for a command to
 * end. The launcher answers the cards, so nothing here does; every page shows the same one.
 */
import type { EditGrantState } from "@open-bots/bot-kit/control";
import { EDIT_GRANT_INSTANCE_ID, type ThreadChatView, type ThreadId } from "@open-bots/t3-adapter";
import { useCallback } from "react";

import { launcherControlClient } from "~/connection/control";
import { refreshTopic, useLauncherTopic } from "~/connection/launcherEvents";
import { editGrantTopic } from "~/connection/launcherTopics";
import { toast } from "~/lib/toast";

const NONE: EditGrantState = { grantedAt: null, allowed: {}, waiting: {} };

/** The chat's grant (nothing without a Bot, or before the launcher said). */
export function useEditGrantOf(botSlug: string | null, threadId: string | null): EditGrantState {
  const state = useLauncherTopic(editGrantTopic, botSlug === null || threadId === null ? null : { bot: botSlug, thread: threadId });
  return state.status === "ready" ? state.value : NONE;
}

/** That, and its Revoke: later edits ask again. */
export function useEditGrant(botSlug: string | null, threadId: ThreadId, chat: Pick<ThreadChatView, "model"> | null): { readonly state: EditGrantState; readonly revoke: () => void } {
  const bot = chat?.model.instanceId === EDIT_GRANT_INSTANCE_ID ? botSlug : null;
  const state = useEditGrantOf(bot, threadId);
  const revoke = useCallback(() => {
    if (bot === null) return;
    void launcherControlClient()?.revokeEditGrant(bot, threadId).then((result) => {
      if (result.ok) void refreshTopic(editGrantTopic, { bot, thread: threadId });
      else toast({ type: "error", title: "Edits are still allowed this session", description: result.error });
    });
  }, [bot, threadId]);
  return { state, revoke };
}
