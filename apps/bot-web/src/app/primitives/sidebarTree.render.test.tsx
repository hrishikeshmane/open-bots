// @vitest-environment jsdom
/**
 * bot-ui's sidebarTree (T3 `lib/sidebarTree.ts`, adapted: named "Roster"), for G1's rail and roster:
 * one Tab stop, arrows and Home/End move a roving focus, a row's own controls leave the Tab order
 * until their row holds it, and uninstalling restores them.
 */
import { SIDEBAR_TREE_PROPS, installSidebarTree } from "@open-bots/bot-ui/lib/sidebarTree";
import { afterEach, describe, expect, it } from "vite-plus/test";

// jsdom has no layout; the tree reveals a row before focusing it.
Element.prototype.scrollIntoView ??= function scrollIntoView() {};

let root: HTMLElement | null = null;
afterEach(() => {
  root?.remove();
  root = null;
});

function roster(): HTMLElement {
  root = document.createElement("ul");
  root.setAttribute("role", SIDEBAR_TREE_PROPS.role);
  root.setAttribute("aria-label", SIDEBAR_TREE_PROPS["aria-label"]);
  for (const name of ["scout", "ana", "inbox"]) {
    const item = document.createElement("li");
    item.innerHTML = `<div data-sidebar-row="${name}" role="treeitem">${name}<button type="button">Pin</button></div>`;
    root.append(item);
  }
  document.body.append(root);
  return root;
}

const rows = (tree: HTMLElement) => [...tree.querySelectorAll<HTMLElement>("[data-sidebar-row]")];
const press = (key: string) =>
  (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key }));

describe("sidebarTree", () => {
  it("is named Roster, not Threads", () => {
    expect(SIDEBAR_TREE_PROPS).toEqual({ role: "tree", "aria-label": "Roster" });
  });

  it("keeps one Tab stop and moves it with the arrows, Home and End", () => {
    const tree = roster();
    const uninstall = installSidebarTree(tree);
    const [scout, ana, inbox] = rows(tree);
    expect(rows(tree).map((row) => row.tabIndex)).toEqual([0, -1, -1]);
    expect(rows(tree).map((row) => row.getAttribute("aria-posinset"))).toEqual(["1", "2", "3"]);
    expect(tree.querySelector("li")?.getAttribute("role")).toBe("presentation");
    scout!.focus();
    press("ArrowDown");
    expect(document.activeElement).toBe(ana);
    press("End");
    expect(document.activeElement).toBe(inbox);
    press("Home");
    expect(document.activeElement).toBe(scout);
    uninstall();
  });

  it("takes other rows' buttons out of the Tab order, and gives them back on uninstall", () => {
    const tree = roster();
    const uninstall = installSidebarTree(tree);
    const pins = [...tree.querySelectorAll("button")];
    expect(pins.map((pin) => pin.tabIndex)).toEqual([0, -1, -1]);
    uninstall();
    expect(pins.map((pin) => pin.tabIndex)).toEqual([0, 0, 0]);
  });
});
