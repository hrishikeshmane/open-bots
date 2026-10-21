// @vitest-environment jsdom
/**
 * Batch approvals (research 25 §5 #8): one docked card listing several asks of one kind. Deny all
 * and Allow all are two visible buttons (never a menu), Enter never answers Allow all, an excluded
 * row is denied when Allow all runs, a row a single card would make you confirm starts excluded,
 * and once answered every row keeps its result until Done. The answers go one by one, in order,
 * through the single cards' respond path.
 */
import type { BatchItemResult, DecisionBatch } from "@open-bots/bot-kit/chat";
import { BatchApproval, type BatchItemView, type BatchPhase } from "@open-bots/bot-ui/chat/BatchApproval";
import { forgetCardMemory } from "@open-bots/bot-ui/lib/cardMemory";
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { ANSWERED_ELSEWHERE, useBatchAnswers } from "./DockBatch";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item = (id: string, extra: Partial<BatchItemView> = {}): BatchItemView => ({
  key: `request:${id}`,
  requestId: id,
  targetLabel: "Path",
  target: `notes/${id}.md`,
  summary: `Write notes/${id}.md`,
  flags: [],
  needsTick: false,
  detail: createElement("pre", { "data-testid": "detail" }, `everything about ${id}`),
  ...extra,
});

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  forgetCardMemory();
});
async function render(props: { items?: ReadonlyArray<BatchItemView>; phase?: BatchPhase; results?: Record<string, BatchItemResult> } = {}) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const onAllowAll = vi.fn((_included: ReadonlySet<string>) => undefined);
  const onDenyAll = vi.fn();
  const onDone = vi.fn();
  await act(async () =>
    root!.render(
      createElement(BatchApproval, {
        batchKey: "batch:request:a",
        title: "Change 3 files?",
        icon: "file",
        items: props.items ?? [item("a"), item("b"), item("c")],
        phase: props.phase ?? { kind: "waiting" },
        results: props.results ?? {},
        onAllowAll,
        onDenyAll,
        onDone,
        position: { index: 0, count: 2 },
        memoryScope: "env|thread",
      }),
    ),
  );
  return { host: host!, onAllowAll, onDenyAll, onDone };
}
const texts = (scope: ParentNode, selector: string) => [...scope.querySelectorAll(selector)].map((element) => element.textContent);

