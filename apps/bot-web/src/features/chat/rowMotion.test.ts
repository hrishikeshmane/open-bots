import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { describe, expect, it } from "vite-plus/test";

import { animateRowEntrance, departures, enteringRows, MAX_ENTERING_ROWS, readRowMotion, snapshotRows, type RowMotion } from "./rowMotion";

// Only `kind` and `key` matter to the rules; the rest of each row is never read.
const row = (kind: BotFeedRow["kind"], key: string) => ({ kind, key }) as BotFeedRow;
const keys = (rows: ReadonlyArray<BotFeedRow>) => rows.map((entry) => entry.key);

const caption = row("caption", "caption:d1");
const user = row("user", "user:1");
const reply = row("assistant", "assistant:1");
const pending = row("pending", "pending");

describe("which chat rows animate in", () => {
  it("animates what lands after the last row you had, while you are at the bottom", () => {
    const before = [caption, user, reply];
    const after = [...before, row("user", "user:2"), pending];
    expect(keys(enteringRows(after, snapshotRows(before), true))).toEqual(["user:2", "pending"]);
    // Scrolled up: the pill says "New messages" instead.
    expect(enteringRows(after, snapshotRows(before), false)).toEqual([]);
    // The same rows again: nothing.
    expect(enteringRows(after, snapshotRows(after), true)).toEqual([]);
  });

  it("counts rows landing above the pending row or a waiting card as arrivals", () => {
    const working = [caption, user, pending];
    expect(keys(enteringRows([caption, user, row("chip", "chip:memory"), pending], snapshotRows(working), true))).toEqual(["chip:memory"]);
    // A card replaces the pending row; Send replaces the card with its outcome (and the run goes on).
    const asking = [caption, user, row("draft", "request:a")];
    expect(keys(enteringRows(asking, snapshotRows(working), true))).toEqual(["request:a"]);
    expect(keys(enteringRows([caption, user, row("outcome", "outcome:a"), pending], snapshotRows(asking), true))).toEqual(["outcome:a", "pending"]);
    // Two cards, the first answered: its outcome lands above the one still waiting.
    const two = [caption, user, row("approval", "request:a"), row("approval", "request:b")];
    expect(keys(enteringRows([caption, user, row("outcome", "outcome:a"), row("approval", "request:b")], snapshotRows(two), true))).toEqual(["outcome:a"]);
  });

  it("never animates the fold bot-kit inserts above a settled reply", () => {
    const working = [caption, user, reply, pending];
    expect(enteringRows([caption, user, row("worked", "worked:r1"), reply], snapshotRows(working), true)).toEqual([]);
  });

  it("reveals an opened step list wherever it is, scrolled up or not", () => {
    const settled = [caption, user, row("worked", "worked:r1"), reply, row("user", "user:2"), row("assistant", "assistant:2")];
    const opened = [caption, user, row("worked", "worked:r1"), row("steps", "steps:i1"), reply, row("user", "user:2"), row("assistant", "assistant:2")];
    expect(keys(enteringRows(opened, snapshotRows(settled), false))).toEqual(["steps:i1"]);
    // A run that interleaves text and tools opens many lists at once: all of them reveal.
    const groups = Array.from({ length: MAX_ENTERING_ROWS + 3 }, (_, index) => row("steps", `steps:g${index}`));
    expect(enteringRows([...settled.slice(0, 3), ...groups, ...settled.slice(3)], snapshotRows(settled), true)).toHaveLength(groups.length);
  });

  it("skips history paging and sync bursts", () => {
    const page = [caption, user, reply];
    // Older rows prepended (the caption stays first, the first message moves down).
    const paged = [caption, row("user", "user:0"), row("assistant", "assistant:0"), row("steps", "steps:i0"), user, reply];
    expect(enteringRows(paged, snapshotRows(page), true)).toEqual([]);
    const burst = Array.from({ length: MAX_ENTERING_ROWS + 1 }, (_, index) => row("chip", `chip:${index}`));
    expect(enteringRows([...page, ...burst], snapshotRows(page), true)).toEqual([]);
    expect(enteringRows([...page, ...burst.slice(0, MAX_ENTERING_ROWS)], snapshotRows(page), true)).toHaveLength(MAX_ENTERING_ROWS);
  });

  it("keeps the snapshot while only contents change", () => {
    const before = snapshotRows([caption, user, reply]);
    expect(snapshotRows([caption, user, row("assistant", "assistant:1")], before)).toBe(before);
    expect(snapshotRows([caption, user, reply, pending], before)).not.toBe(before);
    expect(snapshotRows([caption, user, row("outcome", "outcome:1")], before).keys.has("outcome:1")).toBe(true);
  });

  it("tells a resolved card (its footprint is held) from other rows leaving", () => {
    const asking = snapshotRows([caption, user, row("approval", "request:a")]);
    expect(departures(asking, snapshotRows([caption, user, pending]))).toEqual({ any: true, card: true, disclosure: false });
    expect(departures(asking, snapshotRows([caption, user, row("outcome", "outcome:a"), pending]))).toEqual({ any: true, card: true, disclosure: false });
    const working = snapshotRows([caption, user, reply, pending]);
    expect(departures(working, snapshotRows([caption, user, row("worked", "worked:r1"), reply]))).toEqual({ any: true, card: false, disclosure: false });
    expect(departures(working, working)).toEqual({ any: false, card: false, disclosure: false });
    expect(departures(working, snapshotRows([caption, user, reply, pending, row("chip", "chip:x")]))).toEqual({ any: false, card: false, disclosure: false });
    // Closing a fold or a quiet chip takes only its step lists and revealed reply away: instant.
    const open = snapshotRows([caption, user, row("worked", "worked:r1"), row("steps", "steps:i1"), row("steps", "steps:i2"), reply]);
    expect(departures(open, snapshotRows([caption, user, row("worked", "worked:r1"), reply]))).toEqual({ any: true, card: false, disclosure: true });
    const quiet = snapshotRows([caption, row("worked", "worked:q"), row("steps", "steps:q1"), row("assistant", "assistant:q"), row("chip", "chip:q")]);
    expect(departures(quiet, snapshotRows([caption, row("chip", "chip:q")]))).toEqual({ any: true, card: false, disclosure: true });
  });

  it("animates the first message of an empty chat", () => {
    expect(keys(enteringRows([caption, user, pending], snapshotRows([]), true))).toEqual(["caption:d1", "user:1", "pending"]);
  });
});

