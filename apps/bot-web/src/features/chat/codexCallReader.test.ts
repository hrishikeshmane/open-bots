import { describe, expect, it } from "vite-plus/test";

import { createCodexCallReader } from "./codexCallReader";

const patch = (id: string) => ({ kind: "file-change" as const, paths: [`/b/${id}.md`] });
const until = async (done: () => boolean) => {
  for (let i = 0; i < 200 && !done(); i += 1) await new Promise((resolve) => setTimeout(resolve, 1));
};

describe("createCodexCallReader (review R2)", () => {
  it("a chat with 30 settled patches makes 2 requests, one at a time, and never asks a settled one again", async () => {
    const asked: Array<ReadonlyArray<string>> = [];
    let inFlight = 0;
    let most = 0;
    const results = new Map<string, unknown>();
    const reader = createCodexCallReader({
      ask: async (ids) => {
        asked.push(ids);
        inFlight += 1;
        most = Math.max(most, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 2));
        inFlight -= 1;
        // Half of them the log no longer has: a settled "no such call".
        return Object.fromEntries(ids.map((id, index) => [id, index % 2 === 0 ? patch(id) : null]));
      },
      onResult: (id, result) => results.set(id, result),
      sleep: async () => {},
    });
    const wants = Array.from({ length: 30 }, (_, index) => ({ id: `p${index}`, retry: false }));
    reader.want(wants);
    reader.want(wants);
    await until(() => asked.flat().length >= 30 && inFlight === 0);
    reader.want(wants);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked.length).toBe(2);
    expect(asked.flat().length).toBe(30);
    expect(new Set(asked.flat()).size).toBe(30);
    expect(most).toBe(1);
    expect(results.size).toBeGreaterThan(0);
  });

  it("asks a pending patch or an unreported command again only while unresolved, a bounded number of times", async () => {
    const asked: Array<string> = [];
    let round = 0;
    const reader = createCodexCallReader({
      ask: async (ids) => {
        asked.push(...ids);
        round += 1;
        return Object.fromEntries(ids.map((id) => [id, id === "cmd" ? { kind: "command" as const, exitCode: round >= 2 ? 1 : null, output: null } : null]));
      },
      onResult: () => {},
      sleep: async () => {},
      retries: 2,
    });
    reader.want([{ id: "cmd", retry: true }, { id: "gone", retry: true }, { id: "old", retry: false }]);
    await until(() => asked.filter((id) => id === "gone").length >= 3);
    await new Promise((resolve) => setTimeout(resolve, 20));
    // cmd: resolved on its second ask; gone: 1 + 2 retries; old (settled history): once.
    expect(asked.filter((id) => id === "cmd").length).toBe(2);
    expect(asked.filter((id) => id === "gone").length).toBe(3);
    expect(asked.filter((id) => id === "old").length).toBe(1);
  });

  it("a launcher that can't be asked is not asked again for those calls", async () => {
    let calls = 0;
    const reader = createCodexCallReader({ ask: async () => ((calls += 1), Promise.reject(new Error("down"))), onResult: () => {}, sleep: async () => {} });
    reader.want([{ id: "a", retry: true }]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    reader.want([{ id: "a", retry: true }]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls).toBe(1);
  });
});
