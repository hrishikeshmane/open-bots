// @vitest-environment jsdom
/**
 * The sidebar's room rows (v0.5 QA; grok-visual-gap §10): the state is the faces' badge, amber
 * when a card waits on you, green while a member works, as a Bot's row; the time is the tooltip's.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const state = { needsYou: true, mode: "desktop" as "desktop" | "phone", form: "open" as "open" | "rail" | "home", updatedAt: null as string | null, bots: "ready" as "loading" | "ready" };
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
vi.mock("../../lib/bots", () => ({ useBotDirectory: () => ({ status: state.bots, environmentId: "env", records: [] }) }));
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
  it("sits under a \"Group chats\" heading, the app's one word for them (polish-2)", async () => {
    state.mode = "desktop";
    state.form = "open";
    state.bots = "ready";
    const view = await render();
    expect(view.textContent).toContain("Group chats");
    expect(view.textContent).not.toMatch(/\bRooms?\b/);
  });

  it("waits for the Bots' first list, then stays through a later re-read (no room row drops when the Bots land above it)", async () => {
    state.mode = "desktop";
    state.form = "open";
    state.bots = "loading";
    const view = await render();
    expect(view.querySelector("[data-testid=room-row]")).toBeNull();
    state.bots = "ready";
    await act(async () => root!.render(createElement(RoomsSection)));
    expect(view.querySelector("[data-testid=room-row]")).not.toBeNull();
    state.bots = "loading";
    await act(async () => root!.render(createElement(RoomsSection)));
    expect(view.querySelector("[data-testid=room-row]")).not.toBeNull();
    state.bots = "ready";
  });

  it("badges its faces amber when a card waits on you, and the line reads in full colour", async () => {
    state.needsYou = true;
    state.mode = "desktop";
    const view = await render();
    const line = view.querySelector("[data-testid=room-row-status]")!;
    expect(line.textContent).toBe("Needs you");
    expect(line.getAttribute("data-status")).toBe("needs-you");
    expect(line.className).toContain("text-foreground");
    expect(view.querySelector("[data-testid=room-faces] [data-badge=needs-you]")?.className).toContain("bg-warning");
  });

  it("badges a phone row's faces amber too", async () => {
    state.needsYou = true;
    state.mode = "phone";
    const view = await render();
    expect(view.querySelector("[data-badge=needs-you]")?.className).toContain("bg-warning");
  });

  it("badges its faces green while a member works, the line quiet", async () => {
    state.needsYou = false;
    state.mode = "desktop";
    const view = await render();
    const line = view.querySelector("[data-testid=room-row-status]")!;
    expect(line.textContent).toBe("Chief of Staff is working");
    expect(line.className).toContain("text-muted-foreground");
    expect(view.querySelector("[data-badge]")?.getAttribute("data-badge")).toBe("working");
  });

  it("lines up with the Bots' rows in the open sidebar: their grid, a 36px cluster, no time on the row", async () => {
    state.needsYou = false;
    state.mode = "desktop";
    state.form = "open";
    state.updatedAt = new Date().toISOString();
    const view = await render();
    const row = view.querySelector("[data-testid=room-row]")!;
    expect(row.className).toContain("grid-cols-[36px_minmax(0,1fr)]");
    const faces = row.querySelector<HTMLElement>("[data-testid=room-faces]")!;
    expect(faces.style.width).toBe("36px");
    expect(faces.getAttribute("data-faces")).toBe("2");
    expect(row.querySelector("time")).toBeNull();
    state.updatedAt = null;
  });

  it("names a rail room with its status line, as its tooltip shows", async () => {
    state.needsYou = false;
    state.mode = "desktop";
    state.form = "rail";
    const view = await render();
    expect(view.querySelector("[data-testid=room-row]")?.getAttribute("aria-label")).toBe("Launch crew, Chief of Staff is working");
    state.needsYou = true;
    await act(async () => root?.unmount());
    host?.remove();
    expect((await render()).querySelector("[data-testid=room-row]")?.getAttribute("aria-label")).toBe("Launch crew, Needs you");
    state.form = "open";
  });
});
