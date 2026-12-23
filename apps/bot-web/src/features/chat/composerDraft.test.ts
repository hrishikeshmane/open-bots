import { describe, expect, it } from "vite-plus/test";

import { draftKey, dropUnsent, givenBackText, giveBackToDraft, holdUnsent, leftAfterSend, MAX_DRAFT_CHARS, readDraft, readUnsent, requestComposerFocus, takeComposerFocus, unsentKey, writeDraft, type DraftStorage } from "./composerDraft";

function memory(): DraftStorage & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (key) => map.get(key) ?? null, setItem: (key, value) => void map.set(key, value), removeItem: (key) => void map.delete(key) };
}

describe("composer drafts (QA-037)", () => {
  it("keeps unsent text per thread and drops it when sent or blank", () => {
    const storage = memory();
    const a = draftKey("env-1", "thread-a");
    const b = draftKey("env-1", "thread-b");
    writeDraft(a, "half-written thought", storage);
    expect(readDraft(a, storage)).toBe("half-written thought");
    expect(readDraft(b, storage)).toBe("");
    writeDraft(a, "   ", storage);
    expect(storage.map.has(a)).toBe(false);
    writeDraft(a, "x".repeat(MAX_DRAFT_CHARS + 1), storage);
    expect(readDraft(a, storage)).toBe("");
  });

  it("never throws when storage is full, blocked or missing", () => {
    const full: DraftStorage = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("quota"); }, removeItem: () => { throw new Error("blocked"); } };
    expect(() => writeDraft("k", "text", full)).not.toThrow();
    expect(readDraft("k", full)).toBe("");
    expect(readDraft("k", null)).toBe("");
    expect(() => writeDraft("k", "text", null)).not.toThrow();
  });
});

describe("a new chat's composer focus (QA pass 2, shot 52)", () => {
  it("is taken once, by that chat's composer, and not long after", () => {
    const key = draftKey("env", "t-new");
    requestComposerFocus(key, 1_000);
    expect(takeComposerFocus(draftKey("env", "t-other"), 1_100)).toBe(false);
    expect(takeComposerFocus(key, 1_100)).toBe(true);
    expect(takeComposerFocus(key, 1_200)).toBe(false);
    requestComposerFocus(key, 1_000);
    expect(takeComposerFocus(key, 60_000)).toBe(false);
  });
});

describe("a failed message's words, kept for a reload", () => {
  it("are kept by message id, updated in place, and dropped when sent or deleted", () => {
    const storage = memory();
    const key = unsentKey("env-1", "thread-a");
    holdUnsent(key, { messageId: "m1", text: "Plan the offsite", sure: true }, storage);
    holdUnsent(key, { messageId: "m2", text: "And book a room", sure: false }, storage);
    holdUnsent(key, { messageId: "m1", text: "Plan the offsite", sure: false }, storage);
    expect(readUnsent(key, storage)).toEqual([
      { messageId: "m1", text: "Plan the offsite", sure: false },
      { messageId: "m2", text: "And book a room", sure: false },
    ]);
    // Another chat's words are its own.
    expect(readUnsent(unsentKey("env-1", "thread-b"), storage)).toEqual([]);
    dropUnsent(key, ["m1"], storage);
    expect(readUnsent(key, storage).map((message) => message.messageId)).toEqual(["m2"]);
    dropUnsent(key, ["m2"], storage);
    expect(storage.map.has(key)).toBe(false);
  });

  it("keeps no blank or very long words, reads nothing from a broken record, and never throws", () => {
    const storage = memory();
    const key = unsentKey("env-1", "thread-a");
    holdUnsent(key, { messageId: "m1", text: "   ", sure: true }, storage);
    holdUnsent(key, { messageId: "m2", text: "x".repeat(MAX_DRAFT_CHARS + 1), sure: true }, storage);
    expect(storage.map.has(key)).toBe(false);
    storage.map.set(key, "{not json");
    expect(readUnsent(key, storage)).toEqual([]);
    storage.map.set(key, JSON.stringify([{ messageId: "m3", text: "ok", sure: true }, { messageId: 4, text: "bad" }, null]));
    expect(readUnsent(key, storage)).toEqual([{ messageId: "m3", text: "ok", sure: true }]);
    const full: DraftStorage = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("quota"); }, removeItem: () => { throw new Error("blocked"); } };
    expect(() => holdUnsent(key, { messageId: "m1", text: "hi", sure: true }, full)).not.toThrow();
    expect(() => dropUnsent(key, ["m1"], full)).not.toThrow();
    expect(readUnsent(key, full)).toEqual([]);
    expect(readUnsent(key, null)).toEqual([]);
  });

  it("come back before what is typed in the field, which stays, and never twice", () => {
    expect(givenBackText("", "Plan the offsite")).toBe("Plan the offsite");
    expect(givenBackText("  \n", "Plan the offsite")).toBe("Plan the offsite");
    expect(givenBackText("and a half-written one", "Plan the offsite")).toBe("Plan the offsite\nand a half-written one");
    // Already there (given back once, then a reload): not doubled.
    expect(givenBackText("Plan the offsite\nand more", "Plan the offsite")).toBe("Plan the offsite\nand more");
    expect(givenBackText("typed", "  ")).toBe("typed");
  });

  it("go into a saved draft whose composer isn't open, beside its half-written text", () => {
    const storage = memory();
    const key = draftKey("env-1", "thread-a");
    giveBackToDraft(key, "Plan the offsite", storage);
    expect(readDraft(key, storage)).toBe("Plan the offsite");
    writeDraft(key, "a new thought", storage);
    giveBackToDraft(key, "Book a room", storage);
    expect(readDraft(key, storage)).toBe("Book a room\na new thought");
  });
});

describe("the field after a message whose files took a while went", () => {
  it("keeps only what was added since, before or after it", () => {
    expect(leftAfterSend("plan it", "plan it")).toBe("");
    expect(leftAfterSend("plan it\nand book it", "plan it")).toBe("and book it");
    expect(leftAfterSend("first this. plan it", "plan it")).toBe("first this.");
    expect(leftAfterSend("only files went", "")).toBe("only files went");
  });

  it("keeps all of a text changed in the middle, and nothing of one cut short", () => {
    expect(leftAfterSend("plan all of it", "plan it")).toBe("plan all of it");
    expect(leftAfterSend("something else", "plan it")).toBe("something else");
    expect(leftAfterSend("plan", "plan it")).toBe("");
    expect(leftAfterSend("", "plan it")).toBe("");
  });
});
