import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vite-plus/test";

import { runFailureOfChat, codexTurnFailureReason, CODEX_TURN_FAILURE_CODES, createCodexTurnFailureOverlay, latestRunCodexFailure, withRunFailure, parseCodexTurnFailureReason, runNativeTurnIds, START_FAILURE_CODE, startFailureReason } from "./codexTurnFailure.ts";
import { replayThreadChat } from "./fixtures.ts";
import { toThreadPreview } from "./threadView.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
// Codex 0.165 through the pinned T3: the run on a refused model, stopped by the launcher with the reason.
const text = fs.readFileSync(path.join(here, "testdata", "codex-0165-model-not-found.json"), "utf8");
const recorded = JSON.parse(text) as { stream: ReadonlyArray<{ projection: { runs: ReadonlyArray<{ id: string }>; attempts: never; providerTurns: never } }> };
const REASON = "Codex ended this turn (modelNotFound): The model `gpt-6.1-sol` does not exist or you do not have access to it.";
/** The same recording with the launcher's reason swapped for a person's Stop. */
const asStopped = JSON.parse(text.replaceAll(JSON.stringify(REASON), JSON.stringify("Run interrupted by user"))) as typeof recorded;

describe("codexTurnFailureReason", () => {
  it("round-trips a failure, and reads nothing else as one", () => {
    const failure = { code: "modelNotFound", message: "The model `gpt-6.1-sol` does not exist or you do not have access to it." };
    expect(codexTurnFailureReason(failure)).toBe(REASON);
    expect(parseCodexTurnFailureReason(codexTurnFailureReason(failure))).toEqual(failure);
    expect(parseCodexTurnFailureReason("Run interrupted by user")).toBeNull();
    expect(parseCodexTurnFailureReason("Interrupt requested")).toBeNull();
    // A code the adapter doesn't read back is no failure: the run stays a stop.
    expect(parseCodexTurnFailureReason("Codex ended this turn (contextWindowExceeded): too long")).toBeNull();
    expect(parseCodexTurnFailureReason(null)).toBeNull();
    expect(CODEX_TURN_FAILURE_CODES).toEqual({ model_not_found: "modelNotFound" });
  });

  it("caps Codex's message", () => {
    expect(codexTurnFailureReason({ code: "modelNotFound", message: "x".repeat(5000) }).length).toBeLessThan(2100);
  });
});

