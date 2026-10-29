// @vitest-environment jsdom
/**
 * The composer in a room (rooms phase 1, R8 and R10): no model chip (each member keeps its own
 * Bot's model), `@` offers the members by mention name and Enter picks one, and the cost line sits
 * in the bottom row.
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

function render(phone = false) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const sent: Array<string> = [];
  act(() =>
    root!.render(
      createElement(Composer, {
        botName: "Launch crew",
        phone,
        running: false,
        canSteer: false,
        canAttachImages: false,
        userTexts: [],
        onSend: async (text: string) => {
          sent.push(text);
          return true;
        },
        onStop: () => undefined,
        runtimeMode: "approval-required",
        runtimeLocked: true,
        mentions: [
          { mention: "ChiefOfStaff", name: "Chief of Staff" },
          { mention: "Writer", name: "Writer" },
        ],
        footer: "Goes to Chief of Staff · 0 of 200k tokens today",
      }),
    ),
  );
  return { view: host, sent };
}

const type = (field: HTMLTextAreaElement, value: string) => {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(field, value);
    field.setSelectionRange(value.length, value.length);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

describe("the composer in a room", () => {
  it("has no model chip, and shows the cost line", () => {
    const { view } = render();
    expect(view.querySelector('[data-testid="model-chip"]')).toBeNull();
    expect(view.querySelector('[data-testid="composer-footer"]')?.textContent).toBe("Goes to Chief of Staff · 0 of 200k tokens today");
  });

  it("offers the members after @, and Enter picks one instead of sending", () => {
    const { view, sent } = render();
    const field = view.querySelector<HTMLTextAreaElement>('[data-testid="composer-input"]')!;
    type(field, "Ask @wr");
    const choices = [...view.querySelectorAll('[data-testid="mention-choice"]')].map((choice) => choice.textContent);
    // The name once; the mention only when it reads differently (design review nit).
    expect(choices).toEqual(["Writer"]);
    act(() => {
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(field.value).toBe("Ask @Writer ");
    expect(sent).toEqual([]);
    expect(view.querySelector('[data-testid="mention-list"]')).toBeNull();
  });

  it("shows the name alone when the mention is the name without spaces (\"ChiefOfStaff\")", () => {
    const { view } = render();
    type(view.querySelector<HTMLTextAreaElement>('[data-testid="composer-input"]')!, "@ch");
    expect([...view.querySelectorAll('[data-testid="mention-choice"]')].map((choice) => choice.textContent)).toEqual(["Chief of Staff"]);
  });

  it("offers nothing for an email address", () => {
    const { view } = render();
    const field = view.querySelector<HTMLTextAreaElement>('[data-testid="composer-input"]')!;
    type(field, "mail ana@wr");
    expect(view.querySelector('[data-testid="mention-list"]')).toBeNull();
  });
});
