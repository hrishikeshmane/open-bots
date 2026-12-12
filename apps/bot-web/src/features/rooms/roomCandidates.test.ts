/**
 * New group chat's picker and Room settings › Add a Bot: a directory still reading is "loading",
 * never "No Bots to add yet" (QA audit-02), and Create says why it is off (QA automation-10).
 */
import type { BotRecord } from "@open-bots/bot-kit/bots";
import { describe, expect, it } from "vite-plus/test";

import { createBlocker, roomCandidates } from "./roomCandidates";

const bot = (slug: string, extra: { readonly hidden?: boolean; readonly instance?: string; readonly home?: boolean; readonly spec?: boolean } = {}): BotRecord =>
  ({
    slug,
    spec: extra.spec === false ? null : { name: slug.toUpperCase(), avatar: { shape: "blob", color: null } },
    homeThread: extra.home === false ? null : { id: `home-${slug}` },
    state: { providerInstanceId: extra.instance ?? "claude-bots", placement: { hidden: extra.hidden === true } },
  }) as unknown as BotRecord;
const dir = (status: string, records: ReadonlyArray<BotRecord>, unread: ReadonlyArray<string> = []) => ({ status, error: null, records, unread: new Map(unread.map((slug) => [slug, { status: "reading" }])) });
const CODEX = "codex-bots";

describe("the Bots a group chat can take", () => {
  it("is loading, not empty, while the directory still reads", () => {
    expect(roomCandidates(dir("loading", []), { codexInstanceId: CODEX })).toEqual({ status: "loading" });
    expect(roomCandidates(dir("ready", [bot("chief", { spec: false })], ["chief"]), { codexInstanceId: CODEX })).toEqual({ status: "loading" });
    expect(roomCandidates(dir("no-server", []), { codexInstanceId: CODEX })).toEqual({ status: "loading" });
  });

  it("is empty only once every Bot is read", () => {
    expect(roomCandidates(dir("ready", []), { codexInstanceId: CODEX })).toEqual({ status: "ready", bots: [] });
  });

  it("lists read Bots with a home chat, not hidden, minus the room's own; a Codex Bot shows as one", () => {
    const result = roomCandidates(dir("loading", [bot("chief"), bot("writer", { instance: CODEX }), bot("ghost", { hidden: true }), bot("new", { home: false }), bot("editor")], ["other"]), { codexInstanceId: CODEX, exclude: ["editor"] });
    expect(result.status === "ready" ? result.bots.map((entry) => [entry.slug, entry.codex]) : result).toEqual([
      ["chief", false],
      ["writer", true],
    ]);
  });
});

describe("why Create is off", () => {
  const base = { name: "Crew", picked: 2, min: 2, full: false, max: 8 };
  it("says the first thing missing", () => {
    expect(createBlocker({ ...base, picked: 1 })).toBe("Pick at least 2 Bots.");
    expect(createBlocker({ ...base, picked: 0, name: "" })).toBe("Pick at least 2 Bots.");
    expect(createBlocker({ ...base, name: "  " })).toBe("Give it a name.");
    expect(createBlocker({ ...base, full: true })).toMatch(/You have 8 group chats/);
    expect(createBlocker(base)).toBeNull();
  });
});
