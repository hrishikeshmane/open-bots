import { describe, expect, it } from "vite-plus/test";

import { FIRST_ROWS, MEASURE_CAP, TAIL_ROWS, mountedRows, nextSpan, spanAt } from "./feedWindow";

// Rows 100px tall, 10px apart: row i spans [110 i, 110 i + 100].
const top = (index: number) => index * 110;
const bottom = (index: number) => index * 110 + 100;

describe("spanAt", () => {
  it("finds the rows a range meets", () => {
    expect(spanAt(100, top, bottom, 0, 500)).toEqual({ from: 0, to: 4 });
    expect(spanAt(100, top, bottom, 1000, 1500)).toEqual({ from: 9, to: 13 });
  });
  it("takes the rows on either side of a gap, and the end rows past either end", () => {
    expect(spanAt(100, top, bottom, 102, 108)).toEqual({ from: 0, to: 1 });
    expect(spanAt(100, top, bottom, -900, -100)).toEqual({ from: 0, to: 0 });
    expect(spanAt(100, top, bottom, 20_000, 21_000)).toEqual({ from: 99, to: 99 });
    expect(spanAt(0, top, bottom, 0, 100)).toBeNull();
  });
});

describe("nextSpan", () => {
  const need = { from: 10, to: 20 };
  const want = { from: 5, to: 25 };
  const slack = { from: 0, to: 30 };
  it("places a window that has none", () => {
    expect(nextSpan(null, need, want, slack)).toEqual(want);
  });
  it("stays while the view is well inside it", () => {
    expect(nextSpan({ from: 6, to: 24 }, need, want, slack)).toBeNull();
  });
  it("moves when the view nears an end, and shrinks when it reaches too far", () => {
    expect(nextSpan({ from: 12, to: 30 }, need, want, slack)).toEqual(want);
    expect(nextSpan({ from: 0, to: 40 }, need, want, slack)).toEqual(want);
  });
  it("only widens while text is selected", () => {
    expect(nextSpan({ from: 0, to: 40 }, need, want, slack, true)).toBeNull();
    expect(nextSpan({ from: 12, to: 18 }, need, want, slack, true)).toEqual({ from: 5, to: 25 });
    expect(nextSpan({ from: 12, to: 40 }, need, want, slack, true)).toEqual({ from: 5, to: 40 });
  });
});

describe("mountedRows", () => {
  const keyAt = (index: number) => `row:${index}`;
  const count = (flags: Uint8Array) => flags.reduce((sum, flag) => sum + flag, 0);
  it("before the first measure, renders the newest rows; a short chat renders whole", () => {
    expect(count(mountedRows({ count: 30, span: null, keyAt, measured: () => false, pinned: () => false }))).toBe(30);
    const long = mountedRows({ count: 2000, span: null, keyAt, measured: () => false, pinned: () => false });
    expect(count(long)).toBe(FIRST_ROWS);
    expect(long[1999]).toBe(1);
    expect(long[0]).toBe(0);
  });
  it("renders the window, the newest rows and pinned rows; measured rows outside empty", () => {
    const flags = mountedRows({ count: 2000, span: { from: 100, to: 120 }, keyAt, measured: () => true, pinned: (key) => key === "row:7" });
    expect(count(flags)).toBe(21 + TAIL_ROWS + 1);
    expect(flags[7]).toBe(1);
    expect(flags[99]).toBe(0);
    expect(flags[1999 - TAIL_ROWS]).toBe(0);
  });
  it("renders rows never measured once (a page of history), but not a whole long chat at once", () => {
    const page = mountedRows({ count: 2000, span: { from: 100, to: 120 }, keyAt, measured: (key) => Number(key.slice(4)) >= 50, pinned: () => false });
    expect(page[0]).toBe(1);
    expect(page[49]).toBe(1);
    const many = mountedRows({ count: 2000, span: { from: 1900, to: 1999 }, keyAt, measured: (key) => Number(key.slice(4)) > MEASURE_CAP + 10, pinned: () => false });
    expect(many[0]).toBe(0);
  });
});
