// @vitest-environment jsdom
/**
 * The files under your own message (FileCards `useUserFiles`): a picture you sent shows as the
 * picture, as the composer's tray showed it, never a generic file row (qa-2 b-10); other files stay
 * cards; a phone, which can't read inbox/, keeps the card; a picture that can't be read is its card.
 */
import { withFileTrailers } from "@open-bots/bot-kit/files";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const state = { phone: false, fetched: [] as string[], opened: [] as string[], unreadable: new Set<string>() };

vi.mock("../../lib/files", () => ({
  useBotFiles: () => ({ list: { status: "idle" } }),
  fetchBotFile: async (_slug: string, path: string) => {
    state.fetched.push(path);
    return state.unreadable.has(path) ? { ok: false, error: "gone" } : { ok: true, bytes: new Uint8Array([137, 80, 78, 71]), mime: "image/png" };
  },
  previewOf: (fetched: { readonly mime: string }) => (fetched.mime === "image/png" ? { kind: "image", url: "blob:thumb" } : { kind: "none", mime: fetched.mime }),
}));
vi.mock("../../connection/control", () => ({ useIsPhoneCredential: () => state.phone }));
vi.mock("../files/viewer", () => ({
  previewBotFile: (target: { readonly path: string }) => void state.opened.push(target.path),
  downloadFile: async () => undefined,
}));

const { ChatFilesProvider, useUserFiles } = await import("./FileCards");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const sent = withFileTrailers("here you go", [
  { name: "image.png", mime: "image/png", size: 3_000 },
  { name: "report.csv", mime: "text/csv", size: 1_200 },
]);

function Message(props: { readonly text: string }): ReactNode {
  const files = useUserFiles(props.text);
  return createElement("div", null, createElement("p", { "data-testid": "text" }, files.text), files.cards);
}

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  state.phone = false;
  state.fetched = [];
  state.opened = [];
  state.unreadable.clear();
});
async function render(text: string, slug = "pip") {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(ChatFilesProvider, { slug, rows: [], children: createElement(Message, { text }) })));
  for (let i = 0; i < 3; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  return host;
}

describe("the files under your own message", () => {
  it("shows a picture you sent as the picture, a tap opens it; other files stay cards (qa-2 b-10)", async () => {
    const view = await render(sent);
    expect(view.querySelector("[data-testid=text]")?.textContent).toBe("here you go");
    const image = view.querySelector<HTMLButtonElement>("[data-testid=inbox-image]");
    expect(image?.querySelector("img")?.getAttribute("src")).toBe("blob:thumb");
    expect(image?.querySelector("img")?.getAttribute("alt")).toBe("image.png");
    expect(view.textContent).not.toContain("PNG image");
    expect(view.textContent).toContain("report.csv");
    expect(state.fetched).toEqual(["inbox/image.png"]);
    act(() => image!.click());
    expect(state.opened).toEqual(["inbox/image.png"]);
  });

  it("keeps the card on a phone (inbox/ is the computer's), and when the picture can't be read", async () => {
    state.phone = true;
    let view = await render(sent, "pip-phone");
    expect(view.querySelector("[data-testid=inbox-image]")).toBeNull();
    expect(view.textContent).toContain("PNG image");
    expect(state.fetched).toEqual([]);
    await act(async () => root!.unmount());
    host!.remove();
    state.phone = false;
    state.unreadable.add("inbox/image.png");
    view = await render(sent, "pip-gone");
    expect(view.querySelector("[data-testid=inbox-image]")).toBeNull();
    expect(view.textContent).toContain("PNG image");
  });
});