describe("the batch card", () => {
  it("lists every row's target in full, with Deny all and Allow all as two visible buttons", async () => {
    const { host } = await render();
    expect(texts(host, "[data-testid=batch-row-target]")).toEqual(["notes/a.md", "notes/b.md", "notes/c.md"]);
    expect(texts(host, "[data-decision]")).toEqual(["Deny all", "Allow all"]);
    expect(host.querySelector("[data-testid=approval-more], [role=menu]")).toBeNull();
    expect(host.querySelector("[data-testid=dock-count]")?.textContent).toBe("1 of 2");
    // Nothing of the card takes the focus by itself.
    expect(host.contains(document.activeElement)).toBe(false);
  });

  it("an excluded row is denied when Allow all runs, and the card says so", async () => {
    const { host, onAllowAll } = await render();
    const boxes = host.querySelectorAll<HTMLElement>("[data-testid=batch-row-include]");
    await act(async () => boxes[1]!.click());
    expect(host.querySelector("[data-testid=batch-plan]")?.textContent).toBe("Allows 2, denies 1");
    expect(host.querySelectorAll("[data-included=true]")).toHaveLength(2);
    await act(async () => host.querySelector<HTMLElement>("[data-testid=batch-allow-all]")!.click());
    expect([...onAllowAll.mock.calls[0]![0]]).toEqual(["request:a", "request:c"]);
  });

  it("Enter never answers Allow all", async () => {
    const { host, onAllowAll } = await render();
    const allow = host.querySelector<HTMLButtonElement>("[data-testid=batch-allow-all]")!;
    allow.focus();
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => allow.dispatchEvent(enter));
    expect(enter.defaultPrevented).toBe(true);
    expect(onAllowAll).not.toHaveBeenCalled();
  });

  it("a destination a single card would make you tap starts excluded, its warning shown; ticking it includes it", async () => {
    const risky = item("b", { targetLabel: "To", target: "omar@contoso.example", flags: ["First send here"], needsTick: true });
    const { host } = await render({ items: [item("a"), risky] });
    expect(texts(host, "[data-testid=batch-row-flags]")).toEqual(["First send here"]);
    expect(host.querySelector("[data-request-id=b]")?.getAttribute("data-included")).toBe("false");
    await act(async () => host.querySelector<HTMLElement>("[data-request-id=b] [data-testid=batch-row-include]")!.click());
    expect(host.querySelector("[data-request-id=b]")?.getAttribute("data-included")).toBe("true");
  });

  it("with every row excluded, only Deny all works", async () => {
    const { host } = await render({ items: [item("a", { needsTick: true, flags: ["New"] }), item("b", { needsTick: true, flags: ["New"] })] });
    expect(host.querySelector<HTMLButtonElement>("[data-testid=batch-allow-all]")!.disabled).toBe(true);
    expect(host.querySelector<HTMLButtonElement>("[data-testid=batch-deny-all]")!.disabled).toBe(false);
  });

  it("a tap on a row's target shows everything it asks", async () => {
    const { host } = await render();
    expect(host.querySelector("[data-testid=detail]")).toBeNull();
    await act(async () => host.querySelector<HTMLElement>("[data-testid=batch-row-toggle]")!.click());
    expect(host.querySelector("[data-testid=detail]")?.textContent).toBe("everything about a");
  });

  it("answered, every row shows its result and the card stays until Done", async () => {
    const { host, onDone } = await render({ phase: { kind: "done" }, results: { "request:a": { status: "allowed" }, "request:b": { status: "denied" }, "request:c": { status: "failed", reason: "the session ended" } } });
    expect(texts(host, "[data-testid=batch-row-result]")).toEqual(["Allowed", "Denied", "Failed: the session ended"]);
    expect(host.querySelector("[data-testid=batch-summary]")?.textContent).toBe("1 allowed, 1 denied, 1 failed");
    expect(host.querySelector("[data-testid=batch-allow-all]")).toBeNull();
    await act(async () => host.querySelector<HTMLElement>("[data-testid=batch-done]")!.click());
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

describe("answering a batch", () => {
  const row = (id: string) => ({ kind: "approval", key: `request:${id}`, approval: { requestId: id, live: true }, via: "approval", answers: null, toolName: "Write", connector: false });
  const batch = { kind: "batch", key: "batch:request:a", batchKind: "file-change", rows: [row("a"), row("b"), row("c")] } as unknown as DecisionBatch;

  it("answers each item in order through respond, the excluded one denied, and one answered elsewhere is not answered again", async () => {
    const calls: Array<[string, string]> = [];
    const respond = vi.fn(async (requestId: string, decision: string) => {
      calls.push([requestId, decision]);
      return null;
    });
    // "c" was answered by a rule before its turn came.
    const chat = { pending: { approvals: [{ requestId: "a", live: true }, { requestId: "b", live: true }] } };
    let state: ReturnType<typeof useBatchAnswers> | null = null;
    function Probe() {
      const value = useBatchAnswers({ chat: chat as never, respond: respond as never, answer: vi.fn() as never, stop: vi.fn() as never }, null);
      useEffect(() => {
        state = value;
      });
      return null;
    }
    host = document.createElement("div");
    root = createRoot(host);
    await act(async () => root!.render(createElement(Probe)));
    await act(async () => state!.answer(batch, new Set(["request:a", "request:c"])));
    expect(calls).toEqual([
      ["a", "accept"],
      ["b", "decline"],
    ]);
    const held = state!.held[0]!;
    expect(held.phase.kind).toBe("done");
    expect(held.results).toEqual({ "request:a": { status: "allowed" }, "request:b": { status: "denied" }, "request:c": { status: "failed", reason: ANSWERED_ELSEWHERE } });
    // Done (and only once answered) takes it away.
    await act(async () => state!.dismiss(batch.key));
    expect(state!.held).toEqual([]);
  });
});
