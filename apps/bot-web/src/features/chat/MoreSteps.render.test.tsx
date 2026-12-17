// @vitest-environment jsdom
/** "N more steps" under a long chat's collapsed work group (research 29 R7, T3 #26240). */
import type { StepRow } from "@open-bots/bot-kit/chat";
import { StepList } from "@open-bots/bot-ui/chat/FeedRows";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

import { foldSummary } from "./FeedRow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const step = (id: string, extra: Partial<StepRow> = {}): StepRow => ({ key: `step:${id}`, itemId: id, icon: "command", label: "Ran", mono: "ls", detail: null, markdown: false, status: "ok", app: null, durationMs: null, ...extra });

function mount(steps: ReadonlyArray<StepRow>, onLoadMore?: (anchorId: string) => Promise<string | null>) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(createElement(StepList, { steps, summary: null, onLoadMore })));
  return { host, more: () => host.querySelector<HTMLButtonElement>("[data-testid=more-steps]"), unmount: () => act(() => root.unmount()) };
}

describe("StepList: a collapsed group's \"N more steps\"", () => {
  it("shows the count under the group's first step and loads by its anchor", async () => {
    let finish: (error: string | null) => void = () => {};
    const onLoadMore = vi.fn((_anchorId: string) => new Promise<string | null>((resolve) => (finish = resolve)));
    const view = mount([step("a", { deferred: { more: 211, anchorId: "a" } }), step("b")], onLoadMore);
    const rows = [...view.host.querySelectorAll("[data-status], [data-testid=more-steps]")];
    // Right after the anchor, before the next step.
    expect(rows.map((row) => row.getAttribute("data-testid") ?? "step")).toEqual(["step", "more-steps", "step"]);
    expect(view.more()?.textContent).toBe("211 more steps");
    act(() => view.more()!.click());
    expect(onLoadMore).toHaveBeenCalledWith("a");
    expect(view.more()?.textContent).toBe("Loading 211 more steps…");
    expect(view.more()?.getAttribute("data-state")).toBe("loading");
    // A second tap while it loads asks nothing more.
    act(() => view.more()!.click());
    expect(onLoadMore).toHaveBeenCalledTimes(1);
    await act(async () => finish("Work history changed. Retry loading it."));
    expect(view.more()?.textContent).toBe("Couldn't load 211 more steps · Try again");
    act(() => view.more()!.click());
    expect(onLoadMore).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it("stays loading once loaded, until the steps replace it", async () => {
    const view = mount([step("a", { deferred: { more: 3, anchorId: "a" } })], async () => null);
    await act(async () => view.more()!.click());
    expect(view.more()?.getAttribute("data-state")).toBe("loading");
    view.unmount();
  });

  it("says one step, and shows nothing without a loader or a deferred step", () => {
    const one = mount([step("a", { deferred: { more: 1, anchorId: "a" } })], async () => null);
    expect(one.more()?.textContent).toBe("1 more step");
    one.unmount();
    const noLoader = mount([step("a", { deferred: { more: 4, anchorId: "a" } })]);
    expect(noLoader.more()).toBeNull();
    noLoader.unmount();
    const plain = mount([step("a"), step("b")], async () => null);
    expect(plain.more()).toBeNull();
    plain.unmount();
  });
});

describe("foldSummary with a collapsed group", () => {
  it("says the hidden steps after what it shows", () => {
    expect(foldSummary([step("a", { label: "Read", mono: "day-001.md", deferred: { more: 159, anchorId: "a" } })])).toBe("Read day-001.md and 159 more steps");
    expect(foldSummary([step("a", { label: "Read", mono: "x.md" })])).toBe("Read x.md");
  });

  it("says an edit of the Bot's memory in plain words, and any other file by its name", () => {
    expect(foldSummary([step("a", { icon: "edit", label: "Edited", mono: "USER.md", files: ["USER.md"] })])).toBe("Updated what it knows about you");
    expect(foldSummary([step("a", { icon: "edit", label: "Edited", mono: "MEMORY.md", files: ["MEMORY.md"] })])).toBe("Memory updated");
    expect(foldSummary([step("a", { icon: "edit", label: "Edited", mono: "notes.md", files: ["out/notes.md"] })])).toBe("Edited notes.md");
    // An edit that didn't finish says so with the file's name.
    expect(foldSummary([step("a", { icon: "edit", label: "Couldn't edit", mono: "USER.md", files: ["USER.md"] })])).toBe("Couldn't edit USER.md");
  });

  it("never says a command the person denied was run", () => {
    // `/script approval`: Allow once on the note, Deny on the `rm -rf`.
    const note = step("a", { icon: "app", label: "Created a note", mono: null, app: { slug: "notes", label: "Notes" } as StepRow["app"] });
    const denied = step("b", { label: "Declined", mono: "rm -rf ./tmp/exports", status: "neutral", declined: "declined" });
    expect(foldSummary([note, denied])).toBe("Used Notes integration and declined a command");
  });

  it("never says a command the provider refused before it started was run", () => {
    // A locked-down Bot: Claude Code refused the Bash call ("No such tool available").
    const refused = step("b", { icon: "command", label: "Couldn't run", mono: "touch", status: "fail", refused: true });
    expect(foldSummary([refused])).toBe("Couldn't run touch");
    expect(foldSummary([step("a", { label: "Read", mono: "x.md", icon: "read" }), refused])).toBe("Read 1 file and couldn't run a command");
  });
});