describe("runNativeTurnIds", () => {
  it("names Codex's turn ids for a run, from T3's provider turns", () => {
    const projection = recorded.stream[0]!.projection;
    const [reply, refused] = projection.runs;
    expect(runNativeTurnIds(projection, reply!.id)).toHaveLength(1);
    const ids = runNativeTurnIds(projection, refused!.id);
    expect(ids).toHaveLength(1);
    // The id Codex writes in the rollout's task_complete (`turn_id`), never T3's own.
    expect(ids[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(runNativeTurnIds(projection, "run:none")).toEqual([]);
  });
});

describe("the chat view of a Codex turn T3 couldn't read", () => {
  it("is the failed run with T3's error item, not a stop", () => {
    const chat = replayThreadChat(recorded.stream)!;
    expect(chat.runs.map((run) => [run.status, run.model])).toEqual([
      ["completed", "gpt-5.5"],
      ["failed", "gpt-6.1-sol"],
    ]);
    const refusedRun = chat.runs[1]!.id;
    const ofRun = chat.items.filter((item) => item.runId === refusedRun);
    expect(ofRun.map((item) => item.kind)).not.toContain("interrupt_request");
    expect(ofRun.map((item) => item.kind)).not.toContain("interrupt_result");
    expect(ofRun.find((item) => item.kind === "error")).toMatchObject({
      kind: "error",
      status: "failed",
      failureClass: "provider_error",
      code: "modelNotFound",
      retryable: false,
      message: "The model `gpt-6.1-sol` does not exist or you do not have access to it.",
    });
    expect(chat.activity.working).toBe(false);
  });

  it("control: the same run stopped by a person stays a stop", () => {
    const chat = replayThreadChat(asStopped.stream)!;
    expect(chat.runs.map((run) => run.status)).toEqual(["completed", "interrupted"]);
    const ofRun = chat.items.filter((item) => item.runId === chat.runs[1]!.id).map((item) => item.kind);
    expect(ofRun).toContain("interrupt_request");
    expect(ofRun).not.toContain("error");
  });

  it("keeps the rewritten runs, items and rows while T3's are unchanged", () => {
    const request = { id: "i1", runId: "r1", type: "run_interrupt_request", status: "completed", message: REASON };
    const result = { id: "i2", runId: "r1", type: "run_interrupt_result", status: "interrupted", message: "Run interrupted by user" };
    const projection = {
      runs: [{ id: "r1", status: "interrupted" }],
      turnItems: [request, result],
      visibleTurnItems: [{ position: 0, item: request }, { position: 1, item: result }],
    } as never as Parameters<ReturnType<typeof createCodexTurnFailureOverlay>>[0];
    const overlay = createCodexTurnFailureOverlay();
    const once = overlay(projection);
    const again = overlay({ ...projection });
    expect(once.runs[0]!.status).toBe("failed");
    expect(once.visibleTurnItems.map((row) => row.item.type)).toEqual(["error"]);
    expect(again.runs).toBe(once.runs);
    expect(again.visibleTurnItems[0]).toBe(once.visibleTurnItems[0]);
    // A run still stopping (T3 hasn't settled it) is left as T3 has it.
    const stopping = { ...projection, runs: [{ id: "r1", status: "running" }] } as never as typeof projection;
    expect(createCodexTurnFailureOverlay()(stopping)).toBe(stopping);
  });
});

describe("the failure beside the chat (review follow-ups 4, 5)", () => {
  const raw = recorded.stream[0]!.projection as never as Parameters<typeof latestRunCodexFailure>[0];
  const refusedRun = (recorded.stream[0]!.projection.runs[1] as { id: string }).id;
  const failure = { runId: refusedRun, message: "The model `gpt-6.1-sol` does not exist or you do not have access to it." };

  it("reads the latest run's failure from a projection, a chat view and a preview", () => {
    expect(latestRunCodexFailure(raw)).toEqual(failure);
    expect(runFailureOfChat(replayThreadChat(recorded.stream)!)).toEqual(failure);
    expect(toThreadPreview(raw as never)?.runFailure).toEqual(failure);
    // Control: a person's Stop is no failure anywhere.
    expect(latestRunCodexFailure(asStopped.stream[0]!.projection as never)).toBeNull();
    expect(runFailureOfChat(replayThreadChat(asStopped.stream)!)).toBeNull();
    expect(toThreadPreview(asStopped.stream[0]!.projection as never)?.runFailure ?? null).toBeNull();
  });

  it("turns the shell's stopped latest run into the failure it was, and nothing else", () => {
    const summary = { status: "interrupted", latestRunId: refusedRun, lastError: null };
    expect(withRunFailure(summary, failure)).toEqual({ status: "failed", latestRunId: refusedRun, lastError: failure.message });
    expect(withRunFailure({ ...summary, latestRunId: "run:later" }, failure)).toEqual({ ...summary, latestRunId: "run:later" });
    expect(withRunFailure({ ...summary, status: "running" }, failure)).toEqual({ ...summary, status: "running" });
    expect(withRunFailure(summary, null)).toBe(summary);
  });
});

describe("the chat view of a turn the launcher stopped because the agent never started", () => {
  const NOT_STARTED = "The provider could not start this turn. Retry the turn; if it keeps failing, check the provider setup and server logs.";
  const stream = JSON.parse(text.replaceAll(JSON.stringify(REASON), JSON.stringify(startFailureReason(NOT_STARTED)))).stream as typeof recorded.stream;

  it("is the failed turn with the server's own words, which a retry may help, not a stop", () => {
    const chat = replayThreadChat(stream)!;
    const run = chat.runs.at(-1)!;
    expect(run.status).toBe("failed");
    const ofRun = chat.items.filter((item) => item.runId === run.id);
    expect(ofRun.map((item) => item.kind).filter((kind) => kind.startsWith("interrupt"))).toEqual([]);
    expect(ofRun.find((item) => item.kind === "error")).toMatchObject({ status: "failed", failureClass: "provider_error", code: START_FAILURE_CODE, message: NOT_STARTED, retryable: null });
    expect(runFailureOfChat(chat)).toEqual({ runId: run.id, message: NOT_STARTED });
  });

  it("the roster's row says it failed too", () => {
    const projection = stream.at(-1)!.projection as never;
    const failure = latestRunCodexFailure(projection)!;
    expect(failure.message).toBe(NOT_STARTED);
    expect(withRunFailure({ status: "interrupted", latestRunId: failure.runId, lastError: null }, failure)).toMatchObject({ status: "failed", lastError: NOT_STARTED });
  });
});
