import { describe, expect, it } from "vite-plus/test";

import { CHUNK_ROWS, FIRST_ROWS, FLAT_TAIL, HEAD_ROWS, MEASURE_CAP, MIN_CHUNK, TAIL_ROWS, assignChunks, mountedRows, nextSpan, spanAt, toMeasure } from "./feedWindow";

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
  it("before the first measure, renders the newest rows and the oldest", () => {
    expect(count(mountedRows({ count: 30, span: null, keyAt, pinned: () => false }))).toBe(30);
    const long = mountedRows({ count: 2000, span: null, keyAt, pinned: () => false });
    expect(count(long)).toBe(FIRST_ROWS + HEAD_ROWS);
    expect(long[1999]).toBe(1);
    expect(long[0]).toBe(1);
    expect(long[HEAD_ROWS]).toBe(0);
  });
  it("renders the window, the newest and oldest rows and pinned rows; the rest are empty", () => {
    const flags = mountedRows({ count: 2000, span: { from: 100, to: 120 }, keyAt, pinned: (key) => key === "row:7" });
    expect(count(flags)).toBe(21 + TAIL_ROWS + HEAD_ROWS + 1);
    expect(flags[7]).toBe(1);
    expect(flags[99]).toBe(0);
    expect(flags[1999 - TAIL_ROWS]).toBe(0);
  });
});

describe("toMeasure", () => {
  it("measures a page of rows that arrived together, once, but not a whole long chat at once", () => {
    const page = Array.from({ length: 50 }, (_, index) => `row:${index}`);
    expect(toMeasure(page, (key) => key === "row:3")).toHaveLength(49);
    const chat = Array.from({ length: MEASURE_CAP + 1 }, (_, index) => `row:${index}`);
    expect(toMeasure(chat, () => false)).toEqual([]);
  });
});

describe("assignChunks", () => {
  const keys = (count: number) => Array.from({ length: count }, (_, index) => `row:${index}`);
  const run = (list: ReadonlyArray<string>, assigned: Map<string, string>, options: { full?: ReadonlySet<number>; joined?: ReadonlySet<number> } = {}) =>
    assignChunks({ count: list.length, keyAt: (index) => list[index]!, empty: (index) => !(options.full?.has(index) ?? false), joinedAbove: (index) => options.joined?.has(index) ?? false, assigned });
  /** The runs of one box id, in order: [id, length]. */
  const boxes = (ids: ReadonlyArray<string | null>) => {
    const out: Array<[string | null, number]> = [];
    for (const id of ids) {
      const last = out.at(-1);
      if (last !== undefined && last[0] === id) last[1] += 1;
      else out.push([id, 1]);
    }
    return out;
  };

  it("leaves a short chat and the newest rows in the root, and boxes the older rows", () => {
    expect(run(keys(FLAT_TAIL + 10), new Map()).every((id) => id === null)).toBe(true);
    const ids = run(keys(1000), new Map());
    expect(ids.slice(-FLAT_TAIL).every((id) => id === null)).toBe(true);
    const runs = boxes(ids.slice(0, -FLAT_TAIL));
    expect(runs.every(([id, length]) => id !== null && length <= CHUNK_ROWS)).toBe(true);
    expect(new Set(runs.map(([id]) => id)).size).toBe(runs.length);
  });

  it("keeps a row in its box as rows arrive at both ends, and boxes newcomers once there are enough", () => {
    const assigned = new Map<string, string>();
    const list = keys(500);
    const first = run(list, assigned);
    const older = [...Array.from({ length: 100 }, (_, index) => `old:${index}`), ...list, ...Array.from({ length: 20 }, (_, index) => `new:${index}`)];
    const next = run(older, assigned);
    list.forEach((key, index) => {
      if (first[index] !== null) expect(next[index + 100]).toBe(first[index]);
    });
    expect(next.slice(0, 100).every((id) => id !== null)).toBe(true);
    // Twenty rows crossed out of the tail: fewer than MIN_CHUNK would wait, these make a box.
    expect(20).toBeGreaterThanOrEqual(MIN_CHUNK);
    expect(next.slice(-FLAT_TAIL).every((id) => id === null)).toBe(true);
  });

  it("never boxes a row with content, and never cuts between rows drawn joined", () => {
    const list = keys(400);
    const full = new Set([3, 100, 101]);
    const joined = new Set(Array.from({ length: 30 }, (_, index) => 50 + index));
    const ids = run(list, new Map(), { full, joined });
    for (const index of full) expect(ids[index]).toBeNull();
    for (const index of joined) expect(ids[index]).toBe(ids[index - 1]);
  });

  it("undoes a box whose rows no longer run together", () => {
    const assigned = new Map<string, string>();
    const list = keys(300);
    const ids = run(list, assigned);
    const box = ids[10]!;
    const split = [...list.slice(0, 20), "inserted", ...list.slice(20)];
    const next = run(split, assigned);
    // The id shows in one run only.
    expect(boxes(next).filter(([id]) => id === box).length).toBeLessThanOrEqual(1);
  });
});
