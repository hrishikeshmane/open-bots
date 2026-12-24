// @vitest-environment jsdom
/**
 * The bring-in offer after the chat's first reply: one quiet line that opens the card again, there
 * until it is answered, and one tap to dismiss. A card in use never folds under the person's hands.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const flow = vi.hoisted(() => ({ state: { step: "idle" } as { step: string; error?: string }, looked: 0 }));
vi.mock("./useBringIn", () => ({ useBringIn: () => ({ ready: true, state: flow.state, look: async () => void (flow.looked += 1), bring: async () => undefined }) }));
vi.mock("./parts", () => ({ OutcomeLines: () => null }));
vi.mock("../../connection/control", () => ({ useIsPhoneCredential: () => false }));
vi.mock("@tanstack/react-router", () => ({ Link: (props: Record<string, unknown>) => createElement("a", props) }));

const { BringInOffer } = await import("./BringInOffer");

let root: Root;
let host: HTMLElement;
let dismissed = 0;
beforeEach(() => {
  flow.state = { step: "idle" };
  flow.looked = 0;
  dismissed = 0;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const draw = (folded: boolean) => act(() => root.render(createElement(BringInOffer, { folded, onDismiss: () => void (dismissed += 1) })));
const step = () => host.querySelector<HTMLElement>("[data-testid=bring-in-offer]")?.dataset.step ?? null;
const tap = (id: string) => act(() => host.querySelector<HTMLElement>(`[data-testid=${id}]`)!.click());

describe("the bring-in offer once a reply has come", () => {
  it("is one line, reads nothing, and a tap opens the card again with the keyboard on it", () => {
    draw(false);
    expect(step()).toBe("idle");
    draw(true);
    expect(step()).toBe("folded");
    expect(host.querySelectorAll("p")).toHaveLength(0);
    tap("bring-in-offer-open");
    expect(step()).toBe("idle");
    expect(flow.looked).toBe(0);
    expect(document.activeElement).toBe(host.querySelector("[data-testid=bring-in-offer-look]"));
  });

  it("is dismissed with one tap on the line", () => {
    draw(true);
    tap("bring-in-offer-not-now");
    expect(dismissed).toBe(1);
    expect(host.querySelector("[data-testid=bring-in-offer-not-now]")?.getAttribute("aria-label")).toBe("Not now");
  });

  it("never folds a card that is reading, or that says why it couldn't", () => {
    for (const state of [{ step: "looking" }, { step: "error", error: "Couldn't read it." }]) {
      flow.state = state;
      draw(true);
      expect(step()).toBe(state.step);
    }
  });
});
