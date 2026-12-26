import { describe, expect, it } from "vite-plus/test";

import { runFailureOfChat, withRunFailure } from "./codexTurnFailure.ts";
import { createGateStopOverlay, GATE_STOP_CODE, gateStopWords, latestRunGateStop } from "./gateStop.ts";
import { toThreadPreview } from "./threadView.ts";

const WORDS = "Your Bots' safety settings were missing, so this didn't start. OpenBots writes them again by itself, usually within a minute.";
const NOTICE = `UserPromptSubmit operation blocked by hook:\n${WORDS}\n\nOriginal prompt: Please do it.`;
const notice = (runId: string, message: string) => ({ id: `n-${runId}`, runId, type: "system_notice", status: "completed", message });
const projection = (items: ReadonlyArray<object>, runs: ReadonlyArray<object> = [{ id: "r1", ordinal: 1, status: "completed" }]) =>
  ({ runs, turnItems: items, visibleTurnItems: items.map((item, position) => ({ position, item })), messages: [{ id: "m1", role: "user", text: "Please do it.", createdBy: "user", streaming: false, updatedAt: "2026-12-24T00:00:00.000Z" }] }) as never as Parameters<ReturnType<typeof createGateStopOverlay>>[0];

describe("a turn the Bots' gate stopped", () => {
  it("reads the gate's words, not the command Claude Code quotes before them, nor the person's message after", () => {
    expect(gateStopWords(NOTICE)).toBe(WORDS);
    expect(gateStopWords(`UserPromptSubmit operation blocked by hook:\n[node x || echo 'Your Bots' safety settings couldn't be checked' >&2]: ${WORDS}`)).toBe(WORDS);
    // A person's own hook, a notice of another kind, and a message that quotes the words.
    expect(gateStopWords("UserPromptSubmit operation blocked by hook:\nNot today")).toBeNull();
    expect(gateStopWords(WORDS)).toBeNull();
    expect(gateStopWords(`UserPromptSubmit operation blocked by hook:\nNot today\n\nOriginal prompt: ${WORDS}`)).toBeNull();
    expect(gateStopWords(null)).toBeNull();
  });

  it("is a failed run with an error item that says why; the rewritten objects stay the same ones", () => {
    const overlay = createGateStopOverlay();
    const raw = projection([notice("r1", NOTICE)]);
    const seen = overlay(raw);
    expect(seen.runs[0]!.status).toBe("failed");
    expect(seen.visibleTurnItems[0]!.item).toMatchObject({ type: "error", status: "failed", failure: { code: GATE_STOP_CODE, message: WORDS, retryable: true } });
    const again = overlay({ ...raw });
    expect(again.runs[0]).toBe(seen.runs[0]);
    expect(again.visibleTurnItems[0]).toBe(seen.visibleTurnItems[0]);
  });

  it("leaves every other run as it is: a healthy projection is the same object back", () => {
    const raw = projection([notice("r1", "Compacted.")]);
    expect(createGateStopOverlay()(raw)).toBe(raw);
    const both = createGateStopOverlay()(projection([notice("r1", NOTICE)], [{ id: "r1", ordinal: 1, status: "completed" }, { id: "r2", ordinal: 2, status: "completed" }]));
    expect(both.runs.map((run) => run.status)).toEqual(["failed", "completed"]);
  });

  it("says so in plain words when the server finds no gate file: its own names a path", () => {
    const item = { id: "e1", runId: "r1", type: "error", status: "failed", failure: { class: "provider_error", code: null, retryable: false, message: "Claude could not read the --settings launch argument at /home/x/.openbots/control/bots-gate/gate.json: ENOENT" } };
    const seen = createGateStopOverlay()(projection([item], [{ id: "r1", ordinal: 1, status: "failed" }]));
    const failure = (seen.turnItems[0] as unknown as { failure: { message: string; code: string } }).failure;
    expect(failure.code).toBe(GATE_STOP_CODE);
    expect(failure.message).toMatch(/^Your Bots' safety settings couldn't be checked/);
    expect(failure.message).not.toContain("/home");
    // Another settings file is a person's own.
    const own = projection([{ ...item, failure: { ...item.failure, message: "Claude could not read the --settings launch argument at /home/x/mine.json: ENOENT" } }]);
    expect(createGateStopOverlay()(own)).toBe(own);
  });

  it("beside the chat: the row that says completed is that failure, only for its latest run and once it is over", () => {
    const raw = projection([notice("r1", NOTICE)]);
    const failure = { runId: "r1", message: WORDS, code: GATE_STOP_CODE };
    expect(latestRunGateStop(raw)).toEqual(failure);
    expect(toThreadPreview(raw)?.runFailure).toEqual(failure);
    expect(runFailureOfChat({ runs: [{ id: "r1", ordinal: 1, status: "failed" }], items: [{ kind: "error", runId: "r1", code: GATE_STOP_CODE, message: WORDS }] } as never)).toEqual(failure);
    const row = { status: "completed", latestRunId: "r1", lastError: null, lastErrorCode: null };
    expect(withRunFailure(row, failure)).toEqual({ status: "failed", latestRunId: "r1", lastError: WORDS, lastErrorCode: GATE_STOP_CODE });
    expect(withRunFailure({ ...row, latestRunId: "r2" }, failure)).toEqual({ ...row, latestRunId: "r2" });
    expect(withRunFailure({ ...row, status: "running" }, failure)).toEqual({ ...row, status: "running" });
    // The next message ran: the chat is well again.
    expect(latestRunGateStop(projection([notice("r1", NOTICE)], [{ id: "r1", ordinal: 1, status: "completed" }, { id: "r2", ordinal: 2, status: "completed" }]))).toBeNull();
  });
});
