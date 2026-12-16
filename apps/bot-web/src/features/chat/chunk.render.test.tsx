// @vitest-environment jsdom
/**
 * `chunk` (the chat hosts' pages): a page whose chunk is already in draws in the same commit as
 * the shell around it, never through the Suspense fallback; one whose chunk isn't suspends as
 * `lazy` does and draws once it arrives, mounted once.
 */
import { act, createElement, Suspense, useEffect, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { chunk } from "./chunk";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let fallbacks = 0;
let mounts = 0;
function Fallback() {
  useLayoutEffect(() => {
    fallbacks += 1;
  }, []);
  return createElement("p", { "data-testid": "fallback" });
}
function Page(props: { readonly name: string }) {
  useEffect(() => {
    mounts += 1;
  }, []);
  return createElement("p", { "data-testid": "page" }, props.name);
}
const pageModule = { Page };

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  fallbacks = 0;
  mounts = 0;
});
const render = (component: React.ComponentType<{ readonly name: string }>, name: string) => {
  host ??= document.body.appendChild(document.createElement("div"));
  root ??= createRoot(host);
  act(() => root!.render(createElement(Suspense, { fallback: createElement(Fallback) }, createElement(component, { name }))));
};
const testId = (id: string) => host!.querySelector(`[data-testid=${id}]`);

describe("chunk", () => {
  it("draws a page whose chunk the router has loaded in the first commit, without the fallback", async () => {
    const pages = chunk(async () => pageModule);
    const Hosted = pages.page((module) => module.Page);
    await pages.load();
    render(Hosted, "Beta");
    expect(testId("page")?.textContent).toBe("Beta");
    expect(fallbacks).toBe(0);
  });

  it("suspends a page whose chunk isn't in yet, then draws it once, and keeps it through new props", async () => {
    let arrive: (module: typeof pageModule) => void = () => undefined;
    const pages = chunk(() => new Promise<typeof pageModule>((resolve) => (arrive = resolve)));
    const Hosted = pages.page((module) => module.Page);
    render(Hosted, "Beta");
    expect(testId("fallback")).not.toBeNull();
    expect(testId("page")).toBeNull();
    await act(async () => arrive(pageModule));
    expect(testId("page")?.textContent).toBe("Beta");
    render(Hosted, "Gamma");
    expect(testId("page")?.textContent).toBe("Gamma");
    expect(mounts).toBe(1);
  });

  it("reads the chunk once for every page and every load", async () => {
    let imports = 0;
    const pages = chunk(async () => {
      imports += 1;
      return pageModule;
    });
    const first = pages.page((module) => module.Page);
    pages.page((module) => module.Page);
    await Promise.all([pages.load(), pages.load()]);
    render(first, "Beta");
    expect(imports).toBe(1);
  });

  it("asks again after a failed import", async () => {
    let attempt = 0;
    const pages = chunk(async () => {
      attempt += 1;
      if (attempt === 1) throw new Error("offline");
      return pageModule;
    });
    await expect(pages.load()).rejects.toThrow("offline");
    await expect(pages.load()).resolves.toBe(pageModule);
    expect(attempt).toBe(2);
  });
});
