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
          { id: "chief", title: "Chief of Staff", run: () => undefined },
          { id: "inbox", title: "Inbox Triage", run: () => undefined },
        ],
      },
    ],
  },
}));
vi.mock("./ShellContext", () => ({ useShell: () => ({ paletteOpen: true, setPaletteOpen: () => undefined, commandContext: {} }) }));

const { CommandPalette, RESULTS_LABEL } = await import("./CommandPalette");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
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
});
