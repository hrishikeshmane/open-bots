import { describe, expect, it } from "vite-plus/test";

import { shareStructure } from "./structural.ts";

describe("shareStructure", () => {
  it("returns the previous value when the content is equal", () => {
    const previous = { a: [1, { b: "x" }], c: null, d: { e: true } };
    const next = { a: [1, { b: "x" }], c: null, d: { e: true } };
    expect(shareStructure(previous, next)).toBe(previous);
  });

  it("keeps every unchanged part and takes the changed one", () => {
    const previous = { items: [{ id: "1", text: "a" }, { id: "2", text: "b" }], activity: { working: true }, runs: [] };
    const next = { items: [{ id: "1", text: "a" }, { id: "2", text: "bc" }], activity: { working: true }, runs: [] };
    const shared = shareStructure(previous, next);
    expect(shared).not.toBe(previous);
    expect(shared).toEqual(next);
    expect(shared.activity).toBe(previous.activity);
    expect(shared.runs).toBe(previous.runs);
    expect(shared.items).not.toBe(previous.items);
    expect(shared.items[0]).toBe(previous.items[0]);
    expect(shared.items[1]).not.toBe(previous.items[1]);
    expect(shared.items[1]).toEqual({ id: "2", text: "bc" });
  });

  it("sees added, removed and reordered entries", () => {
    expect(shareStructure({ a: 1 }, { a: 1, b: 2 })).toEqual({ a: 1, b: 2 });
    expect(shareStructure({ a: 1, b: 2 }, { a: 1 })).toEqual({ a: 1 });
    expect(shareStructure({ a: 1, b: undefined }, { a: 1, c: undefined })).toEqual({ a: 1, c: undefined });
    const previous = [{ id: 1 }, { id: 2 }];
    const shared = shareStructure(previous, [{ id: 2 }, { id: 1 }]);
    expect(shared).toEqual([{ id: 2 }, { id: 1 }]);
    expect(shared).not.toBe(previous);
    expect(shareStructure([1, 2], [1, 2, 3])).toEqual([1, 2, 3]);
  });

  it("compares anything but plain arrays and objects by identity", () => {
    const map = new Map([["a", 1]]);
    expect(shareStructure({ m: new Map([["a", 1]]) }, { m: map }).m).toBe(map);
    expect(shareStructure(Number.NaN, Number.NaN)).toBeNaN();
    expect(shareStructure(null, { a: 1 })).toEqual({ a: 1 });
  });
});
