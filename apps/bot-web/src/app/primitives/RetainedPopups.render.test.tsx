// @vitest-environment jsdom
/**
 * bot-ui's Dialog, Sheet and AlertDialog copies at the pin (T3 #21960): a popup keeps the content it
 * showed while its exit animation runs, so a caller that clears its state on close (the file
 * viewer's `setCurrent(null)`, the roster's prompts) never shows a blank card mid-fade. The exit is
 * held open by a stand-in animation that this test finishes.
 */
import { AlertDialog, AlertDialogPopup, AlertDialogTitle } from "@open-bots/bot-ui/components/alert-dialog";
import { Dialog, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Sheet, SheetPopup, SheetTitle } from "@open-bots/bot-ui/components/sheet";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let finishExit: () => void = () => undefined;
let exit: Promise<void> = Promise.resolve();
const original = (HTMLElement.prototype as { getAnimations?: unknown }).getAnimations;
beforeEach(() => {
  exit = new Promise<void>((resolve) => {
    finishExit = resolve;
  });
  (HTMLElement.prototype as { getAnimations?: unknown }).getAnimations = function getAnimations(this: HTMLElement) {
    return this.hasAttribute("data-ending-style") || this.hasAttribute("data-closed") ? [{ finished: exit }] : [];
  };
});

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  (HTMLElement.prototype as { getAnimations?: unknown }).getAnimations = original;
});

const settle = async () => {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
};

type Kind = "dialog" | "sheet" | "alert-dialog";

/** A popup whose words come from state the caller clears when it closes. */
function Viewer(props: { readonly kind: Kind; readonly file: string | null }) {
  const open = props.file !== null;
  const body: ReactNode = props.file ? <p data-testid="viewer-body">{`Contents of ${props.file}`}</p> : null;
  if (props.kind === "sheet") {
    return (
      <Sheet open={open}>
        <SheetPopup data-testid="popup" side="bottom">
          <SheetTitle>{props.file ?? ""}</SheetTitle>
          {body}
        </SheetPopup>
      </Sheet>
    );
  }
  if (props.kind === "alert-dialog") {
    return (
      <AlertDialog open={open}>
        <AlertDialogPopup data-testid="popup">
          <AlertDialogTitle>{props.file ?? ""}</AlertDialogTitle>
          {body}
        </AlertDialogPopup>
      </AlertDialog>
    );
  }
  return (
    <Dialog open={open}>
      <DialogPopup data-testid="popup">
        <DialogTitle>{props.file ?? ""}</DialogTitle>
        {body}
      </DialogPopup>
    </Dialog>
  );
}

const popup = () => document.querySelector<HTMLElement>("[data-testid=popup]");

describe("popups keep their content while closing (T3 #21960)", () => {
  for (const kind of ["dialog", "sheet", "alert-dialog"] as const) {
    it(`${kind}: the closing card still reads what it showed, then goes`, async () => {
      host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
      act(() => root!.render(<Viewer file="notes.md" kind={kind} />));
      await settle();
      expect(popup()?.textContent).toContain("Contents of notes.md");

      act(() => root!.render(<Viewer file={null} kind={kind} />));
      await settle();
      const closing = popup();
      expect(closing).not.toBeNull();
      expect(closing!.hasAttribute("data-closed") || closing!.hasAttribute("data-ending-style")).toBe(true);
      expect(closing!.textContent).toContain("Contents of notes.md");
      expect(closing!.textContent).toContain("notes.md");

      finishExit();
      await settle();
      expect(popup()).toBeNull();

      // Opened again on another file, it shows the new one, not the retained one.
      act(() => root!.render(<Viewer file="plan.md" kind={kind} />));
      await settle();
      expect(popup()?.textContent).toContain("Contents of plan.md");
      expect(popup()?.textContent).not.toContain("notes.md");
    });
  }
});
