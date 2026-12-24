// The script client's respond goes through the app's gate (review of fix/tots-qa, required 3):
// `openbots answer` and every other script answer a codex-bots card only as the app's card can.
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";

import { gatedRespond } from "./approvalGate.ts";
import { CODEX_BOTS_INSTANCE_ID, CODEX_OUTSIDE_SANDBOX, type CodexApprovalCheck } from "./codexBots.ts";
import type { ChatPendingApproval, ThreadChatView } from "./types.ts";

// Real-shaped ids (a codex-bots card as T3 gives it).
const REQUEST = (call: string) => `runtime-request:provider:codex:provider-turn:provider-turn%3Aprovider%3Acodex-bots%3Anative-turn%3Aturn%253A019a2b3c-4d5e-7f60-8a9b-0c1d2e3f4a5b:native-request:${call}:7b2f9c1e-3d4a-4b5c-8d6e-9f0a1b2c3d4e`;
const ESCALATED = "call_Esc4lat3dRmRfHome01";
const PROTECTED = "call_PatchAgentsMd02";
const SANDBOXED = "call_SandboxedLs03";
const FOLDER = "/home/sam/.openbots/bots/ana";

const pending = (call: string, requestKind: string): ChatPendingApproval => ({ requestId: REQUEST(call), requestKind, createdAt: "2026-10-29T08:00:00Z", prompt: null, appName: null, options: null, nativeId: call, providerTurnId: null, runId: "run-1", live: true });
const chat = (approval: ChatPendingApproval, instanceId = CODEX_BOTS_INSTANCE_ID) =>
  ({ items: [], pending: { approvals: [approval], questions: [] }, requests: [], model: { instanceId, model: "gpt-5" } }) as unknown as Pick<ThreadChatView, "items" | "pending" | "requests" | "model">;

// The launcher's verdicts (POST /v1/codex-bots/approval-check) for the three calls.
const check: CodexApprovalCheck = async ({ callId }) =>
  callId === ESCALATED
    ? { verdict: "escalated", reason: "the call asks for require_escalated" }
    : callId === PROTECTED
      ? { verdict: "protected", reason: "AGENTS.md is one of the Bot's own files" }
      : callId === SANDBOXED
        ? { verdict: "sandboxed", reason: "runs in the sandbox" }
        : { verdict: "unknown", reason: "no such call" };

function respondOn(view: ReturnType<typeof chat>, gate: CodexApprovalCheck | null = check) {
  const sent: Array<string> = [];
  const respond = gatedRespond<string>({
    instance: () => Effect.succeed(view.model.instanceId),
    chat: () => Effect.succeed(view),
    folder: () => Effect.succeed(FOLDER),
    send: (_thread, requestId, decision) => Effect.sync(() => void sent.push(`${decision} ${requestId}`)),
    check: gate ?? undefined,
    accepted: new Set(),
    refused: (reason) => `REFUSED: ${reason}`,
  });
  const run = (call: string, decision: "accept" | "decline") => Effect.runPromise(Effect.result(respond("thread-1", REQUEST(call), decision)));
  return { sent, run };
}

