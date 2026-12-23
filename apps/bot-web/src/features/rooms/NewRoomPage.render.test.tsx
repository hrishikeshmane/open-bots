// @vitest-environment jsdom
/**
 * New group chat (QA audit-02, automation-10): while the Bots are read it shows placeholders, never
 * "No Bots to add yet"; with one Bot picked it says "Pick at least 2 Bots." and the pick is marked.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const state = { status: "ready" as string, records: [] as Array<unknown>, unread: new Map<string, unknown>(), rooms: [] as Array<unknown>, created: null as string | null };
/** Where the page went. */
const went: Array<unknown> = [];
const bot = (slug: string, name: string) => ({ slug, spec: { name, avatar: { shape: null, color: null } }, homeThread: { id: `home-${slug}` }, state: { providerInstanceId: "claude-bots", placement: { hidden: false } } });

vi.mock("../../lib/bots", () => ({ useBotDirectory: () => ({ status: state.status, error: null, records: state.records, unread: state.unread }) }));
vi.mock("../../lib/rooms", () => ({ useRooms: () => ({ rooms: state.rooms, max: 8, maxBots: 6 }), createRoom: async () => (state.created === null ? { ok: false, error: "no" } : { ok: true, value: { slug: state.created } }) }));
vi.mock("../../app/shell/appModal", () => ({ closeAppModal: () => undefined }));
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: (props: { readonly children?: unknown; readonly "data-testid"?: string }) => createElement("a", { "data-testid": props["data-testid"] }, props.children as never),
    useNavigate: () => (to: unknown) => void went.push(to),
    useRouter: () => ({}),
  };
});

const { NewRoomPage } = await import("./NewRoomPage");
const { takeComposerFocus } = await import("../chat/composerDraft");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  window.sessionStorage.clear();
  state.rooms = [];
  state.created = null;
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});
async function render() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(NewRoomPage)));
  return document.body;
}
const text = (body: HTMLElement) => body.textContent ?? "";

