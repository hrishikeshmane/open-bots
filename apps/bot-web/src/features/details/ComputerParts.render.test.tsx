// @vitest-environment jsdom
/**
 * The Computer page's phase 2 parts (docs/hld/computer-use.md): the address field, the tab strip,
 * Downloads, "Sites this Bot may use" and Sign out's "Also forget the sites" checkbox.
 */
import type { ComputerDownload, ComputerTab } from "@open-bots/bot-kit/control";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { ComputerAddress, shownAddress } from "./ComputerAddress";
import { ComputerDownloads, downloadMeta } from "./ComputerDownloads";
import { ComputerSites, SignOutConfirm } from "./ComputerSites";
import { ComputerTabs, tabLabel } from "./ComputerTabs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement;
async function render(element: ReactElement) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
  return host;
}
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  host?.remove();
});
const $ = (id: string) => host.querySelector<HTMLElement>(`[data-testid=${id}]`);
const $$ = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid=${id}]`)];
const type = async (input: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    input.focus();
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const press = (element: HTMLElement, key: string) => act(async () => void element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));

describe("the address field", () => {
  it("shows the page's address (nothing for a blank page), and opens what you type on Enter", async () => {
    expect(shownAddress("about:blank")).toBe("");
    const onOpen = vi.fn(async (_url: string) => null);
    await render(createElement(ComputerAddress, { url: "https://news.test/a", onOpen }));
    const input = $("computer-address") as HTMLInputElement;
    expect(input.value).toBe("https://news.test/a");
    expect(input.placeholder).toBe("Type an address");
    await type(input, "  shop.test  ");
    await press(input, "Enter");
    expect(onOpen).toHaveBeenCalledWith("shop.test");
    expect($("computer-address-error")).toBeNull();
  });

  it("says why an address wasn't opened, and never lets Escape reach the page", async () => {
    const onOpen = vi.fn(async () => "That's an address on your own network, so the Bot's browser won't open it.");
    const onPageKey = vi.fn();
    window.addEventListener("keydown", onPageKey);
    try {
      await render(createElement(ComputerAddress, { url: null, onOpen }));
      const input = $("computer-address") as HTMLInputElement;
      await type(input, "localhost:3000");
      await press(input, "Enter");
      expect($("computer-address-error")?.textContent).toContain("own network");
      await press(input, "Escape");
      expect(onPageKey).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", onPageKey);
    }
  });
});

const tab = (overrides: Partial<ComputerTab>): ComputerTab => ({ id: "t1", url: "https://news.test/", site: "news.test", title: "News", bot: false, viewing: false, ...overrides });

describe("the tab strip", () => {
  it("is nothing with one tab", async () => {
    await render(createElement(ComputerTabs, { tabs: [tab({ bot: true, viewing: true })], holding: true, canOperate: true, onView: () => {}, onClose: () => {} }));
    expect($("computer-tabs")).toBeNull();
  });

  it("labels the Bot's tab, shows another, and closes only others while you hold it", async () => {
    expect(tabLabel(tab({ bot: true })).name).toBe("Bot's tab");
    expect(tabLabel(tab({ title: null, site: null, url: "about:blank" })).name).toBe("New tab");
    const onView = vi.fn();
    const onClose = vi.fn();
    const tabs = [tab({ id: "bot", bot: true, viewing: true }), tab({ id: "pop", title: "Sign in", site: "login.test" })];
    await render(createElement(ComputerTabs, { tabs, holding: true, canOperate: true, onView, onClose }));
    const [first, second] = $$("computer-tab");
    expect(first!.textContent).toContain("Bot's tab");
    expect(first!.hasAttribute("data-viewing")).toBe(true);
    expect(first!.querySelector("[data-testid=computer-tab-close]")).toBeNull();
    await act(async () => second!.querySelector<HTMLElement>("[role=tab]")!.click());
    expect(onView).toHaveBeenCalledWith("pop");
    await act(async () => second!.querySelector<HTMLElement>("[data-testid=computer-tab-close]")!.click());
    expect(onClose).toHaveBeenCalledWith("pop");
  });

  it("has no close buttons while you don't hold it", async () => {
    await render(createElement(ComputerTabs, { tabs: [tab({ id: "a", bot: true }), tab({ id: "b" })], holding: false, canOperate: true, onView: () => {}, onClose: () => {} }));
    expect($$("computer-tab-close")).toEqual([]);
  });
});

const download = (overrides: Partial<ComputerDownload>): ComputerDownload => ({ id: "g1", name: "report.pdf", url: null, site: "news.test", size: 48_200, state: "done", at: 1, note: null, saved: null, ...overrides });

describe("Downloads", () => {
  it("lists each file with its size; Save shows where it went; Delete forgets it", async () => {
    expect(downloadMeta(download({}))).toBe("48 KB · news.test");
    expect(downloadMeta(download({ state: "in_progress", size: null, site: null }))).toBe("Downloading…");
    expect(downloadMeta(download({ state: "canceled", size: 0, site: null, note: "Over 200 MB, so it was stopped." }))).toBe("Over 200 MB, so it was stopped.");
    const onSave = vi.fn(async () => ({ ok: true as const, saved: "downloads/report.pdf" }));
    const onDelete = vi.fn(async () => null);
    await render(createElement(ComputerDownloads, { downloads: [download({}), download({ id: "g2", name: "big.zip", state: "in_progress" })], canOperate: true, onSave, onDelete }));
    const [done, going] = $$("computer-download");
    expect(done!.textContent).toContain("report.pdf");
    expect(going!.querySelector("[data-testid=computer-download-save]")).toBeNull();
    expect(going!.querySelector("[data-testid=computer-download-delete]")).toBeNull();
    await act(async () => done!.querySelector<HTMLElement>("[data-testid=computer-download-save]")!.click());
    expect(onSave).toHaveBeenCalledWith("g1");
    expect(done!.querySelector("[data-testid=computer-download-saved]")?.textContent).toBe("Saved to downloads/report.pdf");
    expect(done!.querySelector("[data-testid=computer-download-save]")).toBeNull();
    await act(async () => done!.querySelector<HTMLElement>("[data-testid=computer-download-delete]")!.click());
    expect(onDelete).toHaveBeenCalledWith("g1");
  });

  it("a file saved before (the host's saved) says where it went after a reload, with no Save", async () => {
    await render(createElement(ComputerDownloads, { downloads: [download({ saved: "downloads/report (2).pdf" })], canOperate: true, onSave: async () => ({ ok: true as const, saved: "" }), onDelete: async () => null }));
    expect($("computer-download-saved")?.textContent).toBe("Saved to downloads/report (2).pdf");
    expect($("computer-download-save")).toBeNull();
    expect($("computer-download-delete")).not.toBeNull();
  });

  it("is nothing without downloads, and says why a save failed", async () => {
    await render(createElement(ComputerDownloads, { downloads: [], canOperate: true, onSave: async () => ({ ok: true as const, saved: "" }), onDelete: async () => null }));
    expect($("computer-downloads")).toBeNull();
    await act(async () => root!.render(createElement(ComputerDownloads, { downloads: [download({})], canOperate: true, onSave: async () => ({ ok: false as const, error: "A file by that name is already in the Bot's folder." }), onDelete: async () => null })));
    await act(async () => $("computer-download-save")!.click());
    expect($("computer-downloads")!.querySelector("[role=alert]")?.textContent).toContain("already");
  });
});

describe("Sites this Bot may use", () => {
  it("lists each site with Remove", async () => {
    const onRemove = vi.fn(async () => null);
    await render(createElement(ComputerSites, { sites: [{ ruleId: "r1", site: "news.test" }], onRemove }));
    expect($("computer-sites")!.textContent).toContain("Sites this Bot may use");
    expect($("computer-site")!.textContent).toContain("news.test");
    await act(async () => $("computer-site-remove")!.click());
    expect(onRemove).toHaveBeenCalledWith("r1");
  });

  it("Sign out asks, with Also forget the sites off by default", async () => {
    const onConfirm = vi.fn();
    await render(createElement(SignOutConfirm, { botName: "Scout", sites: 2, busy: false, onCancel: () => {}, onConfirm }));
    expect(host.textContent).toContain("Also forget the sites this Bot may use");
    await act(async () => $("computer-sign-out-confirm")!.click());
    expect(onConfirm).toHaveBeenLastCalledWith(false);
    await act(async () => $("signout-forget-sites")!.click());
    await act(async () => $("computer-sign-out-confirm")!.click());
    expect(onConfirm).toHaveBeenLastCalledWith(true);
  });

  it("Sign out has no checkbox when there are no sites", async () => {
    await render(createElement(SignOutConfirm, { botName: "Scout", sites: 0, busy: false, onCancel: () => {}, onConfirm: () => {} }));
    expect($("signout-forget-sites")).toBeNull();
  });
});
