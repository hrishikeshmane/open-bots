import { afterEach, describe, expect, it } from "vite-plus/test";

import { markChatRenamed, resetRenamedChatsForTest, wasChatRenamed } from "./renamedChats";

const store = new Map<string, string>();
const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) };

afterEach(() => {
  store.clear();
  resetRenamedChatsForTest();
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe("renamed side chats (never titled from their first message)", () => {
  it("remembers a Rename across a reload, the newest 200", () => {
    (globalThis as { localStorage?: unknown }).localStorage = storage;
    expect(wasChatRenamed("t1")).toBe(false);
    markChatRenamed("t1");
    resetRenamedChatsForTest();
    expect(wasChatRenamed("t1")).toBe(true);
    for (let index = 0; index < 200; index += 1) markChatRenamed(`more-${index}`);
    expect(wasChatRenamed("t1")).toBe(false);
    expect(wasChatRenamed("more-199")).toBe(true);
    expect((JSON.parse(store.get("openbots.renamedChats.v1")!) as Array<string>).length).toBe(200);
  });

  it("reads a corrupt record as none, and keeps a Rename for the tab when storage throws", () => {
    store.set("openbots.renamedChats.v1", "{not json");
    (globalThis as { localStorage?: unknown }).localStorage = storage;
    expect(wasChatRenamed("t1")).toBe(false);
    resetRenamedChatsForTest();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    markChatRenamed("t2");
    expect(wasChatRenamed("t2")).toBe(true);
  });
});
