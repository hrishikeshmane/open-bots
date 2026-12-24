/** A pick that shows before it is saved: when it stops speaking for the record, and what waits for it. */
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { dropPick, forgetPicks, holdPick, holdStands, modelPickLanded, pickHold, SAVED_HOLD_MS, type PickHold, type PickSources } from "./pickHolds";

const saved: PickHold = { value: "new", wanted: ["new", "new"], before: ["old", "old"], passing: [], run: async () => ({ ok: true, value: undefined }) };
type Ended = { ok: true; value: PickSources } | { ok: false; error: string };

/** A pick whose save ends when the test says. */
function pick(value: string, input: { slug?: string; field?: "model" | "fallback"; refresh?: () => Promise<void> } = {}) {
  let end: (result: Ended) => void = () => undefined;
  const save = vi.fn(() => new Promise<Ended>((resolve) => (end = resolve)));
  const hold = holdPick({ environmentId: "env", slug: input.slug ?? "ana", field: input.field ?? "model", value, wanted: [value], save, refresh: input.refresh ?? (async () => undefined) });
  return { hold, save, end: (result: Ended = { ok: true, value: ["old"] }) => end(result) };
}
const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
const shown = (slug = "ana", environmentId = "env") => pickHold(environmentId, slug, "model")?.value ?? null;

afterEach(() => {
  forgetPicks();
  vi.useRealTimers();
});

describe("holdStands", () => {
  it("while it is being saved, whatever the record says", () => {
    expect(holdStands({ ...saved, before: null }, ["other", "other"])).toBe(true);
    expect(holdStands({ ...saved, before: null }, ["new", "new"])).toBe(true);
  });
  it("once saved, until every place has it", () => {
    expect(holdStands(saved, ["old", "old"])).toBe(true);
    expect(holdStands(saved, ["old", "new"])).toBe(true);
    expect(holdStands(saved, ["new", "new"])).toBe(false);
  });
  it("not over a change made elsewhere", () => {
    expect(holdStands(saved, ["other", "new"])).toBe(false);
  });
  it("over an earlier quick pick that reaches the record late", () => {
    const last = { ...saved, passing: [["first", "first"]] };
    expect(holdStands(last, ["first", "new"])).toBe(true);
    expect(holdStands(last, ["new", "new"])).toBe(true);
    expect(holdStands(last, ["other", "new"])).toBe(false);
  });
});

describe("holdPick", () => {
  it("keeps each computer's Bots apart", () => {
    pick("new");
    expect(shown()).toBe("new");
    expect(shown("ben")).toBeNull();
    expect(shown("ana", "env-2")).toBeNull();
  });

  it("saves one at a time per Bot, the model and the fallback in turn; another Bot doesn't wait", async () => {
    const model = pick("new");
    const fallback = pick("spare", { field: "fallback" });
    const other = pick("new", { slug: "ben" });
    void model.hold.run();
    void fallback.hold.run();
    void other.hold.run();
    await turn();
    expect([model.save, fallback.save, other.save].map((save) => save.mock.calls.length)).toEqual([1, 0, 1]);
    model.end();
    await turn();
    expect(fallback.save).toHaveBeenCalledTimes(1);
  });

  it("saves once however often it is asked", async () => {
    const { hold, save, end } = pick("new");
    const both = [hold.run(), hold.run()];
    await turn();
    end();
    await Promise.all(both);
    await hold.run();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("a save that throws is a failed one, with words a person can use", async () => {
    const hold = holdPick({ environmentId: "env", slug: "ana", field: "model", value: "new", wanted: ["new"], save: async () => { throw new TypeError("Cannot read properties of undefined"); }, refresh: async () => undefined });
    expect(await hold.run()).toEqual({ ok: false, error: "Couldn't save it. Try again." });
    expect(shown()).toBeNull();
  });

  it("a saved pick the record never catches up with goes after a while, once the record was read again", async () => {
    vi.useFakeTimers();
    const refresh = vi.fn(async () => undefined);
    const { hold, end } = pick("new", { refresh });
    const run = hold.run();
    await vi.advanceTimersByTimeAsync(0);
    end();
    await run;
    await vi.advanceTimersByTimeAsync(SAVED_HOLD_MS - 1);
    expect(shown()).toBe("new");
    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(shown()).toBeNull();
  });
});

describe("a later pick", () => {
  it("is not dropped with the one before it, and that one's wait ends quietly", async () => {
    vi.useFakeTimers();
    const refresh = vi.fn(async () => undefined);
    const first = pick("first", { refresh });
    const run = first.hold.run();
    await vi.advanceTimersByTimeAsync(0);
    first.end();
    await run;
    const old = pickHold("env", "ana", "model")!;
    pick("last");
    dropPick("env", "ana", "model", old);
    expect(shown()).toBe("last");
    await vi.advanceTimersByTimeAsync(SAVED_HOLD_MS);
    expect(refresh).not.toHaveBeenCalled();
    expect(shown()).toBe("last");
  });
});

describe("modelPickLanded", () => {
  it("is null at once with no model pick (a fallback's holds nothing back)", () => {
    expect(modelPickLanded("env", "ana")).toBeNull();
    pick("spare", { field: "fallback" });
    expect(modelPickLanded("env", "ana")).toBeNull();
  });

  it("saves a pick still in line, waits for a later one too, and says the model it moved to", async () => {
    const first = pick("first");
    const landed = modelPickLanded("env", "ana")!;
    let model: unknown = "waiting";
    void landed.then((value) => (model = value));
    await turn();
    expect(first.save).toHaveBeenCalledTimes(1);
    const last = pick("last");
    void last.hold.run();
    first.end();
    await turn();
    expect(model).toBe("waiting");
    last.end();
    await turn();
    expect(model).toBe("last");
  });

  it("says null after a failed save", async () => {
    const { end } = pick("new");
    const landed = modelPickLanded("env", "ana")!;
    await turn();
    end({ ok: false, error: "It broke." });
    expect(await landed).toBeNull();
  });
});
