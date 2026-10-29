/**
 * A Bot's side chats (docs/hld/side-chats.md), with their T3 and launcher dependencies passed in
 * (unit tested with fakes; `chats.ts` wires the real ones).
 *
 *   create   record the new thread's id in BotState `chatThreadIds` (If-Match), then
 *            t3.bots.createChat with that id (Supervised, the Bot's model, the Bot folder). The
 *            id goes first, so a chat that exists is always one the Bot's delete sweep knows.
 *   rename   t3.bots.renameChat (a name the owner can read: no hidden characters)
 *   archive  t3.bots.archiveChat (and back)
 *   delete   the launcher's DELETE /v1/bots/:bot/chats/:thread (it checks the thread is the Bot's,
 *            deletes it, removes its transcripts and log), then the id leaves `chatThreadIds`
 *
 * The home chat is never archived, renamed here or deleted. Never throws.
 */
import { botStateJson, chatTitleProblem, MAX_CHAT_TITLE, type BotRecord } from "@open-bots/bot-kit/bots";
import type { BotTranscriptsRemoval, ControlClient } from "@open-bots/bot-kit/control";
import { decodeBotState } from "@open-bots/bot-kit/domain";
import type { CommandResult, EnvironmentId, ModelRef } from "@open-bots/t3-adapter";

import type { ActionResult } from "./lifecycleCore";

export interface ChatDeps {
  readonly createChat: (input: { readonly environmentId: EnvironmentId; readonly projectId: string; readonly title: string; readonly model: ModelRef; readonly threadId: string }) => Promise<CommandResult<{ readonly threadId: string }>>;
  readonly renameChat: (input: { readonly environmentId: EnvironmentId; readonly threadId: string; readonly title: string }) => Promise<CommandResult<void>>;
  readonly archiveChat: (input: { readonly environmentId: EnvironmentId; readonly threadId: string; readonly archived: boolean }) => Promise<CommandResult<void>>;
  readonly refresh: (control: ControlClient) => Promise<void>;
  readonly newId: () => string;
  readonly now: () => string;
}

/** At most this many side chats are recorded per Bot (BotState's own bound). */
export const MAX_RECORDED_CHATS = 1_000;

const failed = (error: string): { readonly ok: false; readonly error: string } => ({ ok: false, error });
const homeIds = (record: BotRecord): ReadonlySet<string> =>
  new Set<string>([record.homeThread?.id, record.state?.homeThreadId, ...(record.state?.previousThreadIds ?? [])].flatMap((id) => (typeof id === "string" ? [id] : [])));

/** The Bot's model, as its home chat runs it (BotState first, then the project's default). */
const modelOf = (record: BotRecord): ModelRef | null =>
  record.state?.providerInstanceId && record.state.model ? { instanceId: record.state.providerInstanceId, model: record.state.model } : (record.project?.defaultModel ?? null);

