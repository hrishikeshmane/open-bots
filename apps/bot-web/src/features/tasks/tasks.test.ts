import { describe, expect, it } from "vite-plus/test";

import { taskPath } from "./actions";
import { ACT_SETTLE_MS, mayAct, rowKeyAction, whenText } from "./keys";


describe("mayAct: a key or a tap acts only on a row that has settled", () => {
  const now = 10_000;
  it("needs the row still for ACT_SETTLE_MS, and focused that long from the keyboard", () => {
    expect(mayAct({ now, movedAt: now - ACT_SETTLE_MS, focusedAt: now - ACT_SETTLE_MS, byKey: true })).toBe(true);
    expect(mayAct({ now, movedAt: now - ACT_SETTLE_MS, focusedAt: null, byKey: false })).toBe(true);
  });
  it("refuses a row that just moved under the pointer or the focus (one arrived above it, or it re-sorted)", () => {
    expect(mayAct({ now, movedAt: now - 100, focusedAt: now - 5_000, byKey: true })).toBe(false);
    expect(mayAct({ now, movedAt: now - 100, focusedAt: null, byKey: false })).toBe(false);
  });
  it("refuses a row the focus just landed on (the one before it left), and one never measured", () => {
    expect(mayAct({ now, movedAt: now - 5_000, focusedAt: now - 50, byKey: true })).toBe(false);
    expect(mayAct({ now, movedAt: now - 5_000, focusedAt: null, byKey: true })).toBe(false);
    expect(mayAct({ now, movedAt: null, focusedAt: now - 5_000, byKey: true })).toBe(false);
  });
});

describe("taskPath", () => {
  const records = new Map([["ana", { slug: "ana", homeThread: { id: "home" } }]]) as never;
  it("opens the home chat, a side chat or a room, at the card", () => {
    expect(taskPath({ slug: "ana", threadId: null, room: null, requestId: "r 1" } as never, records)).toBe("/bots/ana?card=r%201");
    expect(taskPath({ slug: "ana", threadId: "side", room: null } as never, records)).toBe("/bots/ana/chats/side");
    expect(taskPath({ slug: "ana", threadId: "seat", room: { slug: "offsite", name: "Offsite" }, requestId: "r" } as never, records)).toBe("/rooms/offsite");
  });
});

describe("keys", () => {
  const actions = [{ kind: "answer", index: 0 }, { kind: "answer", index: 1 }, { kind: "allow" }, { kind: "open" }] as const;
  it("Enter opens, A–D pick, Y allows, S stops only where it can", () => {
    expect(rowKeyAction("Enter", actions)).toEqual({ kind: "open" });
    expect(rowKeyAction("b", actions)).toEqual({ kind: "answer", index: 1 });
    expect(rowKeyAction("C", actions)).toBeNull();
    expect(rowKeyAction("y", actions)).toEqual({ kind: "allow" });
    expect(rowKeyAction("s", actions)).toBeNull();
    expect(rowKeyAction("ArrowDown", actions)).toBeNull();
  });
  it("says how long it has waited", () => {
    const now = Date.parse("2026-12-12T15:00:00.000Z");
    expect(whenText(now - 20_000, now, false)).toBe("now");
    expect(whenText(now - 42 * 60_000, now, false)).toBe("42 min");
    expect(whenText(now - 3 * 3_600_000, now, false)).toBe("3 h");
  });
});
