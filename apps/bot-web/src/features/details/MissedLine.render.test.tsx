// @vitest-environment jsdom
/**
 * Run now on a missed routine: its line leaves as it runs, and the next missed routine's Run now
 * comes under the pointer. A double-click's second press there would run that one too.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

const run = vi.fn(async (_input: { readonly id: string }) => ({ ok: true }));
vi.mock("../../lib/codexBots", () => ({ runRoutineNowChecked: run }));
vi.mock("../connection/launcher", () => ({ useHostModels: () => null }));
vi.mock("../../lib/limits", () => ({ formatWhen: () => "", keepPaused: vi.fn(), raiseAndResume: vi.fn() }));
const { MissedLine } = await import("./RoutineNotices");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

it("a double-click runs one routine, quiet or not", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const missed = { dueAt: "2026-12-22T08:00:00Z", count: 1 } as never;
  const lines = (quiet: boolean) => ["r1", "r2"].map((id) => <MissedLine environmentId={"env" as never} key={`${id}${quiet}`} missed={missed} nowMs={Date.parse("2026-12-22T09:00:00Z")} onDone={() => {}} quiet={quiet} routine={{ id, title: id, model: null } as never} timeZone="UTC" />);
  for (const quiet of [true, false]) {
    run.mockClear();
    await act(async () => root!.render(<>{lines(quiet)}</>));
    const press = (id: string, nth: number) => act(async () => void document.querySelector(`[data-routine-id=${id}] [data-testid=routine-run-now]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: nth })));
    await press("r1", 1);
    await press("r2", 2);
    expect(run.mock.calls.map(([input]) => input.id)).toEqual(["r1"]);
    await press("r2", 1);
    expect(run.mock.calls.map(([input]) => input.id)).toEqual(["r1", "r2"]);
  }
});
