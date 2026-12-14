// @vitest-environment jsdom
/**
 * An offer's two ways out (qa-3 question 4): "Not now" is the one on the card; "Don't offer
 * again" waits in the card's ⋯, so the card shows one quiet way out, the firmer one a tap away.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { RoutineProposalCard, type RoutineProposalView } from "./ProposalCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});
const settle = (ms = 50) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
const q = (selector: string) => document.querySelector<HTMLElement>(selector);
const view: RoutineProposalView = { title: "Look ahead", prompt: "Look ahead at my day.", summary: "Looks over your day.", when: "Weekdays at 8:30 AM", zone: null, nextRuns: [], perDay: null, where: "In OpenBot's chat" };

async function renderOffer(state: { kind: "ready"; warning: null } | { kind: "creating" } = { kind: "ready", warning: null }) {
  const said: Array<string> = [];
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      createElement(RoutineProposalCard, {
        view,
        state,
        onCreate: () => said.push("create"),
        onNotNow: () => said.push("not-now"),
        dontOffer: { label: "Don't offer again", onSelect: () => said.push("dismissed") },
      }),
    ),
  );
  return said;
}

describe("an offer's ways out", () => {
  it("shows Not now on the card and keeps Don't offer again in its ⋯", async () => {
    const said = await renderOffer();
    expect(q("[data-testid=proposal-not-now]")?.textContent).toBe("Not now");
    expect(document.body.textContent).not.toContain("Don't offer again");
    const more = q("[data-testid=proposal-more]")!;
    expect(more.getAttribute("aria-label")).toBe("More options");
    await act(async () => more.click());
    await settle();
    const item = q("[data-testid=proposal-dont-offer]")!;
    expect(item.textContent).toBe("Don't offer again");
    await act(async () => item.click());
    await settle();
    expect(said).toEqual(["dismissed"]);
  });

  it("Not now answers by itself, and nothing in ⋯ runs while the routine is being made", async () => {
    const said = await renderOffer();
    await act(async () => q("[data-testid=proposal-not-now]")!.click());
    expect(said).toEqual(["not-now"]);
    await act(async () => root?.unmount());
    document.body.innerHTML = "";
    await renderOffer({ kind: "creating" });
    expect(q("[data-testid=proposal-more]")?.hasAttribute("disabled") || q("[data-testid=proposal-more]")?.getAttribute("aria-disabled") === "true" || q("[data-testid=proposal-more]")?.hasAttribute("data-disabled")).toBe(true);
  });

  it("has no ⋯ on a Bot's own proposal (no offer to turn down)", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(createElement(RoutineProposalCard, { view, state: { kind: "ready", warning: null }, onCreate: () => undefined })));
    expect(q("[data-testid=proposal-more]")).toBeNull();
  });
});
