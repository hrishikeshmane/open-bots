/**
 * "Start fresh on <model>" for a Codex Bot whose run failed on a refused model (ModelSwitch.tsx).
 * Codex compacts the conversation on the chat's previous model before every turn, so that chat can
 * never run again on another one. The Bot moves to `model` (as the card's switch does: bot.json,
 * BotState, its home chat and routines), then a new side chat opens on it with the failed message in
 * its composer: the owner reads it and sends it, nothing is sent for them.
 */
import type { ModelRef } from "@open-bots/t3-adapter";

import { draftKey, requestComposerFocus, writeDraft, type DraftStorage } from "./composerDraft";

export interface StartFreshDeps {
  /** Moves the Bot to `model`; an error, or null. */
  readonly switchBot: (model: ModelRef) => Promise<string | null>;
  /** A new side chat of the Bot on `model` (lib/bots `startBotChat`). */
  readonly startChat: (model: ModelRef) => Promise<{ readonly ok: true; readonly value: { readonly threadId: string } } | { readonly ok: false; readonly error: string }>;
  /** Opens the chat (its route). */
  readonly open: (threadId: string) => void;
  readonly requestFocus?: (key: string) => void;
  /** Tests: where drafts are kept (sessionStorage otherwise). */
  readonly storage?: DraftStorage | null;
}

/** Resolves to an error to show on the card, or null once the new chat is open. */
export async function startFreshChat(input: { readonly environmentId: string; readonly model: ModelRef; readonly text: string | null; readonly deps: StartFreshDeps }): Promise<string | null> {
  const { deps } = input;
  const moved = await deps.switchBot(input.model);
  if (moved !== null) return moved;
  const made = await deps.startChat(input.model);
  if (!made.ok) return made.error;
  const key = draftKey(input.environmentId, made.value.threadId);
  if (input.text !== null && input.text.trim() !== "") {
    if (deps.storage === undefined) writeDraft(key, input.text);
    else writeDraft(key, input.text, deps.storage);
  }
  (deps.requestFocus ?? requestComposerFocus)(key);
  deps.open(made.value.threadId);
  return null;
}
