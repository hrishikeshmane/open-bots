// @vitest-environment jsdom
/**
 * The palette as a screen reader and a phone meet it (qa-4 a11y A1, taste-3's phone audit): its
 * result list has a name, and the popup keeps the phone's safe-area insets off the field and the
 * last row (the calm-shots audit measures where they land on a phone).
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../features", () => ({
  registry: {
    commands: [],
    paletteSources: [
      {
        id: "bots",
        group: "Bots",
        placement: "top",
        useCommands: () => [
          { id: "chief", title: "Chief of Staff", shortcut: "mod+1", run: () => undefined },
          { id: "inbox", title: "Inbox Triage", shortcut: "mod+2", run: () => undefined },
        ],
      },
    ],
  },
}));
// The roster's "Keyboard shortcuts" command (features/roster/commands.tsx), registered beside the sources.
const features = await import("../../features");
(features.registry as unknown as { commands: Array<unknown> }).commands.push({ id: "roster.shortcuts", title: "Keyboard shortcuts", group: "Actions", rest: 40, shortcut: "mod+/", keyboardOnly: true, run: () => undefined });
const layout = { mode: "desktop" };
vi.mock("./ShellContext", () => ({ useShell: () => ({ mode: layout.mode, paletteOpen: true, setPaletteOpen: () => undefined, commandContext: {} }) }));

const { CommandPalette, RESULTS_LABEL } = await import("./CommandPalette");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  layout.mode = "desktop";
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

async function openPalette() {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<CommandPalette />));
  return document.querySelector<HTMLElement>("[data-testid=command-palette]");
}

describe("CommandPalette", () => {
  it("names its result list, which a screen reader announces with its rows", async () => {
    await openPalette();
    const list = document.querySelector<HTMLElement>("[role=listbox]");
    expect(list).not.toBeNull();
    expect(list!.getAttribute("aria-label")).toBe(RESULTS_LABEL);
    expect(list!.textContent).toContain("Chief of Staff");
  });

  it("keeps the safe-area insets above and below the popup, and out of its height", async () => {
    const popup = await openPalette();
    expect(popup).not.toBeNull();
    const classes = popup!.className;
    expect(classes).toContain("mt-[env(safe-area-inset-top,0px)]");
    expect(classes).toContain("mb-[env(safe-area-inset-bottom,0px)]");
    expect(classes).toMatch(/max-h-\[min\(38rem,calc\(85dvh-env\(safe-area-inset-top,0px\)-env\(safe-area-inset-bottom,0px\)\)\)\]/);
  });

  it("draws keycaps and the shortcut sheet where there are keys, and neither on the phone layout", async () => {
    // qa-5 F5: a phone read "Ctrl+1" beside every Bot and was offered "Keyboard shortcuts".
    const shown = () => ({
      keys: [...document.querySelectorAll("[data-slot=command-shortcut]")].map((key) => key.textContent),
      text: document.querySelector("[role=listbox]")?.textContent ?? "",
    });
    await openPalette();
    expect(shown().keys.length).toBeGreaterThanOrEqual(2);
    expect(shown().text).toContain("Keyboard shortcuts");
    act(() => root?.unmount());
    document.body.innerHTML = "";
    layout.mode = "phone";
    await openPalette();
    expect(shown().keys).toEqual([]);
    expect(shown().text).toContain("Chief of Staff");
    expect(shown().text).not.toContain("Keyboard shortcuts");
  });
});
