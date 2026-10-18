import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vite-plus/test";

import { replayMismatch, replayThreadStream } from "./fixtures.ts";

/**
 * Recorded with the script client's `recordThread` against the pinned T3 and the fake agent:
 * a thread launched without a message, then `/approve first` (accepted) and a queued
 * `/approve second` (declined). A T3 bump that changes the wire breaks this test first.
 */
const recording = JSON.parse(
  fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "testdata", "fake-approvals.json"), "utf8"),
) as { stream: ReadonlyArray<unknown>; final: Record<string, unknown> };

describe("replayThreadStream", () => {
  it("replays a recorded stream into the same view as the recorded final state", () => {
    expect(replayMismatch(recording.stream, recording.final)).toBeNull();
    const view = replayThreadStream(recording.stream);
    expect(view?.assistantText).toContain("Approved.");
    expect(view?.assistantText).toContain("Denied.");
    expect(view?.requests.map((request) => request.decision)).toEqual(["accept", "decline"]);
    expect(view?.running).toBe(false);
    expect(view?.items.some((item) => item.type === "approval_request")).toBe(true);
  });

  it("stops after `upTo` items", () => {
    const first = replayThreadStream(recording.stream, 1);
    expect(first?.runStatus).toBeNull();
    expect(first?.messages).toEqual([]);
    expect(replayThreadStream([])).toBeNull();
  });

  it("reports where a replay and a final state differ", () => {
    const final = structuredClone(recording.final) as { messages: Array<{ text: string }> };
    final.messages[0]!.text = "tampered";
    expect(replayMismatch(recording.stream, final)).toMatch(/^messages\.0\.text/);
  });
});
