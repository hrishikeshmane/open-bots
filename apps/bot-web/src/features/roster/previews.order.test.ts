/**
 * The sidebar's previews never wait behind a long list's (qa-4 e-10: with 517 rows on Tasks the
 * sidebar's rows stayed blank, two fetches at a time shared by every list). A row on screen in the
 * sidebar asks first; anything else keeps its turn.
 */
import { describe, expect, it, vi } from "vite-plus/test";

/** Each fetch the queue starts, in order, with the way to answer it. */
const started: Array<{ readonly threadId: string; readonly answer: () => void }> = [];
vi.mock("../../connection/client", () => ({ t3: { thread: { fetchPreview: "fetchPreview" } } }));
vi.mock("../../lib/commands", () => ({
  runCommand: (_command: unknown, input: { readonly threadId: string }) =>
    new Promise((resolve) => started.push({ threadId: input.threadId, answer: () => resolve({ ok: true, value: null }) })),
}));

const { requestPreview } = await import("./previews");

/** Answers the oldest fetch not yet answered, and lets the queue start the next. */
let answered = 0;
async function answerOne() {
  started[answered++]!.answer();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("previews: who goes first", () => {
  it("fetches a sidebar row's preview next, ahead of 300 a long list asked for before it", async () => {
    for (let index = 0; index < 300; index += 1) requestPreview("env" as never, `task-${index}` as never, 1, null);
    // The sidebar asks for one Bot on screen, and for one a long list already asked for.
    requestPreview("env" as never, "sidebar-bot" as never, 1, null, true);
    requestPreview("env" as never, "task-250" as never, 1, null, true);
    expect(started.map((fetch) => fetch.threadId)).toEqual(["task-0", "task-1"]);
    await answerOne();
    await answerOne();
    expect(started.slice(2).map((fetch) => fetch.threadId)).toEqual(["task-250", "sidebar-bot"]);
    // The long list's own asks keep their order after them.
    await answerOne();
    expect(started.at(-1)?.threadId).toBe("task-2");
  });
});
