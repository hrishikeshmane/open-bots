// @vitest-environment jsdom
/**
 * Cancelling or sending a queued message from the keyboard takes its row away, and the button that
 * had the focus with it: the focus moves on to the composer instead of falling to the page. A tap
 * leaves it alone (focusing the composer would pull a phone's keyboard up).
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { QueueTray } from "./QueueTray";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

const queue = (ids: ReadonlyArray<string>) => ({ messages: ids.map((id) => ({ runId: id, messageId: `m-${id}`, text: `queued ${id}`, createdBy: "user", creationSource: "web" })) as never, held: false, canPromoteToSteer: true });

function mount(onFocusLost: () => void, options: { readonly cancels: boolean } = { cancels: true }) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  let ids = ["a", "b"];
  const draw = () => {
    if (ids.length === 0) root!.render(null);
    else root!.render(createElement(QueueTray, { onCancel: (id: string) => (options.cancels ? ((ids = ids.filter((item) => item !== id)), draw()) : undefined), onFocusLost, onResume: () => {}, onSteer: () => {}, queue: queue(ids) }));
  };
  act(draw);
  return { add: (id: string) => act(() => ((ids = [...ids, id]), draw())) };
}
const cancels = () => [...host!.querySelectorAll<HTMLButtonElement>("button[aria-label='Cancel queued message']")];
const press = async (button: HTMLButtonElement, detail: number) => {
  button.focus();
  await act(async () => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail }));
    await Promise.resolve();
  });
};

describe("the queue tray's focus", () => {
  it("moves to the composer when a row cancelled from the keyboard goes, and when the last one takes the tray with it", async () => {
    const onFocusLost = vi.fn();
    mount(onFocusLost);
    await press(cancels()[0]!, 0);
    expect(onFocusLost).toHaveBeenCalledTimes(1);
    await press(cancels()[0]!, 0);
    expect(host!.textContent).toBe("");
    expect(onFocusLost).toHaveBeenCalledTimes(2);
  });

  it("never takes the focus from a button that still has it (a press the computer has not answered, then another message queued)", async () => {
    const onFocusLost = vi.fn();
    const tray = mount(onFocusLost, { cancels: false });
    const first = cancels()[0]!;
    await press(first, 0);
    tray.add("c");
    expect(document.activeElement).toBe(first);
    expect(onFocusLost).not.toHaveBeenCalled();
  });

  it("stays where a tap leaves it", async () => {
    const onFocusLost = vi.fn();
    mount(onFocusLost);
    await press(cancels()[0]!, 1);
    await press(cancels()[0]!, 1);
    expect(onFocusLost).not.toHaveBeenCalled();
  });
});
