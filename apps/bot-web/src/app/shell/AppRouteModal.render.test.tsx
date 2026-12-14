// @vitest-environment jsdom
/**
 * bot-ui's AppRouteModal (T3 #24847, adapted): the Settings modal. One `onClose` per close, after
 * the exit; Esc, the X and a press that starts and ends on the backdrop close it; a selection that
 * ends there doesn't; a nested Select's Esc closes only the Select; closed, the focus goes back to
 * what had it when it opened.
 */
import { AppRouteModal, AppRouteModalClose } from "@open-bots/bot-ui/components/AppRouteModal";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@open-bots/bot-ui/components/select";
import { CommandDialog, CommandDialogPopup } from "@open-bots/bot-ui/components/command";
import { ToastProvider, toastManager } from "@open-bots/bot-ui/components/toast";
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

/** A page with a composer, and the modal its route opens over it (closing unmounts it, as the router does). */
function PageWithModal(props: { readonly open: boolean; readonly onClose: () => void }) {
  return (
    <>
      <textarea data-testid="composer" />
      {props.open ? (
        <AppRouteModal label="Settings" onClose={props.onClose}>
          <p>Settings body</p>
        </AppRouteModal>
      ) : null}
    </>
  );
}

describe("AppRouteModal", () => {
  it("gives the focus back to the composer that had it when it opened (⌘, then Esc: you type on)", async () => {
    host = document.createElement("div");
    document.body.append(host);
    const render = (open: boolean) => root!.render(<PageWithModal onClose={() => render(false)} open={open} />);
    await act(async () => {
      root = createRoot(host!);
      render(false);
    });
    const composer = document.querySelector<HTMLTextAreaElement>("[data-testid=composer]")!;
    composer.focus();
    await act(async () => render(true));
    await settle();
    expect(document.activeElement).toBe(popup());
    await press("Escape");
    await settle();
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(composer);
  });

  it("opened from a menu's item (the account menu's Settings), gives the focus back to the menu's button (qa-4 a11y)", async () => {
    host = document.createElement("div");
    document.body.append(host);
    // A menu as Base UI draws it: the popup labelled by its trigger; the item is gone once it closes.
    function MenuPage(props: { readonly menu: boolean; readonly open: boolean; readonly onClose: () => void }) {
      return (
        <>
          <button aria-haspopup="menu" data-testid="account" id="account-trigger" type="button">
            Account
          </button>
          {props.menu ? (
            <div aria-labelledby="account-trigger" role="menu">
              <button data-testid="settings-item" role="menuitem" type="button">
                Settings
              </button>
            </div>
          ) : null}
          {props.open ? (
            <AppRouteModal label="Settings" onClose={props.onClose}>
              <p>Settings body</p>
            </AppRouteModal>
          ) : null}
        </>
      );
    }
    const render = (menu: boolean, open: boolean) => root!.render(<MenuPage menu={menu} onClose={() => render(false, false)} open={open} />);
    await act(async () => {
      root = createRoot(host!);
      render(true, false);
    });
    document.querySelector<HTMLButtonElement>("[data-testid=settings-item]")!.focus();
    await act(async () => render(true, true));
    await act(async () => render(false, true));
    await settle();
    await press("Escape");
    await settle();
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(document.querySelector("[data-testid=account]"));
  });

  it("in another route modal's place (New Bot → New group chat), gives the focus back where the first would have (qa-4 a11y)", async () => {
    host = document.createElement("div");
    document.body.append(host);
    function Routes(props: { readonly at: "page" | "new-bot" | "new-room"; readonly go: (at: "page" | "new-bot" | "new-room") => void }) {
      return (
        <>
          <button data-testid="new-bot" type="button">
            New Bot
          </button>
          {props.at === "new-bot" ? (
            <AppRouteModal key="new-bot" label="New Bot" onClose={() => props.go("page")}>
              <button data-testid="tile" type="button">
                New group chat
              </button>
            </AppRouteModal>
          ) : null}
          {props.at === "new-room" ? (
            <AppRouteModal key="new-room" label="New group chat" onClose={() => props.go("page")}>
              <p>Name</p>
            </AppRouteModal>
          ) : null}
        </>
      );
    }
    const go = (at: "page" | "new-bot" | "new-room") => root!.render(<Routes at={at} go={go} />);
    await act(async () => {
      root = createRoot(host!);
      go("page");
    });
    document.querySelector<HTMLButtonElement>("[data-testid=new-bot]")!.focus();
    await act(async () => go("new-bot"));
    await settle();
    document.querySelector<HTMLButtonElement>("[data-testid=tile]")!.focus();
    await act(async () => go("new-room"));
    await settle();
    expect(popup()?.getAttribute("aria-label")).toBe("New group chat");
    await press("Escape");
    await settle();
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(document.querySelector("[data-testid=new-bot]"));
  });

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

  it("Esc closes it while a toast is up (a group chat's \"Budget saved\"): a toast is not a layer above", async () => {
    const onClose = vi.fn();
    host = document.createElement("div");
    document.body.append(host);
    await act(async () => {
      root = createRoot(host!);
      root.render(
        <ToastProvider>
          <AppRouteModal label="Settings" onClose={onClose}>
            <p>Settings body</p>
          </AppRouteModal>
        </ToastProvider>,
      );
    });
    await settle();
    await act(async () => void toastManager.add({ title: "Budget saved", timeout: 60_000 }));
    await settle();
    expect(document.querySelector("[data-slot=toast-viewport] [role=dialog]")).not.toBeNull();
    await press("Escape", popup()!);
    await settle();
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => toastManager.close());
  });

  it("Esc a field inside already used (it cleared New Bot's search) keeps the modal open; the next Esc closes it", async () => {
    const onClose = vi.fn();
    function Search() {
      const [value, setValue] = useState("trip");
      return (
        <input
          data-testid="search"
          onChange={(event) => setValue(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && value !== "") {
              event.preventDefault();
              setValue("");
            }
          }}
          value={value}
        />
      );
    }
    await mount(onClose, <Search />);
    const field = document.querySelector<HTMLInputElement>("[data-testid=search]")!;
    act(() => field.focus());
    await press("Escape", field);
    await settle();
    expect(field.value).toBe("");
    expect(popup()).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    await press("Escape", field);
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

  it("one Esc on the focused X closes it, its tooltip with it", async () => {
    const onClose = vi.fn();
    await mount(onClose);
    const close = document.querySelector<HTMLButtonElement>("[data-testid=app-modal-close]")!;
    await act(async () => {
      close.focus();
      close.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    await settle();
    expect(document.activeElement).toBe(close);
    expect(document.querySelector("[data-slot=tooltip-popup]")).not.toBeNull();
    await press("Escape", close);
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