describe("gatedRespond: the script client answers a codex-bots card only as the app's card can", () => {
  it("refuses an escalated command and a protected-path patch, sending nothing", async () => {
    const escalated = respondOn(chat(pending(ESCALATED, "command")));
    const result = await escalated.run(ESCALATED, "accept");
    expect(result._tag === "Failure" ? result.failure : null).toBe(`REFUSED: ${CODEX_OUTSIDE_SANDBOX}`);
    expect(escalated.sent).toEqual([]);
    const patch = respondOn(chat(pending(PROTECTED, "file-change")));
    const refused = await patch.run(PROTECTED, "accept");
    expect(refused._tag === "Failure" ? refused.failure : null).toMatch(/^REFUSED: This change touches files the Bot can't change: AGENTS\.md/);
    expect(patch.sent).toEqual([]);
  });

  it("allows a sandboxed command, and a decline always goes", async () => {
    const sandboxed = respondOn(chat(pending(SANDBOXED, "command")));
    expect((await sandboxed.run(SANDBOXED, "accept"))._tag).toBe("Success");
    expect(sandboxed.sent).toEqual([`accept ${REQUEST(SANDBOXED)}`]);
    const escalated = respondOn(chat(pending(ESCALATED, "command")));
    expect((await escalated.run(ESCALATED, "decline"))._tag).toBe("Success");
    expect(escalated.sent).toEqual([`decline ${REQUEST(ESCALATED)}`]);
  });

  it("without the launcher's verdict a codex-bots accept is refused; another instance's card isn't asked", async () => {
    const blind = respondOn(chat(pending(SANDBOXED, "command")), null);
    expect((await blind.run(SANDBOXED, "accept"))._tag).toBe("Failure");
    expect(blind.sent).toEqual([]);
    const claude = respondOn(chat(pending(SANDBOXED, "command"), "claude-bots"), null);
    expect((await claude.run(SANDBOXED, "accept"))._tag).toBe("Success");
  });
});

describe("gatedRespond: a script never allows a Claude Bot's card for the session", () => {
  it("refuses it for an edit and a command alike, sending nothing; Allow once goes", async () => {
    for (const kind of ["file-change", "command"]) {
      const view = chat(pending("call_1", kind), "claude-bots");
      const sent: Array<string> = [];
      const respond = gatedRespond<string>({ instance: () => Effect.succeed(view.model.instanceId), chat: () => Effect.succeed(view), folder: () => Effect.succeed(FOLDER), send: (_thread, _request, decision) => Effect.sync(() => void sent.push(decision)), check: undefined, accepted: new Set(), refused: (reason) => reason });
      expect((await Effect.runPromise(Effect.result(respond("thread-1", REQUEST("call_1"), "acceptForSession"))))._tag, kind).toBe("Failure");
      expect(sent).toEqual([]);
      await Effect.runPromise(respond("thread-1", REQUEST("call_1"), "accept"));
      expect(sent).toEqual(["accept"]);
    }
  });
});

describe("gatedRespond: what an Allow reads first", () => {
  const io = (instanceId: string, over: Partial<Parameters<typeof gatedRespond<string>>[0]> = {}) => {
    const calls: Array<string> = [];
    const view = chat(pending(ESCALATED, "command"), instanceId);
    const respond = gatedRespond<string>({
      instance: () => Effect.sync(() => (calls.push("instance"), instanceId)),
      chat: () => Effect.sync(() => (calls.push("chat"), view)),
      folder: () => Effect.succeed(FOLDER),
      send: (_thread, _request, decision) => Effect.sync(() => void calls.push(decision)),
      check,
      accepted: new Set(),
      refused: (reason) => reason,
      ...over,
    });
    return { calls, run: (decision: "accept" | "acceptForSession") => Effect.runPromise(Effect.result(respond("thread-1", REQUEST(ESCALATED), decision))) };
  };

  it("asks whose chat it is before every Allow once, and reads the whole chat for a codex-bots one", async () => {
    const claude = io("claude-bots");
    await claude.run("accept");
    await claude.run("accept");
    expect(claude.calls).toEqual(["instance", "accept", "instance", "accept"]);
    const codex = io(CODEX_BOTS_INSTANCE_ID);
    expect((await codex.run("accept"))._tag).toBe("Failure");
    expect(codex.calls).toEqual(["instance", "chat"]);
  });

  it("sends nothing when whose chat it is can't be read", async () => {
    const lost = io("claude-bots", { instance: () => Effect.fail("not connected") });
    expect((await lost.run("accept"))._tag).toBe("Failure");
    expect(lost.calls).toEqual([]);
  });

  it("checks an Allow for the session against the whole chat, whoever's it is", async () => {
    const claude = io("claude-bots");
    expect((await claude.run("acceptForSession"))._tag).toBe("Failure");
    expect(claude.calls).toEqual(["chat"]);
  });
});
