// @vitest-environment jsdom
/**
 * The composer is only for writing (docs/design/simplify-v04.md changes 2 and 3): no mic (voice is
 * not built), no approval-mode menu in a Bot's chat (a Bot always asks first, and the menu could
 * change nothing), while a raw chat keeps its mode menu because there it is a real choice.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";

const { Composer } = await import("./Composer");

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= Observer as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function render(props: { readonly phone: boolean; readonly runtimeLocked: boolean }) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      createElement(Composer, {
        botName: "Chief of Staff",
        phone: props.phone,
        running: false,
        canSteer: false,
        canAttachImages: true,
        userTexts: [],
        onSend: async () => true,
        onStop: () => undefined,
        model: { label: "Sonnet", provider: "Bots (Claude)", choices: [], current: "claude-bots/sonnet" },
        runtimeMode: "approval-required",
        runtimeLocked: props.runtimeLocked,
        onRuntimeMode: () => undefined,
        // A raw chat picks its model; a Bot's is its own.
        ...(props.runtimeLocked ? {} : { onModel: () => undefined }),
      }),
    ),
  );
  return host;
}

describe("the composer at rest", () => {
  for (const phone of [false, true]) {
    it(`has no mic (${phone ? "phone" : "desktop"})`, () => {
      const view = render({ phone, runtimeLocked: true });
      expect(view.querySelector('[aria-label="Voice coming soon"]')).toBeNull();
      expect(view.textContent ?? "").not.toMatch(/Voice/);
      expect(view.querySelector("[data-testid=composer-send]")).not.toBeNull();
    });
  }

  it("has no approval-mode menu in a Bot's chat (it always asks first)", () => {
    const view = render({ phone: false, runtimeLocked: true });
    expect(view.querySelector("[data-testid=mode-chip]")).toBeNull();
    expect(view.textContent ?? "").not.toMatch(/Ask first|Supervised/);
    // Nor a model control that can't change it (calm-ui §1.6): the Bot panel names its model.
    expect(view.querySelector("[data-testid=model-chip]")).toBeNull();
    expect(view.querySelector("[data-testid=composer]")?.getAttribute("data-model")).toMatch(/^Sonnet/);
  });

  it("keeps the mode menu in a raw chat, where it changes something", () => {
    const view = render({ phone: false, runtimeLocked: false });
    const chip = view.querySelector("[data-testid=mode-chip]");
    expect(chip).not.toBeNull();
    expect(chip!.getAttribute("aria-label")).toBe("Approvals: Asks first");
  });

  it("draws the model as T3's ghost composer control, not a filled chip", () => {
    const chip = render({ phone: false, runtimeLocked: false }).querySelector("[data-testid=model-chip]")!;
    expect(chip.getAttribute("aria-label")?.startsWith("Model: Sonnet")).toBe(true);
    expect(chip.querySelector("[data-composer-control-icon]")).not.toBeNull();
  });
});
