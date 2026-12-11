// @vitest-environment jsdom
/**
 * Settings' side list (bot-ui SettingsSidebarNav over ./sections): the three groups under their
 * headings, the search over every titled row (arrows, Return, "No settings found"), Escape clearing
 * the field before it can close the dialog, and an item's status mark.
 */
import { SettingsSidebarNav, type SettingsNavGroup, type SettingsNavLinkProps, type SettingsNavResult } from "@open-bots/bot-ui/components/SettingsSidebarNav";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { BellIcon, UserIcon } from "lucide-react";

import { searchSettings, sectionTitle, SETTINGS_GROUPS, SETTINGS_SECTIONS } from "./sections";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const picked: Array<SettingsNavResult> = [];
const outerKeys: Array<string> = [];

function Harness(props: { readonly status?: string | null }) {
  const [query, setQuery] = useState("");
  const groups: ReadonlyArray<SettingsNavGroup> = SETTINGS_GROUPS.map((group) => ({
    id: group.id,
    heading: group.title,
    items: SETTINGS_SECTIONS.filter((section) => section.group === group.id).map((section) => ({
      id: section.id,
      title: section.title,
      icon: section.id === "notifications" ? BellIcon : UserIcon,
      status: section.id === "notifications" ? (props.status ?? null) : null,
    })),
  }));
  const results = searchSettings(query).map((result) => ({ id: result.id, title: result.title, description: sectionTitle(result.section) }));
  // The dialog listens for Escape above the nav, as AppRouteModal does.
  return createElement(
    "div",
    { onKeyDown: (event: KeyboardEvent) => outerKeys.push(event.key) },
    createElement(SettingsSidebarNav, {
      current: "general",
      groups,
      label: "Settings pages",
      link: (id: string, link: SettingsNavLinkProps) => createElement("a", { ...link, href: `#${id}`, key: id }),
      search: { query, onQueryChange: setQuery, results, onPick: (result) => picked.push(result) },
      testIds: { nav: "settings-nav", item: "settings-nav-item" },
    }),
  );
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  picked.length = 0;
  outerKeys.length = 0;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const input = () => host.querySelector<HTMLInputElement>("[data-testid=settings-search]")!;
const type = (text: string) =>
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input(), text);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
const press = (key: string) => act(() => void input().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
const results = () => [...host.querySelectorAll<HTMLElement>("[data-testid=settings-search-result]")].map((el) => el.dataset.result);

describe("Settings' side list", () => {
  it("lists the pages under You, Your Bots and This app", () => {
    act(() => root.render(createElement(Harness)));
    expect([...host.querySelectorAll("h3")].map((el) => el.textContent)).toEqual(["You", "Your Bots", "This app"]);
    expect([...host.querySelectorAll<HTMLElement>("[data-testid=settings-nav-item]")].map((el) => el.dataset.section)).toEqual(SETTINGS_SECTIONS.map((section) => section.id));
    expect(host.querySelector("[data-current]")?.getAttribute("data-section")).toBe("general");
  });

  it("swaps the groups for results while there is a query; Return opens the highlighted one", () => {
    act(() => root.render(createElement(Harness)));
    type("quiet");
    expect(host.querySelector("h3")).toBeNull();
    expect(results()[0]).toBe("quiet-hours");
    press("ArrowDown");
    press("ArrowUp");
    press("Enter");
    expect(picked.map((result) => result.id)).toEqual(["quiet-hours"]);
    // Picking clears the field: the groups are back.
    expect(input().value).toBe("");
    expect(host.querySelectorAll("h3").length).toBe(3);
  });

  it("says when nothing matches", () => {
    act(() => root.render(createElement(Harness)));
    type("lunch menu");
    expect(host.querySelector("[data-testid=settings-search-empty]")?.textContent).toBe("No settings found");
  });

  it("Escape clears the field and stops there; with nothing typed it reaches the dialog", () => {
    act(() => root.render(createElement(Harness)));
    type("theme");
    press("Escape");
    expect(input().value).toBe("");
    expect(outerKeys).not.toContain("Escape");
    press("Escape");
    expect(outerKeys).toContain("Escape");
  });

  it("marks a page with a status: its line and an amber dot, gone when the status goes", () => {
    act(() => root.render(createElement(Harness, { status: "Not allowed here" })));
    const item = () => host.querySelector("[data-testid=settings-nav-item][data-section=notifications]")!;
    expect(item().querySelector("[data-testid=settings-nav-status]")?.textContent).toBe("Not allowed here");
    expect(item().querySelector("[data-testid=settings-nav-status-dot]")).not.toBeNull();
    act(() => root.render(createElement(Harness, { status: null })));
    expect(item().querySelector("[data-testid=settings-nav-status]")).toBeNull();
    expect(item().querySelector("[data-testid=settings-nav-status-dot]")).toBeNull();
  });
});

vi.mock("@tanstack/react-router", () => ({ useLocation: () => "" }));
