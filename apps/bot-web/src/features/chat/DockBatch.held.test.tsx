// @vitest-environment jsdom
/** A batch whose row waits for a command to end: taken back there, the rows after it aren't answered either. */
import type { DecisionBatch } from "@open-bots/bot-kit/chat";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vite-plus/test";

import { useBatchAnswers } from "./DockBatch";
import { TAKEN_BACK } from "./heldCards";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("stops at the row that was taken back, and says it isn't answered", async () => {
  const ids = ["r1", "r2", "r3"];
  const batch = { kind: "batch", key: "b", batchKind: "file-change", rows: ids.map((id) => ({ kind: "approval", key: id, via: "approval", approval: { requestId: id }, toolName: null, connector: false })) } as unknown as DecisionBatch;
  const answered: Array<string> = [];
  const controller = {
    chat: { pending: { approvals: ids.map((requestId) => ({ requestId, live: true })) } },
    respond: async (requestId: string) => (answered.push(requestId), requestId === "r2" ? TAKEN_BACK : null),
  } as never;
  let batches: ReturnType<typeof useBatchAnswers> | null = null;
  function Probe() {
    batches = useBatchAnswers(controller, null);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Probe)));
  await act(async () => batches!.answer(batch, new Set(ids)));
  expect(answered).toEqual(["r1", "r2"]);
  expect(batches!.held[0]).toMatchObject({ phase: { kind: "done" }, results: { r1: { status: "allowed" }, r2: { status: "open" } } });
  expect(batches!.held[0]!.results.r3).toBeUndefined();
  await act(async () => root.unmount());
});
