// @vitest-environment jsdom
/**
 * A chat's files come from the server by signed addresses, and none is used before the server was
 * asked about: a picture is fetched behind the question, a file opens after it, a page loads after it.
 */
import type { ChatAttachmentView, ChatHtmlRender, EnvironmentId } from "@open-bots/t3-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const SIGNED = "http://127.0.0.1:4773/api/assets/signed";
const state = vi.hoisted(() => ({ allowed: false, fetched: [] as Array<string>, asked: [] as Array<string>, toasts: [] as Array<string> }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => ({ status: "ready", url: "http://127.0.0.1:4773/api/assets/signed", expiresAt: 0 }) }));
vi.mock("../../connection/client", () => {
  const ask = async (url: string) => {
    state.asked.push(url);
    if (!state.allowed) throw new Error("another program has its port");
    return url;
  };
  return {
    t3: {
      thread: { attachmentUrlAtom: () => null },
      beforeSend: ask,
      fetchFile: async (url: string) => {
        await ask(url);
        state.fetched.push(url);
        return new Response(new Blob(["png"]));
      },
    },
  };
});
vi.mock("../../lib/toast", () => ({ toast: (entry: { title: string }) => state.toasts.push(entry.title) }));
const { AttachmentStrip, HtmlArtifact } = await import("./Attachments");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ENV = "env" as EnvironmentId;
const file = (name: string, mimeType: string) => ({ id: name, name, type: mimeType.startsWith("image/") ? "image" : "file", mimeType, sizeBytes: 3 }) as unknown as ChatAttachmentView;
let root: Root;
let host: HTMLElement;
let revoked: Array<string>;
let made = 0;
beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(state, { allowed: false, fetched: [], asked: [], toasts: [] });
  revoked = [];
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => `blob:mine-${(made += 1)}`, revokeObjectURL: (url: string) => void revoked.push(url) }));
  vi.stubGlobal("IntersectionObserver", undefined);
  window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const draw = (element: Parameters<Root["render"]>[0]) => act(async () => root.render(element));
const later = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
/** Every address an element here would load or go to by itself. */
const addresses = () => [...host.querySelectorAll("[src], [href]")].map((node) => node.getAttribute("src") ?? node.getAttribute("href"));

describe("a chat's files from the server", () => {
  it("a picture isn't asked of a port another program has, then loads once and stays", async () => {
    await draw(createElement(AttachmentStrip, { environmentId: ENV, attachments: [file("dot.png", "image/png")] }));
    expect(state.fetched).toEqual([]);
    expect(addresses()).toEqual([]);
    state.allowed = true;
    await later(5_000);
    expect(addresses()).toEqual(["blob:mine-1"]);
    await later(60_000);
    expect(state.fetched).toEqual([SIGNED]);
    // Scrolled away and back: the same picture at once, asked of nobody.
    await draw(null);
    state.allowed = false;
    await draw(createElement(AttachmentStrip, { environmentId: ENV, attachments: [file("dot.png", "image/png")] }));
    expect(addresses()).toEqual(["blob:mine-1"]);
    expect(state.fetched).toEqual([SIGNED]);
    expect(revoked).toEqual([]);
  });

  it("keeps the newest pictures, and never lets go of one on screen", async () => {
    state.allowed = true;
    const strip = (names: ReadonlyArray<string>) => createElement(AttachmentStrip, { environmentId: ENV, attachments: names.map((name) => file(name, "image/png")) });
    await draw(createElement("div", null, createElement("div", { key: "stays" }, strip(["stays"]))));
    const [stays] = addresses();
    for (let at = 0; at < 13; at += 1) await draw(createElement("div", null, createElement("div", { key: "stays" }, strip(["stays"])), createElement("div", { key: at }, strip(Array.from({ length: 10 }, (_, n) => `more-${at}-${n}`)))));
    // 131 were loaded, and the one from the test before: the oldest that nobody shows went.
    expect(revoked.length).toBeGreaterThanOrEqual(11);
    expect(revoked).not.toContain(stays);
    expect(addresses()).toContain(stays);
  });

  it("a file's chip carries no address; a tap opens the tab and sends it there only after the question", async () => {
    const tab = { opener: {} as unknown, closed: false, location: { replace: vi.fn() }, close: vi.fn() };
    const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    await draw(createElement(AttachmentStrip, { environmentId: ENV, attachments: [file("note.pdf", "application/pdf")] }));
    expect(addresses()).toEqual([]);
    expect(host.innerHTML).not.toContain("/api/assets");
    const chip = host.querySelector("button")!;
    await act(async () => chip.click());
    expect(open).toHaveBeenCalledWith("", "_blank");
    expect(tab.location.replace).not.toHaveBeenCalled();
    expect(tab.close).toHaveBeenCalled();
    expect(state.toasts).toHaveLength(1);
    state.allowed = true;
    await act(async () => chip.click());
    expect(tab.location.replace).toHaveBeenCalledWith(SIGNED);
    expect(tab.opener).toBeNull();
    open.mockRestore();
  });

  it("an agent's page gets its address only after the question", async () => {
    const html = { attachmentId: "page", title: "Report", reference: {} } as unknown as ChatHtmlRender;
    await draw(createElement(HtmlArtifact, { environmentId: ENV, html }));
    expect(host.querySelector("iframe")).toBeNull();
    state.allowed = true;
    await later(5_000);
    expect(host.querySelector("iframe")?.getAttribute("src")).toContain(SIGNED);
    // Loaded at once: left to the browser's lazy loading it would go out later, unasked.
    expect(host.querySelector("iframe")?.getAttribute("loading")).toBeNull();
  });
});
