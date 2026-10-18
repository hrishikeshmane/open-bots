import { describe, expect, it } from "vite-plus/test";

import { draftKey, MAX_DRAFT_CHARS, readDraft, requestComposerFocus, takeComposerFocus, writeDraft, type DraftStorage } from "./composerDraft";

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
