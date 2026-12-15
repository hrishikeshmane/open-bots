import { describe, expect, it } from "vite-plus/test";

import { clearNewRoomDraft, NEW_ROOM_DRAFT_KEY, readNewRoomDraft, writeNewRoomDraft } from "./newRoomDraft";

const memory = () => {
  const items = new Map<string, string>();
  return { items, getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) };
};
const DRAFT = { name: "Crew", purpose: "the offsite", picked: ["chief", "writer"], budget: "1000" };

describe("newRoomDraft", () => {
  it("keeps a draft and reads it back, then forgets it", () => {
    const storage = memory();
    writeNewRoomDraft(DRAFT, "1000", storage);
    expect(readNewRoomDraft(storage)).toEqual(DRAFT);
    clearNewRoomDraft(storage);
    expect(readNewRoomDraft(storage)).toBeNull();
  });

  it("keeps nothing for a form with nothing in it", () => {
    const storage = memory();
    writeNewRoomDraft(DRAFT, "1000", storage);
    writeNewRoomDraft({ name: " ", purpose: "", picked: [], budget: "1000" }, "1000", storage);
    expect(storage.items.has(NEW_ROOM_DRAFT_KEY)).toBe(false);
    writeNewRoomDraft({ name: "", purpose: "", picked: [], budget: "500" }, "1000", storage);
    expect(readNewRoomDraft(storage)?.budget).toBe("500");
  });

  it("ignores what isn't a draft's shape, and never throws", () => {
    const storage = memory();
    for (const raw of ["{", "[]", "null", JSON.stringify({ ...DRAFT, picked: [1] }), JSON.stringify({ ...DRAFT, name: 3 })]) {
      storage.items.set(NEW_ROOM_DRAFT_KEY, raw);
      expect(readNewRoomDraft(storage)).toBeNull();
    }
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); }, removeItem: () => { throw new Error("blocked"); } };
    expect(readNewRoomDraft(broken)).toBeNull();
    expect(() => writeNewRoomDraft(DRAFT, "1000", broken)).not.toThrow();
    expect(() => clearNewRoomDraft(broken)).not.toThrow();
  });
});
