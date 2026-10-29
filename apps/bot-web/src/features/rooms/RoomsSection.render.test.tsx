// @vitest-environment jsdom
/**
 * The sidebar's room rows (v0.5 QA): a room that needs you says so in the amber a Bot's row uses
 * (its status word's tone, and the phone row's badge), not in grey; otherwise the line is quiet.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const state = { needsYou: true, mode: "desktop" as "desktop" | "phone", form: "open" as "open" | "rail" | "home", updatedAt: null as string | null };
const room = () => ({
  slug: "launch-crew",
  name: "Launch crew",
  members: [
    { slug: "chief", name: "Chief of Staff", mentionName: "ChiefOfStaff", role: "lead", threadId: "t1" },
    { slug: "writer", name: "Writer", mentionName: "Writer", role: "member", threadId: "t2" },
  ],
  working: { slug: "chief", needsYou: state.needsYou },
  state: "active",
  pausedReason: null,
  problem: null,
  updatedAt: state.updatedAt,
});

vi.mock("../../lib/rooms", () => ({ useRooms: () => ({ status: "ready", rooms: [room()], max: 8, problem: null }), useRoomsLive: () => undefined }));
vi.mock("../../lib/bots", () => ({ useBotDirectory: () => ({ environmentId: "env", records: [] }) }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: state.mode, sidebarForm: state.form, pathname: "/" }) }));
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: (props: { readonly children?: unknown; readonly className?: string; readonly "data-testid"?: string; readonly "aria-label"?: string }) =>
      createElement("a", { className: props.className, "data-testid": props["data-testid"], "aria-label": props["aria-label"] }, props.children as never),
    useRouterState: () => "/",
  };
});

const { RoomsSection } = await import("./RoomsSection");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});
async function render() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(RoomsSection)));
  return host;
}

describe("a room's sidebar row", () => {
  it("says Needs you in a Bot's amber", async () => {
    state.needsYou = true;
    state.mode = "desktop";
    const line = (await render()).querySelector("[data-testid=room-row-status]")!;
    expect(line.textContent).toBe("Needs you");
    expect(line.getAttribute("data-status")).toBe("needs-you");
    expect(line.className).toContain("text-warning-foreground");
    expect(line.className).not.toContain("text-muted-foreground");
  });

  it("badges a phone row's faces amber too", async () => {
    state.needsYou = true;
    state.mode = "phone";
    const view = await render();
    expect(view.querySelector("[data-badge=needs-you]")?.className).toContain("bg-warning");
  });

  it("stays quiet while a member only works", async () => {
    state.needsYou = false;
    state.mode = "desktop";
    const view = await render();
    const line = view.querySelector("[data-testid=room-row-status]")!;
    expect(line.textContent).toBe("chief is working");
    expect(line.className).toContain("text-muted-foreground");
    expect(view.querySelector("[data-badge]")).toBeNull();
  });

  it("lines up with the Bots' rows in the open sidebar: their grid, a 36px face stack, and its time", async () => {
    state.needsYou = false;
    state.mode = "desktop";
    state.form = "open";
    state.updatedAt = new Date().toISOString();
    const view = await render();
    const row = view.querySelector("[data-testid=room-row]")!;
    expect(row.className).toContain("grid-cols-[36px_minmax(0,1fr)]");
    expect(row.querySelector("[data-testid=room-faces]")?.className).toContain("size-9");
    expect(row.querySelector("[data-testid=roster-time]")?.textContent).toMatch(/\d/);
    state.updatedAt = null;
  });

  it("names a rail room with its status line, as its tooltip shows", async () => {
    state.needsYou = false;
    state.mode = "desktop";
    state.form = "rail";
    const view = await render();
    expect(view.querySelector("[data-testid=room-row]")?.getAttribute("aria-label")).toBe("Launch crew, chief is working");
    state.needsYou = true;
    await act(async () => root?.unmount());
    host?.remove();
    expect((await render()).querySelector("[data-testid=room-row]")?.getAttribute("aria-label")).toBe("Launch crew, needs you");
    state.form = "open";
  });
});
