import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { describe, expect, it } from "vite-plus/test";

import { createIndexByKey, createLastMatch, createMatches, firstChange } from "./feedTail";
import { enteringRows, snapshotRows, type RowSnapshot } from "./rowMotion";

/** A small seeded generator (mulberry32). */
function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return { next, int: (below: number) => Math.floor(next() * below) };
}

const KINDS = ["user", "assistant", "caption", "pending", "steps", "approval", "error", "chip"] as const;
let made = 0;
const rowOf = (key: string, kind: (typeof KINDS)[number]): BotFeedRow => ({ key, kind, n: (made += 1) }) as never;

/**
 * Lists as the feed meets them, one change at a time: a streamed chunk (the last rows new objects),
 * a row appended or gone at the end, a page of older rows above, a row taken out of the middle (a
 * card the dock took), a row replaced in place, the same list again, a whole other chat.
 */
function* lists(seed: number, steps: number): Generator<ReadonlyArray<BotFeedRow>> {
  const rng = random(seed);
  let fresh = 0;
  const kind = () => KINDS[rng.int(KINDS.length)]!;
  let rows: Array<BotFeedRow> = Array.from({ length: rng.int(30) }, () => rowOf(`r${(fresh += 1)}`, kind()));
  for (let step = 0; step < steps; step += 1) {
    const roll = rng.next();
    if (roll < 0.35 && rows.length > 0) {
      const from = Math.max(0, rows.length - 1 - rng.int(3));
      rows = [...rows.slice(0, from), ...rows.slice(from).map((row) => rowOf(row.key, rng.int(5) === 0 ? kind() : row.kind))];
    } else if (roll < 0.5) rows = [...rows, rowOf(`r${(fresh += 1)}`, kind())];
    else if (roll < 0.58 && rows.length > 0) rows = rows.slice(0, -1);
    else if (roll < 0.66) rows = [...Array.from({ length: 1 + rng.int(8) }, () => rowOf(`r${(fresh += 1)}`, kind())), ...rows];
    else if (roll < 0.74 && rows.length > 0) {
      const at = rng.int(rows.length);
      rows = [...rows.slice(0, at), ...rows.slice(at + 1)];
    } else if (roll < 0.82 && rows.length > 0) {
      const at = rng.int(rows.length);
      rows = rows.map((row, index) => (index === at ? rowOf(row.key, kind()) : row));
    } else if (roll < 0.9) {
      // The same list, or the same rows in a new list.
      if (rng.int(2) === 0) rows = rows.slice();
    } else if (roll < 0.93) rows = Array.from({ length: rng.int(30) }, () => rowOf(`r${(fresh += 1)}`, kind()));
    else rows = [...rows, ...Array.from({ length: rng.int(4) }, () => rowOf(`r${(fresh += 1)}`, kind()))];
    yield rows;
  }
}

/** The passes as they were before feedTail: every row read on every list. */
const reference = {
  snapshot(rows: ReadonlyArray<BotFeedRow>, previous: RowSnapshot | null) {
    const first = rows.find((row) => row.kind !== "caption")?.key ?? null;
    if (previous !== null && previous.first === first && previous.keys.size === rows.length && rows.every((row) => previous.keys.has(row.key))) return previous;
    return null;
  },
  entering(rows: ReadonlyArray<BotFeedRow>, previous: RowSnapshot, atBottom: boolean) {
    const live = new Set(["pending", "draft", "approval", "question", "secret"]);
    const first = rows.find((row) => row.kind !== "caption")?.key ?? null;
    if (previous.first !== null && first !== previous.first && rows.some((row) => row.key === previous.first)) return [];
    let fresh = 0;
    let opened = 0;
    let anchor = -1;
    rows.forEach((row, index) => {
      if (!previous.keys.has(row.key)) {
        if (row.kind === "steps") opened += 1;
        else fresh += 1;
      } else if (!live.has(row.kind)) anchor = index;
    });
    if ((fresh === 0 && opened === 0) || fresh > 4) return [];
    return rows.filter((row, index) => !previous.keys.has(row.key) && (row.kind === "steps" || (atBottom && index > anchor)));
  },
};

const SEEDS = Array.from({ length: 40 }, (_, index) => index + 1);

describe("feedTail: passes that re-read only the rows that changed", () => {
  it("finds where a list starts to differ by object alone", () => {
    const [a, b, c] = [rowOf("a", "user"), rowOf("b", "user"), rowOf("c", "user")];
    expect(firstChange(null, [a])).toBe(0);
    expect(firstChange([a, b], [a, b])).toBe(2);
    expect(firstChange([a, b], [a, c])).toBe(1);
    expect(firstChange([a, b, c], [a, b])).toBe(2);
    expect(firstChange([a], [a, b])).toBe(1);
    expect(firstChange([a, b], [b, a])).toBe(0);
  });

  it("answers as a pass over every row does, after every change in generated lists", () => {
    let checked = 0;
    for (const seed of SEEDS) {
      const last = { user: createLastMatch<BotFeedRow>((row) => row.kind === "user"), error: createLastMatch<BotFeedRow>((row) => row.kind === "error") };
      const steps = createMatches<BotFeedRow>((row) => row.kind === "steps");
      const indexes = createIndexByKey<BotFeedRow>();
      for (const rows of lists(seed, 300)) {
        expect(last.user(rows), `seed ${seed}`).toBe(rows.findLastIndex((row) => row.kind === "user"));
        expect(last.error(rows), `seed ${seed}`).toBe(rows.findLastIndex((row) => row.kind === "error"));
        expect(steps(rows), `seed ${seed}`).toEqual(rows.flatMap((row, index) => (row.kind === "steps" ? [index] : [])));
        expect(new Map(indexes(rows)), `seed ${seed}`).toEqual(new Map(rows.map((row, index) => [row.key, index])));
        checked += 1;
      }
    }
    expect(checked).toBe(SEEDS.length * 300);
  });

  it("reads every row again when told to (a test that reads more than the row)", () => {
    let wanted = new Set(["b"]);
    const rows = [rowOf("a", "user"), rowOf("b", "user")];
    const matches = createMatches<BotFeedRow>((row) => wanted.has(row.key));
    expect(matches(rows)).toEqual([1]);
    wanted = new Set(["a"]);
    expect(matches(rows)).toEqual([1]);
    expect(matches(rows, true)).toEqual([0]);
  });

  it("the entrance snapshot and the rows that enter match a pass over every row", () => {
    let entered = 0;
    for (const seed of SEEDS) {
      let snapshot: RowSnapshot | null = null;
      for (const rows of lists(seed, 300)) {
        if (snapshot !== null) {
          for (const atBottom of [true, false]) {
            const got = enteringRows(rows, snapshot, atBottom);
            expect(got, `seed ${seed}`).toEqual(reference.entering(rows, snapshot, atBottom));
            entered += got.length;
          }
        }
        const next = snapshotRows(rows, snapshot);
        const kept = reference.snapshot(rows, snapshot);
        // Kept exactly when every row's key was already in it; else a new one of these rows.
        if (kept !== null) expect(next).toBe(kept);
        else {
          expect(next).not.toBe(snapshot);
          expect(next.keys).toEqual(new Set(rows.map((row) => row.key)));
        }
        snapshot = next;
      }
    }
    expect(entered).toBeGreaterThan(200);
  });
});
