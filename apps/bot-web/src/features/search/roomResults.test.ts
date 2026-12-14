/**
 * A group chat message hit opens its group chat at that message (`/rooms/<slug>#message=<id>`, read
 * by chat/roomMessageLink.ts), and its row says who wrote it from the log's author.
 */
import { describe, expect, it } from "vite-plus/test";

import { messageIdFromHash } from "../../lib/messageLink";
import { isRoomPath, roomLinkStep } from "../chat/roomMessageLink";
import { openRoomHit, roomHitSpeaker } from "./roomResults";
import { roomHitKey, roomMessagePath } from "./useRoomSearch";

const hit = { room: "lisbon-offsite", roomName: "Lisbon offsite", id: "rm_01JABCDEFGHJKMNPQRSTVWXYZ0", kind: "reply" as const, author: { kind: "bot" as const, slug: "writer" }, at: "2026-12-13T10:00:00.000Z", snippet: "the cheapest week" };

describe("opening a group chat hit", () => {
  it("goes to the group chat with the message in the hash, which the room reads back", () => {
    const pushed: Array<string> = [];
    openRoomHit((path) => pushed.push(path), hit);
    expect(pushed).toEqual(["/rooms/lisbon-offsite#message=rm_01JABCDEFGHJKMNPQRSTVWXYZ0"]);
    const url = new URL(pushed[0]!, "http://localhost");
    expect(isRoomPath(url.pathname, "lisbon-offsite")).toBe(true);
    expect(messageIdFromHash(url.hash)).toBe(hit.id);
    expect(roomMessagePath({ room: "a b", id: "x&y" })).toBe("/rooms/a%20b#message=x%26y");
    expect(roomHitKey(hit)).toBe(`lisbon-offsite:${hit.id}`);
  });

  it("the room waits for its log, then goes to the message, or stays at its bottom when it isn't loaded", () => {
    const ids = new Set([hit.id]);
    expect(roomLinkStep({ target: null, ready: true, ids })).toBe("none");
    expect(roomLinkStep({ target: hit.id, ready: false, ids })).toBe("wait");
    expect(roomLinkStep({ target: hit.id, ready: true, ids })).toBe("jump");
    expect(roomLinkStep({ target: "rm_older", ready: true, ids })).toBe("bottom");
  });

  it("only the room's own page takes the link (not its settings, not another room)", () => {
    expect(isRoomPath("/rooms/lisbon-offsite/", "lisbon-offsite")).toBe(true);
    expect(isRoomPath("/rooms/lisbon-offsite/settings", "lisbon-offsite")).toBe(false);
    expect(isRoomPath("/rooms/launch", "lisbon-offsite")).toBe(false);
    expect(isRoomPath("/bots/lisbon-offsite", "lisbon-offsite")).toBe(false);
  });
});

describe("roomHitSpeaker", () => {
  it("says You, the Bot's name, or someone bridged, from the log's author", () => {
    const nameOf = (slug: string) => (slug === "writer" ? "Writer" : slug);
    expect(roomHitSpeaker(hit, nameOf)).toBe("Writer: ");
    expect(roomHitSpeaker({ author: { kind: "owner" } }, nameOf)).toBe("You: ");
    expect(roomHitSpeaker({ author: { kind: "person", name: "Sam" } }, nameOf)).toBe("Sam: ");
    expect(roomHitSpeaker({ author: { kind: "system" } }, nameOf)).toBe("");
  });
});
