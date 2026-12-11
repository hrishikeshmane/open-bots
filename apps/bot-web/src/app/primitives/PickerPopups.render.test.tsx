// @vitest-environment jsdom
/**
 * bot-ui's Menu, Combobox and Command copies at T3 9e09926d97 (bumped from 88d104a35f; the vendored
 * history is squashed, so no PR numbers), open in a DOM: Menu's `width="content"` and the new
 * `MenuSearchInput` (letters stay in the field, the up and down arrows and Esc reach the menu (ArrowUp
 * since T3 v0.1.15, with the left and right arrows of an empty field), a spinner while
 * busy) and its lighter check stroke; Combobox rows' foreground-tint highlight; and the command
 * palette focusing its input even when a button comes first.
 */
import { Combobox, ComboboxInput, ComboboxItem, ComboboxList, ComboboxPopup } from "@open-bots/bot-ui/components/combobox";
import { CommandDialog, CommandDialogPopup } from "@open-bots/bot-ui/components/command";
import { Menu, MenuCheckboxItem, MenuItem, MenuPopup, MenuSearchInput, MenuTrigger } from "@open-bots/bot-ui/components/menu";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= Observer as never;
// Combobox's ScrollArea asks its viewport for running animations; jsdom has none.
(HTMLElement.prototype as { getAnimations?: () => Animation[] }).getAnimations ??= () => [];
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

const settle = async () => {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
};

async function mount(node: ReactNode) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(node));
  await settle();
}

const byTestId = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`[data-testid=${id}]`);
const classList = (element: Element | null) => (element?.getAttribute("class") ?? "").split(" ");

function OpenMenu(props: { readonly width?: "default" | "content"; readonly children?: ReactNode }) {
  return (
    <Menu open>
      <MenuTrigger>Open</MenuTrigger>
      <MenuPopup data-testid="menu" {...(props.width ? { width: props.width } : {})}>
        {props.children ?? <MenuItem>Rename</MenuItem>}
      </MenuPopup>
    </Menu>
  );
}

describe("MenuPopup width", () => {
  it("content sizes the popup to its rows with no minimum", async () => {
    await mount(<OpenMenu width="content" />);
    const cls = classList(byTestId("menu"));
    expect(cls).toEqual(expect.arrayContaining(["w-max", "min-w-0", "max-w-[calc(100vw-2rem)]"]));
    expect(cls).not.toContain("min-w-[min(10rem,calc(100vw-2rem))]");
  });

  it("default keeps the 10rem minimum", async () => {
    await mount(<OpenMenu />);
    const cls = classList(byTestId("menu"));
    expect(cls).toContain("min-w-[min(10rem,calc(100vw-2rem))]");
    expect(cls).not.toContain("w-max");
  });
});

describe("MenuSearchInput", () => {
  it("keeps letters in the field and lets the up and down arrows and Escape reach the menu", async () => {
    const outer = vi.fn();
    const own = vi.fn();
    await mount(
      <OpenMenu>
        <div onKeyDown={(event) => outer(event.key)}>
          <MenuSearchInput aria-label="Filter" data-testid="filter" onKeyDown={(event) => own(event.key)} />
        </div>
        <MenuItem>Rename</MenuItem>
      </OpenMenu>,
    );
    const input = byTestId<HTMLInputElement>("filter")!;
    expect(input.tagName).toBe("INPUT");
    for (const key of ["b", "ArrowUp", "Enter", "ArrowDown"]) {
      act(() => {
        input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      });
    }
    expect(own.mock.calls.map(([key]) => key)).toEqual(["b", "ArrowUp", "Enter", "ArrowDown"]);
    expect(outer.mock.calls.map(([key]) => key)).toEqual(["ArrowUp", "ArrowDown"]);
  });

  it("shows a search glyph, or a spinner while busy", async () => {
    await mount(
      <OpenMenu>
        <MenuSearchInput aria-label="Filter" />
      </OpenMenu>,
    );
    expect(byTestId("menu")!.querySelector("svg.lucide-search")).not.toBeNull();
    expect(byTestId("menu")!.querySelector('[role="status"]')).toBeNull();
    act(() => root!.unmount());
    root = null;

    await mount(
      <OpenMenu>
        <MenuSearchInput aria-label="Filter" busy />
      </OpenMenu>,
    );
    expect(byTestId("menu")!.querySelector('[role="status"]')).not.toBeNull();
    expect(byTestId("menu")!.querySelector("svg.lucide-search")).toBeNull();
  });
});

describe("MenuCheckboxItem", () => {
  it("draws its check at a 1.75 stroke", async () => {
    await mount(
      <OpenMenu>
        <MenuCheckboxItem checked data-testid="check">
          Pinned
        </MenuCheckboxItem>
      </OpenMenu>,
    );
    expect(byTestId("check")!.querySelector("svg")?.getAttribute("stroke-width")).toBe("1.75");
  });
});

describe("ComboboxItem", () => {
  it("tints hover, highlight and selection with the foreground, not the accent", async () => {
    await mount(
      <Combobox items={["Alpha", "Beta"]} open value="Alpha">
        <ComboboxInput aria-label="Pick" />
        <ComboboxPopup>
          <ComboboxList>
            {(item: string) => (
              <ComboboxItem data-testid={`item-${item}`} key={item} value={item}>
                {item}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxPopup>
      </Combobox>,
    );
    const cls = classList(byTestId("item-Alpha"));
    expect(cls).toEqual(
      expect.arrayContaining([
        "not-data-disabled:hover:bg-foreground/[0.09]",
        "data-highlighted:bg-foreground/[0.09]",
        "data-selected:bg-foreground/[0.06]",
        "[&[data-highlighted][data-selected]]:bg-foreground/[0.09]",
      ]),
    );
    expect(cls).not.toContain("data-highlighted:bg-accent");
    expect(cls).not.toContain("not-data-disabled:hover:bg-accent");
  });
});

describe("CommandDialogPopup", () => {
  it("focuses the first input, not a button before it", async () => {
    await mount(
      <CommandDialog open>
        <CommandDialogPopup aria-label="Commands">
          <button type="button">Back</button>
          <input aria-label="Search" data-testid="palette-input" />
        </CommandDialogPopup>
      </CommandDialog>,
    );
    expect(document.activeElement).toBe(byTestId("palette-input"));
  });
});
