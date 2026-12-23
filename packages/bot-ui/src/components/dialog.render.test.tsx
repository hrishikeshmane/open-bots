// @vitest-environment jsdom
/**
 * The second press of a double-click on the button that opened a dialog lands on its backdrop. It
 * is part of the opening press: the dialog stays. A press of its own on the backdrop still closes it.
 */
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { AppRouteModal } from "./AppRouteModal";
import { Dialog, DialogPopup, DialogTitle } from "./dialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
beforeEach(() => {
  // jsdom has no PointerEvent; Base UI reads the pointer's type off the press.
  vi.stubGlobal("PointerEvent", window.PointerEvent ?? class extends MouseEvent {});
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const frames = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 60))));
/** One press as the browser runs it; `nth`: which click of a double-click it is (`event.detail`). */
async function press(target: Element, nth: number) {
  await act(async () => {
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      const Kind = type.startsWith("pointer") ? window.PointerEvent ?? MouseEvent : MouseEvent;
      target.dispatchEvent(new Kind(type, { bubbles: true, cancelable: true, button: 0, clientX: 5, clientY: 5, detail: nth }));
    }
  });
  await frames();
}
async function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(node));
  await frames();
}

function Give(props: { readonly closed: Array<string> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button id="give" onClick={() => setOpen(true)} type="button">
        Give
      </button>
      <Dialog
        onOpenChange={(next, details) => {
          if (!next) props.closed.push(details.reason);
          setOpen(next);
        }}
        open={open}
      >
        <DialogPopup>
          <DialogTitle>Give it Gmail</DialogTitle>
        </DialogPopup>
      </Dialog>
    </>
  );
}

it("a double-click on a dialog's button leaves it open; a press on the backdrop closes it", async () => {
  const closed: Array<string> = [];
  await render(<Give closed={closed} />);
  await press(document.querySelector("#give")!, 1);
  const outside = () => document.querySelector("[data-slot=dialog-viewport]")!;
  expect(document.querySelector("[role=dialog]")).not.toBeNull();
  await press(outside(), 2);
  expect(closed).toEqual([]);
  expect(document.querySelector("[role=dialog]")).not.toBeNull();
  await press(outside(), 1);
  expect(closed).toEqual(["outside-press"]);
});

it("…and so does a route's modal", async () => {
  const onClose = vi.fn();
  await render(
    <AppRouteModal label="Settings" onClose={onClose}>
      <p>Settings</p>
    </AppRouteModal>,
  );
  const outside = document.querySelector("[data-app-modal]")!.parentElement!;
  await press(outside, 2);
  expect(onClose).not.toHaveBeenCalled();
  await press(outside, 1);
  expect(onClose).toHaveBeenCalledTimes(1);
});
