import { describe, expect, it } from "vite-plus/test";

import { DraftTurnError, runDraftTurn, type DraftTurnOps } from "./draftTurn.ts";
import type { ThreadView } from "./threadView.ts";

const MODEL = { instanceId: "fake", model: "default" };
const INPUT = { workspaceRoot: "/state/drafts/abc", title: "Describe a Bot", model: MODEL, prompt: "[open-bots describe]\n…", timeoutMs: 10_000, pollMs: 100 };

type Request = ThreadView["requests"][number];
type Item = Partial<ThreadView["items"][number]> & { readonly id: string; readonly type: string };

const view = (runStatus: string | null, extra: { messages?: ThreadView["messages"]; requests?: ReadonlyArray<Request>; items?: ReadonlyArray<Item> } = {}): ThreadView =>
  ({ threadId: "t-1", runStatus, running: runStatus !== null, messages: extra.messages ?? [], requests: extra.requests ?? [], items: extra.items ?? [] }) as never;

/** A server whose chat shows `views` in turn (the last one repeats), recording every call. */
function stub(views: ReadonlyArray<ThreadView | Error>, overrides: Partial<DraftTurnOps> = {}) {
  const calls: Array<string> = [];
  let clock = 0;
  let index = 0;
  const ops: DraftTurnOps = {
    ensureProject: async (input) => (calls.push(`ensureProject ${input.workspaceRoot}`), "p-1"),
    launchThread: async (input) => (calls.push(`launchThread ${input.projectId} ${input.model.instanceId}`), "t-1"),
    thread: async () => {
      const next = views[Math.min(index, views.length - 1)]!;
      index += 1;
      if (next instanceof Error) throw next;
      return next;
    },
    respond: async (_thread, requestId, decision) => void calls.push(`respond ${requestId} ${decision}`),
    declineSecret: async (_thread, itemId) => void calls.push(`declineSecret ${itemId}`),
    interrupt: async () => void calls.push("interrupt"),
    nativeIds: async () => (calls.push("nativeIds"), ["s-1"]),
    deleteThread: async (threadId) => void calls.push(`deleteThread ${threadId}`),
    deleteProject: async (projectId) => void calls.push(`deleteProject ${projectId}`),
    sleep: async (ms) => void (clock += ms),
    now: () => clock,
    ...overrides,
  };
  return { ops, calls };
}

describe("runDraftTurn", () => {
  it("declines every approval, cancels a question and a secret, reads the last reply, then deletes the chat and the project", async () => {
    const approval: Request = { id: "r-1", kind: "command", status: "pending", decision: null };
    const question: Request = { id: "r-2", kind: "user_input", status: "pending", decision: null };
    const { ops, calls } = stub([
      view(null),
      view("running", { requests: [approval], items: [{ id: "i-1", type: "secret_request", secretStatus: "pending" }] }),
      view("running", { requests: [approval, question] }),
      view("completed", {
        messages: [
          { id: "m-0", role: "user", text: "[open-bots describe]" },
          { id: "m-1", role: "assistant", text: "Let me think." },
          { id: "m-2", role: "assistant", text: '{"name":"Garden Helper"}' },
          { id: "m-3", role: "assistant", text: "  " },
        ],
        requests: [{ ...approval, status: "resolved", decision: "decline" }, { ...question, status: "resolved", decision: "cancel" }],
      }),
    ]);
    const result = await runDraftTurn(ops, INPUT);
    expect(result).toEqual({ reply: '{"name":"Garden Helper"}', projectId: "p-1", threadId: "t-1", nativeIds: ["s-1"] });
    expect(calls).toEqual([
      "ensureProject /state/drafts/abc",
      "launchThread p-1 fake",
      "respond r-1 decline",
      "declineSecret i-1",
      "respond r-2 cancel",
      "nativeIds",
      "deleteThread t-1",
      "deleteProject p-1",
    ]);
  });

  it("interrupts at the timeout and fails with the ids, after deleting the chat and the project", async () => {
    const { ops, calls } = stub([view("running")]);
    const error = await runDraftTurn(ops, { ...INPUT, timeoutMs: 1_000 }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DraftTurnError);
    expect((error as DraftTurnError).message).toBe("it took longer than 1 s");
    expect((error as DraftTurnError).draft).toEqual({ projectId: "p-1", threadId: "t-1", nativeIds: ["s-1"] });
    expect(calls.slice(-4)).toEqual(["interrupt", "nativeIds", "deleteThread t-1", "deleteProject p-1"]);
  });

  it("fails a run that didn't complete, or completed without a reply, and still cleans up", async () => {
    for (const [final, message] of [
      [view("failed"), "the turn failed"],
      [view("completed", { messages: [{ id: "m-0", role: "user", text: "hi" }] }), "the reply was empty"],
    ] as const) {
      const { ops, calls } = stub([final]);
      await expect(runDraftTurn(ops, INPUT)).rejects.toThrow(message);
      expect(calls.slice(-2)).toEqual(["deleteThread t-1", "deleteProject p-1"]);
    }
  });

  it("a chat that never started deletes the project it made, and a failed read still deletes both", async () => {
    const refused = stub([view(null)], { launchThread: async () => Promise.reject(new Error("instance is disabled")) });
    const error = (await runDraftTurn(refused.ops, INPUT).catch((caught: unknown) => caught)) as DraftTurnError;
    expect(error.message).toBe("the server didn't start the chat (instance is disabled)");
    expect(error.draft).toEqual({ projectId: "p-1", threadId: null, nativeIds: [] });
    expect(refused.calls).toEqual(["ensureProject /state/drafts/abc", "deleteProject p-1"]);

    const lost = stub([new Error("socket closed")], { deleteThread: async () => Promise.reject(new Error("gone")) });
    await expect(runDraftTurn(lost.ops, INPUT)).rejects.toThrow("the server didn't show the chat (socket closed)");
    expect(lost.calls.slice(-2)).toEqual(["nativeIds", "deleteProject p-1"]);
  });
});
