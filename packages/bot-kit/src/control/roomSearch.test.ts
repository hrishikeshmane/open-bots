/** `GET /v1/search/rooms` as bot-web reads it: every hit checked, who wrote it from the log's author only (I6). */
import { describe, expect, it } from "vite-plus/test";

import { normalizeRoomSearch } from "./rooms.ts";

const hit = { room: "crew", roomName: "Crew", id: "rm_1", kind: "reply", author: { kind: "bot", slug: "chief" }, at: "2026-12-13T10:00:00.000Z", snippet: "…the cheapest week" };

describe("normalizeRoomSearch", () => {
  it("keeps well-formed hits in order and reads truncated", () => {
    const owner = { ...hit, id: "rm_0", kind: "owner", author: { kind: "owner" } };
    expect(normalizeRoomSearch({ results: [hit, owner], truncated: true })).toEqual({ results: [hit, { ...owner, author: { kind: "owner" } }], truncated: true });
  });

  it("drops a malformed hit, an owner line not the owner's, and a reply no one wrote", () => {
    const results = [{ ...hit, id: 7 }, { ...hit, kind: "event" }, { ...hit, kind: "owner" }, { ...hit, author: { kind: "system" } }, { ...hit, snippet: null }, "x"];
    expect(normalizeRoomSearch({ results })).toEqual({ results: [], truncated: false });
    expect(normalizeRoomSearch(null)).toEqual({ results: [], truncated: false });
  });
});