export function makeChatActions(deps: ChatDeps) {
  /**
   * Edits the stored `chatThreadIds` over the revision it was read at (once more after a race).
   * "missing": the Bot has no stored state (nothing to record in).
   */
  async function editChatIds(control: ControlClient, slug: string, edit: (ids: ReadonlyArray<string>) => ReadonlyArray<string> | string): Promise<ActionResult | { readonly ok: false; readonly error: "missing" | "computer-only" }> {
    for (let attempt = 0; ; attempt += 1) {
      const read = await control.botState(slug);
      if (!read.ok) return read.status === 404 ? { ok: false, error: "missing" } : failed(read.error);
      let state;
      try {
        state = decodeBotState(read.value);
      } catch (cause) {
        return failed(`Its stored state is invalid: ${String(cause)}`);
      }
      const next = edit(state.chatThreadIds as ReadonlyArray<string>);
      if (typeof next === "string") return failed(next);
      if (next.length === state.chatThreadIds.length && next.every((id, index) => id === state.chatThreadIds[index])) return { ok: true, value: undefined };
      const written = await control.putBotState(slug, botStateJson({ ...state, chatThreadIds: next as typeof state.chatThreadIds, updatedAt: deps.now() }), { ifMatch: read.etag ?? null });
      if (written.ok) return { ok: true, value: undefined };
      // A phone: the recorded chats are the computer's to change (the chat itself is still made).
      if (written.status === 403 && written.code === "local_only") return { ok: false, error: "computer-only" };
      if (written.status !== 412 || attempt >= 1) return failed(written.status === 412 ? "This Bot changed in another window or tab meanwhile. Try again." : written.error);
    }
  }

  /** A new side chat named `title` (on the Bot's model, or `model`): `{ threadId }` to open. */
  async function createChat(input: { readonly environmentId: EnvironmentId; readonly control: ControlClient; readonly record: BotRecord; readonly title: string; readonly model?: ModelRef }): Promise<ActionResult<{ readonly threadId: string }>> {
    try {
      const { environmentId, control, record } = input;
      if (!record.project) return failed("This Bot no longer has a project on the server.");
      if (!record.homeThread) return failed("This Bot has no home chat yet.");
      const model = input.model ?? modelOf(record);
      if (model === null) return failed("This Bot has no model yet: pick one in Edit.");
      const title = input.title.trim();
      const problem = chatTitleProblem(title);
      if (problem !== null) return failed(problem);
      const threadId = deps.newId();
      const recorded = await editChatIds(control, record.slug, (ids) =>
        ids.length >= MAX_RECORDED_CHATS ? `This Bot has ${MAX_RECORDED_CHATS.toLocaleString("en-US")} chats. Delete some first.` : [...ids, threadId],
      );
      // A Bot without a stored state (older ones) has nowhere to record it, and a phone may not: the
      // chat is still made (its first message says it's the owner's, not a routine's run).
      if (!recorded.ok && recorded.error !== "missing" && recorded.error !== "computer-only") return failed(`Couldn't start a chat: ${recorded.error}`);
      const created = await deps.createChat({ environmentId, projectId: record.project.id, title, model, threadId });
      if (!created.ok) {
        if (recorded.ok) await editChatIds(control, record.slug, (ids) => ids.filter((id) => id !== threadId));
        await deps.refresh(control);
        return failed(`Couldn't start a chat: ${created.error}`);
      }
      await deps.refresh(control);
      return { ok: true, value: { threadId: created.value.threadId } };
    } catch (cause) {
      return failed(`Couldn't start a chat: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }

  async function renameChat(input: { readonly environmentId: EnvironmentId; readonly record: BotRecord; readonly threadId: string; readonly title: string }): Promise<ActionResult> {
    try {
      if (homeIds(input.record).has(input.threadId)) return failed("The home chat is named after the Bot: rename the Bot in Edit.");
      const title = input.title.trim();
      const problem = chatTitleProblem(title);
      if (problem !== null) return failed(problem);
      const renamed = await deps.renameChat({ environmentId: input.environmentId, threadId: input.threadId, title: Array.from(title).slice(0, MAX_CHAT_TITLE).join("") });
      return renamed.ok ? { ok: true, value: undefined } : failed(`Couldn't rename it: ${renamed.error}`);
    } catch (cause) {
      return failed(`Couldn't rename it: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }

  async function archiveChat(input: { readonly environmentId: EnvironmentId; readonly record: BotRecord; readonly threadId: string; readonly archived: boolean }): Promise<ActionResult> {
    try {
      if (homeIds(input.record).has(input.threadId)) return failed("The home chat can't be archived.");
      const done = await deps.archiveChat({ environmentId: input.environmentId, threadId: input.threadId, archived: input.archived });
      return done.ok ? { ok: true, value: undefined } : failed(`Couldn't ${input.archived ? "archive" : "unarchive"} it: ${done.error}`);
    } catch (cause) {
      return failed(`Couldn't ${input.archived ? "archive" : "unarchive"} it: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }

  /** Deletes a side chat for good, with its transcripts and log (the launcher's report). */
  async function deleteChat(input: { readonly control: ControlClient; readonly record: BotRecord; readonly threadId: string }): Promise<ActionResult<BotTranscriptsRemoval>> {
    try {
      const { control, record, threadId } = input;
      if (homeIds(record).has(threadId)) return failed("The home chat can't be deleted. Deleting the Bot deletes it.");
      const deleted = await control.deleteBotChat(record.slug, threadId);
      if (!deleted.ok) return failed(`Couldn't delete it: ${deleted.error}`);
      // Already gone from the server: a failure here only leaves an id the Bot's delete skips.
      await editChatIds(control, record.slug, (ids) => ids.filter((id) => id !== threadId));
      await deps.refresh(control);
      return { ok: true, value: deleted.value.transcripts };
    } catch (cause) {
      return failed(`Couldn't delete it: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }

  return { createChat, renameChat, archiveChat, deleteChat };
}
