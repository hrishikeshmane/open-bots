// @vitest-environment jsdom
/**
 * Two lists asking one chat's preview for different reasons never fetch it in turn forever (qa-2
 * d-14: the Tasks page froze the tab). Tasks asks a waiting card's chat with the card's request and,
 * for a routine that finished there today, without it; the cache kept one revision per chat, so each
 * answer made the other ask fetch again. A chat T3 already holds answers at once, so the loop never
 * left the microtask queue and the tab hung.
 */
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const fetches: Array<{ readonly pendingRequestId: string | null; readonly notBefore: string | null }> = [];
/** Past this many fetches it is a loop: the mock stops answering, so the test ends either way. */
const LOOP = 200;
vi.mock("../../connection/client", () => ({ t3: { thread: { fetchPreview: "fetchPreview" } } }));
vi.mock("../../lib/commands", () => ({
  runCommand: (_command: unknown, input: { readonly pendingRequestId: string | null; readonly notBefore: string | null }) => {
    fetches.push({ pendingRequestId: input.pendingRequestId, notBefore: input.notBefore });
    if (fetches.length > LOOP) return new Promise(() => {});
    // A chat the browser already holds: the answer is there at once (adapter `fetchPreview`).
    return Promise.resolve({ ok: true, value: { messageId: "m", role: "assistant", text: "Which days?", at: null, fromUser: false, streaming: false, pending: input.pendingRequestId ? { requestId: input.pendingRequestId } : null } });
  },
}));

const { requestPreview, usePreviewScope, usePreviewVersion } = await import("./previews");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Ask = { readonly completedAt: number | null; readonly request: string | null };

/** `useTasks`'s effect: on every preview that arrives, ask again for each row's chat. */
function Asker(props: { readonly threadId: string; readonly asks: ReadonlyArray<Ask> }) {
  usePreviewScope();
  const version = usePreviewVersion();
  useEffect(() => {
    for (const ask of props.asks) requestPreview("env" as never, props.threadId as never, ask.completedAt, ask.request);
  }, [version, props.asks, props.threadId]);
  return null;
}

async function settle(threadId: string, asks: ReadonlyArray<Ask>) {
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Asker asks={asks} threadId={threadId} />));
  for (let round = 0; round < 5; round += 1) await act(async () => await new Promise((resolve) => setTimeout(resolve, 0)));
  act(() => root.unmount());
}

afterEach(() => {
  fetches.length = 0;
});

describe("one chat's preview, asked with and without its card", () => {
  const completed = Date.parse("2026-12-13T21:00:00.000Z");

  it("fetches once for the card and once at most besides, then rests", { timeout: 5_000 }, async () => {
    await settle("meal-home", [
      { completedAt: completed, request: "card-1" },
      { completedAt: completed, request: null },
    ]);
    expect(fetches.length).toBeLessThanOrEqual(2);
    expect(fetches[0]?.pendingRequestId).toBe("card-1");
  });

  it("rests when a side chat's card is asked by the sidebar (no run time) and by Tasks (its run time)", { timeout: 5_000 }, async () => {
    await settle("side-chat", [
      { completedAt: null, request: "card-2" },
      { completedAt: completed, request: "card-2" },
    ]);
    expect(fetches.length).toBeLessThanOrEqual(2);
  });

  it("still fetches again for a newer run, and for a new card", { timeout: 5_000 }, async () => {
    await settle("busy-chat", [{ completedAt: completed, request: null }]);
    await settle("busy-chat", [{ completedAt: completed + 60_000, request: null }]);
    await settle("busy-chat", [{ completedAt: completed + 60_000, request: "card-3" }]);
    expect(fetches.map((fetch) => fetch.pendingRequestId)).toEqual([null, null, "card-3"]);
  });
});
