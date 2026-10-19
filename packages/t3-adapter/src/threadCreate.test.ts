import { describe, expect, it } from "vite-plus/test";

import { isSameCreatedThread, isThreadAlreadyExists } from "./threadCreate.ts";

const ID = "thread-1";
// What the client sees for a repeated thread.create since T3 .3348 (ws.ts dispatchCommand's error).
const repeated = {
  _tag: "OrchestrationV2DispatchCommandError",
  commandType: "thread.create",
  message: `Thread ${ID} already exists. Use a new thread id.`,
  detail: `Thread ${ID} already exists. Use a new thread id.`,
  cause: { _tag: "OrchestratorThreadAlreadyExistsError", threadId: ID },
};

describe("a retried thread.create (the Bot's home thread, a recorded chat id)", () => {
  it("knows the server's 'already exists' for this id, by message or by its cause's tag", () => {
    expect(isThreadAlreadyExists(repeated, ID)).toBe(true);
    expect(isThreadAlreadyExists({ ...repeated, message: "x", detail: undefined }, ID)).toBe(true);
    expect(isThreadAlreadyExists({ _tag: "OrchestrationV2DispatchCommandError", message: `Thread ${ID} already exists. Use a new thread id.` }, ID)).toBe(true);
  });

  it("is not fooled by another id, another failure, or nothing", () => {
    expect(isThreadAlreadyExists(repeated, "thread-2")).toBe(false);
    expect(isThreadAlreadyExists({ _tag: "OrchestrationV2DispatchCommandError", message: "Project not found" }, ID)).toBe(false);
    expect(isThreadAlreadyExists(null, ID)).toBe(false);
    const loop: Record<string, unknown> = { message: "no" };
    loop.cause = loop;
    expect(isThreadAlreadyExists(loop, ID)).toBe(false);
  });

  it("counts as created only when the thread that exists is ours: same project, title, runtime mode and model instance, not deleted", () => {
    const wanted = { projectId: "p1", title: "Chief of Staff", runtimeMode: "approval-required", modelSelection: { instanceId: "claude-bots" } };
    const ours = { ...wanted, deletedAt: null };
    expect(isSameCreatedThread(ours, wanted)).toBe(true);
    expect(isSameCreatedThread({ ...ours, projectId: "p2" }, wanted)).toBe(false);
    expect(isSameCreatedThread({ ...ours, title: "Someone else" }, wanted)).toBe(false);
    expect(isSameCreatedThread({ ...ours, runtimeMode: "full-access" }, wanted)).toBe(false);
    expect(isSameCreatedThread({ ...ours, modelSelection: { instanceId: "codex" } }, wanted)).toBe(false);
    expect(isSameCreatedThread({ ...ours, deletedAt: "2026-10-19T00:00:00Z" }, wanted)).toBe(false);
    expect(isSameCreatedThread(null, wanted)).toBe(false);
  });
});