describe("readRowMotion", () => {
  /** The browser globals readRowMotion reads, with these token values on :root. */
  const withTokens = <T>(tokens: Record<string, string>, run: () => T): T => {
    const scope = globalThis as Record<string, unknown>;
    const names = ["window", "document", "getComputedStyle", "CSS"] as const;
    const saved = names.map((name) => [name, Object.getOwnPropertyDescriptor(scope, name)] as const);
    const root = {};
    const set = (name: string, value: unknown) => Object.defineProperty(scope, name, { configurable: true, writable: true, value });
    set("document", { documentElement: root });
    set("window", { matchMedia: () => ({ matches: false }) });
    set("CSS", { supports: () => true });
    set("getComputedStyle", (element: unknown) => ({ direction: "ltr", getPropertyValue: (name: string) => (element === root ? (tokens[name] ?? "") : "") }));
    try {
      return run();
    } finally {
      for (const [name, descriptor] of saved) {
        if (descriptor === undefined) delete scope[name];
        else Object.defineProperty(scope, name, descriptor);
      }
    }
  };
  const read = (tokens: Record<string, string>) => {
    const motion = withTokens(tokens, () => readRowMotion({} as HTMLElement));
    return { enter: motion.enterMs, reveal: motion.revealMs, spring: motion.springMs, rise: motion.rise, riseLg: motion.riseLg, popFrom: motion.popFrom };
  };
  const expected = { enter: 200, reveal: 150, spring: 440, rise: 4, riseLg: 8, popFrom: 0.8 };

  it("reads durations in milliseconds whether the CSS says 200ms or the minified .2s (B1)", () => {
    expect(read({ "--duration-enter": "200ms", "--duration-reveal": "150ms", "--duration-spring": "440ms", "--motion-rise": "4px", "--motion-rise-lg": "8px", "--motion-pop-from": "0.8" })).toEqual(expected);
    expect(read({ "--duration-enter": ".2s", "--duration-reveal": ".15s", "--duration-spring": ".44s", "--motion-rise": "4px", "--motion-rise-lg": "8px", "--motion-pop-from": ".8" })).toEqual(expected);
  });

  it("falls back to theme.css's values when a token is missing", () => {
    expect(read({})).toEqual(expected);
  });
});

describe("how a chat row arrives", () => {
  const motion = (overrides: Partial<RowMotion> = {}): RowMotion => ({
    reduced: false,
    rtl: false,
    enterMs: 200,
    revealMs: 150,
    easeOut: "ease-out",
    rise: 4,
    riseLg: 8,
    springMs: 440,
    spring: "ease-out",
    popFrom: 0.8,
    arriveMs: 280,
    sendRise: 16,
    sendFrom: 0.9,
    replyFrom: 0.94,
    ...overrides,
  });
  const enter = (row: Partial<BotFeedRow> & { readonly kind: BotFeedRow["kind"] }, settings?: Partial<RowMotion>) => {
    const calls: Array<{ readonly frames: ReadonlyArray<Keyframe>; readonly timing: KeyframeAnimationOptions }> = [];
    const node = { style: {} as CSSStyleDeclaration, animate: (frames: ReadonlyArray<Keyframe>, timing: KeyframeAnimationOptions) => calls.push({ frames, timing }), querySelector: () => null } as unknown as HTMLElement;
    animateRowEntrance(node, { key: "k", ...row } as BotFeedRow, motion(settings));
    return { origin: node.style.transformOrigin, from: calls[0]?.frames[0], duration: calls[0]?.timing.duration };
  };

  it("your message sent here leaves the composer: rising and growing from its bottom-end corner", () => {
    expect(enter({ kind: "user", local: "sending" } as never)).toEqual({ origin: "bottom right", from: { opacity: 0, transform: "translateY(16px) scale(0.9)" }, duration: 280 });
    expect(enter({ kind: "user", local: "sending" } as never, { rtl: true }).origin).toBe("bottom left");
  });

  it("your message from another window or device only rises", () => {
    expect(enter({ kind: "user", local: null } as never)).toEqual({ origin: undefined, from: { opacity: 0, transform: "translateY(8px) scale(1)" }, duration: 200 });
  });

  it("a reply's first bubble grows from its top-start corner, streaming or not; the next ones fade", () => {
    expect(enter({ kind: "assistant", streaming: true, header: { at: null } } as never)).toEqual({ origin: "top left", from: { opacity: 0, transform: "scale(0.94)" }, duration: 280 });
    expect(enter({ kind: "assistant", streaming: false, header: { at: null } } as never, { rtl: true }).origin).toBe("top right");
    expect(enter({ kind: "assistant", streaming: true, header: null } as never)).toEqual({ origin: undefined, from: { opacity: 0 }, duration: 200 });
  });

  it("under reduced motion every arrival only fades", () => {
    for (const row of [{ kind: "user", local: "sending" }, { kind: "assistant", streaming: true, header: { at: null } }]) {
      expect(enter(row as never, { reduced: true })).toEqual({ origin: undefined, from: { opacity: 0 }, duration: 200 });
    }
  });
});
