/**
 * What you filled in on New group chat (its name, what it's for, the Bots picked, the budget), kept
 * as New Bot keeps its form (bots/newBotDraft.ts): in this tab's sessionStorage, so a tap outside the
 * dialog, Esc or a reload keeps it and closing the tab forgets it (qa-5 F6). Forgotten once the
 * group chat is made. A kept draft that isn't a draft's shape is ignored.
 */
import type { DraftStorage } from "../chat/composerDraft";

export const NEW_ROOM_DRAFT_KEY = "openbots.newroom.v1";

export interface NewRoomDraft {
  readonly name: string;
  readonly purpose: string;
  /** Bot slugs in the order picked (the first is the lead). */
  readonly picked: ReadonlyArray<string>;
  /** The daily budget field as typed, in thousands of tokens. */
  readonly budget: string;
}

const session = (): DraftStorage | null => {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
};

/** The kept draft, or null (none, or not a draft's shape). Never throws. */
export function readNewRoomDraft(storage: DraftStorage | null = session()): NewRoomDraft | null {
  try {
    const raw = storage?.getItem(NEW_ROOM_DRAFT_KEY);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    const { name, purpose, picked, budget } = value as Record<string, unknown>;
    if (typeof name !== "string" || typeof purpose !== "string" || typeof budget !== "string") return null;
    if (!Array.isArray(picked) || !picked.every((slug) => typeof slug === "string")) return null;
    return { name, purpose, picked, budget };
  } catch {
    return null;
  }
}

/** Keeps the draft; one with nothing in it is forgotten instead. Never throws (storage full or blocked). */
export function writeNewRoomDraft(draft: NewRoomDraft, defaultBudget: string, storage: DraftStorage | null = session()): void {
  try {
    const empty = draft.name.trim() === "" && draft.purpose.trim() === "" && draft.picked.length === 0 && draft.budget === defaultBudget;
    if (empty) storage?.removeItem(NEW_ROOM_DRAFT_KEY);
    else storage?.setItem(NEW_ROOM_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // The draft lasts while the dialog is open.
  }
}

/** Forgets the draft (the group chat was made). */
export function clearNewRoomDraft(storage: DraftStorage | null = session()): void {
  try {
    storage?.removeItem(NEW_ROOM_DRAFT_KEY);
  } catch {
    // Nothing kept.
  }
}
