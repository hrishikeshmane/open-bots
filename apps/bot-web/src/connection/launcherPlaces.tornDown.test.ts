// @vitest-environment jsdom
/** A page torn down by its test runner while the launcher's stream still lingers: nothing throws on the timer. */
import { AtomRegistry } from "effect/reactivity";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { healthTopic } from "./launcherTopics";

afterEach(() => void vi.unstubAllGlobals());

it("the last reader left just before the page's own functions went: its place is given back all the same", async () => {
  const errors: Array<unknown> = [];
  const caught = (error: unknown) => errors.push(error);
  process.on("uncaughtException", caught);
  try {
    vi.stubGlobal("fetch", async () => new Response(new ReadableStream({ start: () => {} }), { headers: { "content-type": "text/event-stream" } }));
    const free = vi.fn();
    vi.stubGlobal("navigator", { locks: { request: async (_name: string, _how: unknown, run: (lock: object) => Promise<void>) => run({}).then(free) } });
    const record = { environmentId: "e", url: "http://127.0.0.1:4999", token: "t", device: false };
    const off = AtomRegistry.make().subscribe(healthTopic.atom(record, true), () => {}, { immediate: true });
    await new Promise((resolve) => setTimeout(resolve, 150));
    off();
    // As the runner's teardown: they are deleted from the global object, which is the page's window here.
    vi.stubGlobal("removeEventListener", undefined);
    await vi.waitFor(() => expect(free).toHaveBeenCalled(), { timeout: 4_000 });
    expect(errors).toEqual([]);
  } finally {
    process.off("uncaughtException", caught);
  }
});
