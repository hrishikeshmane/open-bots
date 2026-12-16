// @vitest-environment jsdom
/**
 * A Bot's Memory page in a short pane at a large text size (taste-5, a 20 px text size on a phone
 * held sideways): the page header gives the Bot's name way before the page's own name, and the
 * files and the file sit side by side only where the page has room for both, in rem, else the file
 * reads under the list instead of in a sliver that cut its lines.
 */
import { parseMemoryEntries } from "@open-bots/bot-kit/memory";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const shell = vi.hoisted(() => ({ mode: "desktop" as "desktop" | "phone" }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: shell.mode, detailsOpen: false, toggleDetails: () => undefined }) }));
vi.mock("../../app/shell/PageHeader", () => ({ PageBody: (props: { readonly children?: ReactNode }) => createElement("main", null, props.children), DetailsToggle: () => null }));
vi.mock("@tanstack/react-router", () => ({ useParams: () => ({ slug: "chief" }), Link: ({ children, params: _params, to: _to, ...rest }: { readonly children?: ReactNode; readonly params?: unknown; readonly to?: unknown }) => createElement("a", rest, children) }));
vi.mock("../../connection/client", () => ({ t3: {} }));
vi.mock("../../lib/commands", () => ({ runCommand: () => undefined }));
vi.mock("./useDetailsBot", () => ({ useDetailsBot: () => ({ status: "ready", bot: { slug: "chief", name: "A Bot With A Rather Long Name", color: null, shape: null } }), unshownBotLine: () => "" }));
vi.mock("./useSelectedBot", () => ({ RetryBotRead: () => null }));
vi.mock("./MemorySection", () => ({ useMemoryTarget: () => ({ environmentId: "env", slug: "chief" }), useMemoryWrites: () => new Map() }));
const contents = "# Memory\n\n- 2026-10-16: Send Sam the offsite dates by Friday.\n";
vi.mock("./memoryStore", () => ({
  useMemory: () => ({ status: "ready", error: null, ledger: null, readAt: 0, files: [{ path: "MEMORY.md", access: "write", contents, truncated: false, byteLength: contents.length, entries: parseMemoryEntries("MEMORY.md", contents) }] }),
  refreshMemory: () => undefined,
  saveMemoryFile: async () => ({ ok: true }),
}));

const { MemoryPage } = await import("./MemoryPage");

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  shell.mode = "desktop";
});
const draw = () => act(() => root.render(createElement(MemoryPage)));
const classes = (element: Element | null | undefined) => (element?.getAttribute("class") ?? "").split(/\s+/u);

describe("Memory page at a large text size", () => {
  it("lays the files and the file side by side only where the page itself has room (a container query in rem)", () => {
    draw();
    const page = host.querySelector("[data-testid=memory-page]")!;
    expect(page).not.toBeNull();
    // No two columns by the shell's mode alone: those cut a file's lines in a 20 px sideways phone.
    expect(classes(page).some((name) => name.startsWith("grid-cols-"))).toBe(false);
    expect(classes(page)).toContain("@min-[28.5rem]/memory-page:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]");
    expect(classes(page.parentElement)).toContain("@container/memory-page");
  });

  it("is one column on a phone, whatever the width (holds the phone guard; true on main too)", () => {
    shell.mode = "phone";
    draw();
    const page = host.querySelector("[data-testid=memory-page]")!;
    expect(classes(page).some((name) => name.includes("13rem"))).toBe(false);
  });

  it("header: the Bot's name gives way first; the page's name never shrinks", () => {
    draw();
    const title = host.querySelector("[data-testid=bot-page-header] h1")!;
    expect(title.textContent).toBe("Memory");
    const titleItem = title.closest("li")!;
    expect(classes(titleItem)).toContain("shrink-0");
    const botItem = host.querySelector("[data-testid=bot-page-home]")!.closest("li")!;
    expect(classes(botItem)).toContain("shrink");
    expect(classes(botItem)).not.toContain("shrink-0");
    expect(classes(botItem)).toContain("min-w-0");
  });
});
