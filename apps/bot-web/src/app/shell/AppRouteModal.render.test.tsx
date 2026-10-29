// @vitest-environment jsdom
/**
 * bot-ui's AppRouteModal (T3 #24847, adapted): the Settings modal. One `onClose` per close, after
 * the exit; Esc, the X and a press that starts and ends on the backdrop close it; a selection that
 * ends there doesn't; a nested Select's Esc closes only the Select.
 */
import { AppRouteModal, AppRouteModalClose } from "@open-bots/bot-ui/components/AppRouteModal";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { CommandDialog, CommandDialogPopup } from "@open-bots/bot-ui/components/command";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

const settle = async () => {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
};

async function mount(onClose: () => void, extra?: React.ReactNode) {
  host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = createRoot(host!);
    root.render(
      <AppRouteModal label="Settings" onClose={onClose}>
        <header>
          <AppRouteModalClose />
        </header>
        <p data-testid="inside">Settings body</p>
        {extra}
      </AppRouteModal>,
    );
  });
  await settle();
}

const popup = () => document.querySelector<HTMLElement>("[data-app-modal]");
const viewport = () => popup()?.parentElement ?? null;
const press = (key: string, target: EventTarget = document.activeElement ?? document.body) =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });

describe("AppRouteModal", () => {
  it("is a labelled dialog marked data-app-modal, focused on its surface", async () => {
    await mount(() => undefined);
    const dialog = popup();
    expect(dialog).not.toBeNull();
    expect(dialog!.getAttribute("role")).toBe("dialog");
    expect(dialog!.getAttribute("aria-label")).toBe("Settings");
    expect(document.activeElement).toBe(dialog);
  });

  it("Esc closes it, and onClose runs once after the exit", async () => {
    const onClose = vi.fn();
    await mount(onClose);
    await press("Escape");
    await settle();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("the X closes it", async () => {
    const onClose = vi.fn();
    await mount(onClose);
    const close = document.querySelector<HTMLButtonElement>("[data-testid=app-modal-close]");
    expect(close?.getAttribute("aria-label")).toBe("Close");
    await act(() => close!.click());
    await settle();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("a press that starts and ends on the backdrop closes it; one that starts inside doesn't", async () => {
    const onClose = vi.fn();
    await mount(onClose);
    const backdrop = viewport()!;
    // A text selection dragged out of the page ends on the backdrop: not a dismissal.
    await act(() => {
      document.querySelector("[data-testid=inside]")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await settle();
    expect(onClose).not.toHaveBeenCalled();
    await act(() => {
      backdrop.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await settle();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Esc in an open Select closes the Select first, then the modal", async () => {
    const onClose = vi.fn();
    await mount(
      onClose,
      <Select defaultValue="a">
        <SelectTrigger data-testid="select-trigger">
          <SelectValue />
        </SelectTrigger>
        <SelectPopup data-testid="select-popup">
          <SelectItem value="a">Alpha</SelectItem>
          <SelectItem value="b">Beta</SelectItem>
        </SelectPopup>
      </Select>,
    );
    const trigger = document.querySelector<HTMLElement>("[data-testid=select-trigger]")!;
    await act(() => {
      trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse", button: 0 }));
      trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      trigger.click();
    });
    await settle();
    // The Select stays mounted once opened (Base UI): its trigger says whether it is open.
    const expanded = () => trigger.getAttribute("aria-expanded");
    expect(expanded()).toBe("true");
    await press("Escape", document.querySelector("[role=listbox]")!);
    await settle();
    expect(expanded()).toBe("false");
    expect(popup()).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    await press("Escape");
    await settle();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("⌘K then Esc at once (the palette still opening): Esc closes the palette only, never Settings under it", async () => {
    const onClose = vi.fn();
    let openPalette: (() => void) | null = null;
    function Palette() {
      const [open, setOpen] = useState(false);
      openPalette = () => setOpen(true);
      // The shell's palette: a sibling layer, not nested in the modal's tree.
      return (
        <CommandDialog onOpenChange={setOpen} open={open}>
          <CommandDialogPopup aria-label="Command palette" data-testid="palette">
            <input data-testid="palette-input" />
          </CommandDialogPopup>
        </CommandDialog>
      );
    }
    host = document.createElement("div");
    document.body.append(host);
    await act(async () => {
      root = createRoot(host!);
      root.render(
        <>
          <AppRouteModal label="Settings" onClose={onClose}>
            <p data-testid="inside">Settings body</p>
          </AppRouteModal>
          <Palette />
        </>,
      );
    });
    await settle();
    // No settle between them: Esc lands while the palette is mid-entry.
    await act(() => {
      openPalette!();
    });
    await press("Escape", document.querySelector("[data-app-modal]")!);
    await settle();
    expect(onClose).not.toHaveBeenCalled();
    expect(popup()).not.toBeNull();
    expect(document.querySelector("[data-testid=palette]")).toBeNull();
    // Esc once more: now Settings is the top layer.
    await press("Escape");
    await settle();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
