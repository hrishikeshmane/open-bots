/**
 * What you typed in New Bot's form (Blank or a template's Customize), kept the way the composer
 * keeps a half-written message (chat/composerDraft.ts): in this tab's sessionStorage, so a reload
 * keeps it and closing the tab forgets it (qa-2 a-09). One per form (`blank` or the template's id);
 * forgotten once the Bot is made. A kept draft that isn't a draft's shape is ignored.
 */
import type { BotDraft } from "@open-bots/bot-kit/bots";

import type { DraftStorage } from "../chat/composerDraft";

const PREFIX = "openbots.newbot.v1:";
/** Characters kept at most, all fields together (storage is small; a longer draft lasts while the page does). */
export const MAX_NEW_BOT_DRAFT_CHARS = 200_000;

export interface KeptNewBotDraft {
  readonly draft: BotDraft;
  /** Whether someone picked its avatar (a blank Bot's follows its name until then). */
  readonly avatarTouched: boolean;
}

export const newBotDraftKey = (templateId: string | undefined) => `${PREFIX}${templateId ?? "blank"}`;

const session = (): DraftStorage | null => {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const TEXT_FIELDS = ["name", "description", "rules", "soul", "role", "tag", "section"] as const;

function draftOf(value: unknown): BotDraft | null {
  if (!isRecord(value)) return null;
  if (!TEXT_FIELDS.every((field) => typeof value[field] === "string") || typeof value.pinned !== "boolean") return null;
  const { avatar, model } = value;
  if (!isRecord(avatar) || typeof avatar.shape !== "string" || typeof avatar.color !== "string" || (avatar.glyph !== undefined && typeof avatar.glyph !== "string")) return null;
  if (!isRecord(model) || typeof model.instanceId !== "string" || typeof model.model !== "string") return null;
  return {
    name: value.name as string,
    description: value.description as string,
    rules: value.rules as string,
    soul: value.soul as string,
    role: value.role as string,
    tag: value.tag as string,
    section: value.section as string,
    pinned: value.pinned,
    avatar: { shape: avatar.shape as BotDraft["avatar"]["shape"], color: avatar.color, ...(typeof avatar.glyph === "string" ? { glyph: avatar.glyph } : {}) },
    model: { instanceId: model.instanceId, model: model.model, ...(Array.isArray(model.options) && model.options.every(isRecord) ? { options: model.options as unknown as NonNullable<BotDraft["model"]["options"]> } : {}) },
  };
}

/** The kept draft for this form, or null. Never throws. */
export function readNewBotDraft(key: string, storage: DraftStorage | null = session()): KeptNewBotDraft | null {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    const draft = draftOf(parsed.draft);
    return draft === null ? null : { draft, avatarTouched: parsed.avatarTouched === true };
  } catch {
    return null;
  }
}

/** Keeps the draft (a very long one isn't kept). Never throws (storage full or blocked). */
export function writeNewBotDraft(key: string, kept: KeptNewBotDraft, storage: DraftStorage | null = session()): void {
  if (!storage) return;
  try {
    const raw = JSON.stringify(kept);
    if (raw.length > MAX_NEW_BOT_DRAFT_CHARS) storage.removeItem(key);
    else storage.setItem(key, raw);
  } catch {
    // The draft lasts while the form is open.
  }
}

/** Forgets the draft (the Bot was made). */
export function clearNewBotDraft(key: string, storage: DraftStorage | null = session()): void {
  try {
    storage?.removeItem(key);
  } catch {
    // Nothing kept.
  }
}