describe("New group chat", () => {
  it("shows placeholders while the Bots are read, not 'No Bots to add yet'", async () => {
    Object.assign(state, { status: "loading", records: [], unread: new Map() });
    const body = await render();
    expect(text(body)).not.toMatch(/No Bots to add yet/);
    expect(body.querySelector("[data-testid=new-room-loading]")).not.toBeNull();
  });

  it("says no Bots only once they are read", async () => {
    Object.assign(state, { status: "ready", records: [], unread: new Map() });
    const body = await render();
    expect(text(body)).toMatch(/No Bots to add yet/);
  });

  it("with one Bot picked, says why Create is off and marks the pick", async () => {
    Object.assign(state, { status: "ready", records: [bot("chief", "Chief of Staff"), bot("writer", "Writer")], unread: new Map() });
    const body = await render();
    const name = body.querySelector<HTMLInputElement>("[data-testid=new-room-name]")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(name, "Crew");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => body.querySelector<HTMLButtonElement>("[data-testid=new-room-bot][data-slug=chief]")!.click());
    expect(body.querySelector("[data-testid=new-room-why]")?.textContent).toBe("Pick at least 2 Bots.");
    expect(body.querySelector<HTMLButtonElement>("[data-testid=new-room-create]")!.disabled).toBe(true);
    expect(body.querySelector("[data-testid=new-room-bot][data-slug=chief] [data-testid=new-room-picked-mark]")?.className).toMatch(/opacity-100/);
    expect(body.querySelector("[data-testid=new-room-bot][data-slug=writer] [data-testid=new-room-picked-mark]")?.className).toMatch(/opacity-0/);
    await act(async () => body.querySelector<HTMLButtonElement>("[data-testid=new-room-bot][data-slug=writer]")!.click());
    expect(body.querySelector("[data-testid=new-room-why]")).toBeNull();
    expect(body.querySelector<HTMLButtonElement>("[data-testid=new-room-create]")!.disabled).toBe(false);
  });

  it("at the cap of group chats says so first, with no form to fill in", async () => {
    Object.assign(state, { status: "ready", records: [bot("chief", "Chief of Staff"), bot("writer", "Writer")], unread: new Map(), rooms: Array.from({ length: 8 }, (_, index) => ({ slug: `room-${index}` })) });
    const body = await render();
    const why = body.querySelector("[data-testid=new-room-why]");
    expect(why?.textContent).toBe("You have 8 group chats, the most for now. Delete one to make another.");
    expect(body.querySelector("[data-testid=new-room-name]")).toBeNull();
    expect(body.querySelector("[data-testid=new-room-bot]")).toBeNull();
    expect(body.querySelector("[data-testid=new-room-create]")).toBeNull();
    expect(body.querySelector("[data-testid=new-room-full-close]")?.textContent).toBe("Close");
  });

  it("gives the Usage toggle a finger's 44px on a phone", async () => {
    Object.assign(state, { status: "ready", records: [bot("chief", "Chief of Staff"), bot("writer", "Writer")], unread: new Map() });
    const body = await render();
    expect(body.querySelector("[data-testid=new-room-usage]")?.className).toMatch(/(^| )touch:min-h-11( |$)/);
  });

  it("made from the keyboard, the new group chat's composer is asked for the focus", async () => {
    Object.assign(state, { status: "ready", records: [bot("chief", "Chief of Staff"), bot("writer", "Writer")], unread: new Map(), created: "crew" });
    const body = await render();
    const name = body.querySelector<HTMLInputElement>("[data-testid=new-room-name]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Crew");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    for (const slug of ["chief", "writer"]) await act(async () => body.querySelector<HTMLButtonElement>(`[data-testid=new-room-bot][data-slug=${slug}]`)!.click());
    await act(async () => body.querySelector<HTMLButtonElement>("[data-testid=new-room-create]")!.click());
    expect(takeComposerFocus("room:crew")).toBe(true);
    // In the form's place: Back is not an empty form.
    expect(went.at(-1)).toEqual({ to: "/rooms/$slug", params: { slug: "crew" }, replace: true });
  });

  it("opened from New Bot (a route modal it replaces) and closed, gives the focus to New Bot's button, not the page", async () => {
    Object.assign(state, { status: "ready", records: [bot("chief", "Chief of Staff"), bot("writer", "Writer")], unread: new Map() });
    const { AppRouteModal } = await import("@open-bots/bot-ui/components/AppRouteModal");
    host = document.createElement("div");
    document.body.append(host);
    const at = (where: "page" | "new-bot" | "new-room") =>
      createElement(
        "div",
        null,
        createElement("button", { "data-testid": "new-bot", type: "button" }, "New Bot"),
        where === "new-bot" ? createElement(AppRouteModal, { key: "new-bot", label: "New Bot", onClose: () => undefined, children: createElement("button", { "data-testid": "tile", type: "button" }, "New group chat") }) : null,
        where === "new-room" ? createElement(NewRoomPage, { key: "new-room" }) : null,
      );
    const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 60))));
    // jsdom has no inert: as a browser does, nothing under [inert] (the page behind an open dialog) takes the focus.
    const realFocus = HTMLElement.prototype.focus;
    const focus = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement, options?: FocusOptions) {
      if (this.closest("[inert]") === null) realFocus.call(this, options);
    });
    await act(async () => {
      root = createRoot(host!);
      root.render(at("page"));
    });
    document.querySelector<HTMLButtonElement>("[data-testid=new-bot]")!.focus();
    await act(async () => root!.render(at("new-bot")));
    await settle();
    document.querySelector<HTMLButtonElement>("[data-testid=tile]")!.focus();
    await act(async () => root!.render(at("new-room")));
    await settle();
    await act(async () => document.querySelector<HTMLElement>("[data-testid=new-room]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await settle();
    // The route goes back to the page (closeAppModal), and New group chat unmounts.
    await act(async () => root!.render(at("page")));
    await settle();
    focus.mockRestore();
    expect(document.activeElement).toBe(document.querySelector("[data-testid=new-bot]"));
  });

  it("keeps what was filled in when it closes without making one, and forgets it once made", async () => {
    Object.assign(state, { status: "ready", records: [bot("chief", "Chief of Staff"), bot("writer", "Writer")], unread: new Map(), created: "crew" });
    let body = await render();
    const name = () => body.querySelector<HTMLInputElement>("[data-testid=new-room-name]")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name(), "Crew");
      name().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => body.querySelector<HTMLButtonElement>("[data-testid=new-room-bot][data-slug=writer]")!.click());
    // A tap outside, Esc or a reload: the dialog goes, then comes back.
    await act(async () => root?.unmount());
    host?.remove();
    body = await render();
    expect(name().value).toBe("Crew");
    expect(body.querySelector("[data-testid=new-room-bot][data-slug=writer]")?.getAttribute("aria-pressed")).toBe("true");
    expect(body.querySelector("[data-testid=new-room-bot][data-slug=chief]")?.getAttribute("aria-pressed")).toBe("false");
    await act(async () => body.querySelector<HTMLButtonElement>("[data-testid=new-room-bot][data-slug=chief]")!.click());
    await act(async () => body.querySelector<HTMLButtonElement>("[data-testid=new-room-create]")!.click());
    await act(async () => root?.unmount());
    host?.remove();
    body = await render();
    expect(name().value).toBe("");
    expect(body.querySelectorAll("[data-testid=new-room-bot][aria-pressed=true]").length).toBe(0);
  });

  it("drops a kept pick of a Bot that is no longer there", async () => {
    window.sessionStorage.setItem("openbots.newroom.v1", JSON.stringify({ name: "Crew", purpose: "", picked: ["gone", "writer"], budget: "1000" }));
    Object.assign(state, { status: "ready", records: [bot("chief", "Chief of Staff"), bot("writer", "Writer")], unread: new Map() });
    const body = await render();
    expect(body.querySelector("[data-testid=new-room-why]")?.textContent).toBe("Pick at least 2 Bots.");
    expect(body.querySelector("[data-testid=new-room-bot][data-slug=writer]")?.getAttribute("aria-pressed")).toBe("true");
  });
});
