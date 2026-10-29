/**
 * "Start fresh on <model>" (a Codex Bot whose chat can't change models, fix-codex-modelnotfound
 * round 2): the Bot moves, a new chat opens on that model with the failed message in its composer,
 * never sent.
 */
import { describe, expect, it, vi } from "vite-plus/test";

import { draftKey, readDraft, type DraftStorage } from "./composerDraft";
import { startFreshChat } from "./startFresh";

const memory = (): DraftStorage & { readonly map: Map<string, string> } => {
  const map = new Map<string, string>();
  return { map, getItem: (key) => map.get(key) ?? null, setItem: (key, value) => void map.set(key, value), removeItem: (key) => void map.delete(key) };
};
const model = { instanceId: "codex-bots", model: "gpt-5.5" };

describe("startFreshChat", () => {
  it("moves the Bot, opens a new chat on the model with the failed message prefilled, and sends nothing", async () => {
    const storage = memory();
    const calls: Array<unknown> = [];
    const deps = {
      switchBot: vi.fn(async (next: typeof model) => (calls.push(["switch", next.model]), null)),
      startChat: vi.fn(async (next: typeof model) => (calls.push(["start", next.model]), { ok: true as const, value: { threadId: "side-1" } })),
      open: vi.fn((threadId: string) => void calls.push(["open", threadId])),
      requestFocus: vi.fn(),
      storage,
    };
    expect(await startFreshChat({ environmentId: "env-1", model, text: "Say hello again.", deps })).toBeNull();
    expect(calls).toEqual([["switch", "gpt-5.5"], ["start", "gpt-5.5"], ["open", "side-1"]]);
    expect(readDraft(draftKey("env-1", "side-1"), storage)).toBe("Say hello again.");
    expect(deps.requestFocus).toHaveBeenCalledWith(draftKey("env-1", "side-1"));
    // Nothing but the draft: no other chat's draft written.
    expect([...storage.map.keys()]).toEqual([draftKey("env-1", "side-1")]);
  });

  it("stops at a move that failed (no chat made), and at a chat that couldn't start (the Bot moved, nothing opened)", async () => {
    const startChat = vi.fn(async () => ({ ok: true as const, value: { threadId: "side-1" } }));
    const open = vi.fn();
    expect(await startFreshChat({ environmentId: "env-1", model, text: "x", deps: { switchBot: async () => "Couldn't move it: offline", startChat, open, requestFocus: () => {}, storage: memory() } })).toBe("Couldn't move it: offline");
    expect(startChat).not.toHaveBeenCalled();
    expect(await startFreshChat({ environmentId: "env-1", model, text: "x", deps: { switchBot: async () => null, startChat: async () => ({ ok: false as const, error: "Couldn't start a chat: full" }), open, requestFocus: () => {}, storage: memory() } })).toBe("Couldn't start a chat: full");
    expect(open).not.toHaveBeenCalled();
  });

  it("opens an empty composer when the failed message isn't known", async () => {
    const storage = memory();
    await startFreshChat({ environmentId: "env-1", model, text: null, deps: { switchBot: async () => null, startChat: async () => ({ ok: true as const, value: { threadId: "side-2" } }), open: () => {}, requestFocus: () => {}, storage } });
    expect(storage.map.size).toBe(0);
  });
});
