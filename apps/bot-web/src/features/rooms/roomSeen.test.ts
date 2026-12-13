import { describe, expect, it } from "vite-plus/test";

import { newestLineAt, readRoomSeen, roomUnreadEntry, writeRoomSeen } from "./roomSeen";

const memory = () => {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), values };
};

describe("a group chat's last look, in this browser", () => {
  it("is none until written, and only ever moves forward", () => {
    const storage = memory();
    expect(readRoomSeen("crew", storage)).toBeNull();
    writeRoomSeen("crew", "2026-11-08T09:05:00.000Z", storage);
    writeRoomSeen("crew", "2026-11-08T09:01:00.000Z", storage);
    writeRoomSeen("crew", "not a time", storage);
    expect(readRoomSeen("crew", storage)).toBe("2026-11-08T09:05:00.000Z");
    writeRoomSeen("crew", "2026-11-08T09:07:00.000Z", storage);
    expect(readRoomSeen("crew", storage)).toBe("2026-11-08T09:07:00.000Z");
    expect(readRoomSeen("other", storage)).toBeNull();
  });

  it("reads nothing from a broken entry or a browser without storage", () => {
    const storage = memory();
    storage.setItem("openbots:room-seen", "{not json");
    expect(readRoomSeen("crew", storage)).toBeNull();
    storage.setItem("openbots:room-seen", JSON.stringify({ crew: 5, other: "2026-11-08T09:00:00.000Z" }));
    expect(readRoomSeen("crew", storage)).toBeNull();
    expect(readRoomSeen("other", storage)).toBe("2026-11-08T09:00:00.000Z");
    expect(readRoomSeen("crew", null)).toBeNull();
    expect(() => writeRoomSeen("crew", "2026-11-08T09:00:00.000Z", null)).not.toThrow();
  });

  it("keeps the 200 rooms looked at last", () => {
    const storage = memory();
    for (let index = 0; index < 205; index += 1) writeRoomSeen(`room-${index}`, `2026-11-08T09:00:${String(index % 60).padStart(2, "0")}.${String(index).padStart(3, "0")}Z`, storage);
    expect(Object.keys(JSON.parse(storage.values.get("openbots:room-seen")!))).toHaveLength(200);
  });
});

describe("a room's lines as the New line reads them", () => {
  const base = { createdAt: "2026-11-08T09:05:00.000Z" } as const;
  it("your messages and members' replies have a time; yours are your own; event lines have none", () => {
    expect(roomUnreadEntry({ ...base, kind: "owner", author: { kind: "owner" } })).toEqual({ at: Date.parse(base.createdAt), own: true, caption: false, continues: false });
    expect(roomUnreadEntry({ ...base, kind: "reply", author: { kind: "bot", slug: "writer" } })).toMatchObject({ at: Date.parse(base.createdAt), own: false });
    expect(roomUnreadEntry({ ...base, kind: "event", author: { kind: "host" } as never })).toMatchObject({ at: null });
  });
  it("the newest line's time is what a look sees up to", () => {
    expect(newestLineAt([{ createdAt: "2026-11-08T09:05:00.000Z" }, { createdAt: "2026-11-08T09:07:00.000Z" }, { createdAt: "bad" }])).toBe("2026-11-08T09:07:00.000Z");
    expect(newestLineAt([])).toBeNull();
  });
});
