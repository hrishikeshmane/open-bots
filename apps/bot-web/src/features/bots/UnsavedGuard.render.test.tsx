// @vitest-environment jsdom
/**
 * Bot settings › Profile with unsaved edits (round 2): every way out asks first. The guard blocks a
 * navigation (another page, the X, Esc, Back) only while the form differs from what was saved, and
 * its dialog's Keep editing stays, Discard goes on.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(HTMLElement.prototype as { getAnimations?: () => Animation[] }).getAnimations ??= () => [];
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const proceed = vi.fn();
const reset = vi.fn();
let options: { shouldBlockFn: () => boolean; enableBeforeUnload: () => boolean } | null = null;
let status: "idle" | "blocked" = "idle";
const router = {};
let guard: (() => boolean) | null = null;
const closeAppModal = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  useBlocker: (given: typeof options) => {
    options = given;
    return status === "blocked" ? { status, proceed, reset } : { status, proceed: undefined, reset: undefined };
  },
  useRouter: () => router,
}));
vi.mock("../../app/shell/appModal", () => ({
  closeAppModal,
  setModalCloseGuard: (given: () => boolean) => {
    guard = given;
    return () => {
      guard = null;
    };
  },
}));

const { baselineAfterMove, formSnapshot, useUnsavedGuard } = await import("./UnsavedGuard");

function Form(props: { readonly dirty: boolean }) {
  return useUnsavedGuard(props.dirty, "Inbox Triage").dialog;
}

let root: Root | null = null;
let host: HTMLDivElement;
const render = (dirty: boolean) =>
  act(() => {
    root ??= createRoot(host);
    root.render(createElement(Form, { dirty }));
  });
const settle = async () => {
  for (let i = 0; i < 3; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
};
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  status = "idle";
  proceed.mockClear();
  reset.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});
const q = (selector: string) => document.querySelector<HTMLElement>(selector);

describe("Profile's unsaved-edits guard", () => {
  it("blocks leaving (and a reload) only while the form has unsaved changes", () => {
    render(false);
    expect(options!.shouldBlockFn()).toBe(false);
    expect(options!.enableBeforeUnload()).toBe(false);
    render(true);
    expect(options!.shouldBlockFn()).toBe(true);
    expect(options!.enableBeforeUnload()).toBe(true);
    expect(q("[data-testid=discard-dialog]")).toBeNull();
  });

  it("asks Discard changes?: Keep editing stays, Discard goes on", async () => {
    status = "blocked";
    render(true);
    await settle();
    expect(q("[data-testid=discard-dialog]")?.textContent).toContain("Discard changes?");
    expect(q("[data-testid=discard-dialog]")?.textContent).toContain("Your edits to Inbox Triage aren't saved yet.");
    act(() => q("[data-testid=discard-keep]")!.click());
    await settle();
    expect(reset).toHaveBeenCalled();
    expect(proceed).not.toHaveBeenCalled();
    act(() => q("[data-testid=discard-confirm]")!.click());
    expect(proceed).toHaveBeenCalledTimes(1);
  });

  it("holds Esc, the X and the backdrop before the modal closes; Discard then closes it unasked", async () => {
    render(false);
    expect(guard!()).toBe(true);
    render(true);
    let allowed: boolean | null = null;
    act(() => {
      allowed = guard!();
    });
    expect(allowed).toBe(false);
    await settle();
    expect(q("[data-testid=discard-dialog]")).not.toBeNull();
    act(() => q("[data-testid=discard-confirm]")!.click());
    expect(closeAppModal).toHaveBeenCalledWith(router);
    // The close it starts isn't held again, nor blocked as a navigation.
    expect(guard!()).toBe(true);
    expect(options!.shouldBlockFn()).toBe(false);
  });

  it("compares the fields and voice as one value", () => {
    expect(formSnapshot({ draft: { name: "A" }, voice: null })).toBe(formSnapshot({ draft: { name: "A" }, voice: null }));
    expect(formSnapshot({ draft: { name: "A" }, voice: null })).not.toBe(formSnapshot({ draft: { name: "B" }, voice: null }));
  });

  it("takes a saved model move into the baseline: the move alone asks nothing, other edits still do (review G2 R3)", () => {
    const old = { instanceId: "claude", model: "opus" };
    const moved = { instanceId: "claude-bots", model: "sonnet" };
    const baseline = formSnapshot({ draft: { name: "A", model: old }, voice: null });
    const after = baselineAfterMove(baseline, moved);
    expect(formSnapshot({ draft: { name: "A", model: moved }, voice: null })).toBe(after);
    expect(formSnapshot({ draft: { name: "B", model: moved }, voice: null })).not.toBe(after);
  });
});
