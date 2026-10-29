// @vitest-environment jsdom
/**
 * The Bot panel (shell design §5): its registered sections in order, each in its panel form
 * (`variant="panel"`), no "More" fold; what a section reports as needing you reaches the panel's
 * Needs you row (DetailsAttentionState), and leaves it when the section stops saying so.
 */
import { act, createElement, useContext, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { DetailsAttentionState, needsYouLine, useDetailsAttention } from "../../features/details/fold";

let raise: ((label: string | null) => void) | null = null;
const variants: Array<string | undefined> = [];
function Routines(props: { readonly variant?: string }) {
  const [label, setLabel] = useState<string | null>(null);
  raise = setLabel;
  variants.push(props.variant);
  useDetailsAttention("details.routines", label);
  return createElement("div", { "data-testid": "details-routines" }, "rows");
}
function NeedsYou() {
  const line = needsYouLine(useContext(DetailsAttentionState));
  return line === null ? null : createElement("p", { "data-testid": "details-needs-you", "data-section": line.id }, line.text);
}
const section = (id: string, title: string, component: unknown) => ({ id, order: 0, title, bare: true, component });
vi.mock("../../features", () => ({
  registry: {
    details: [
      section("details.needs-you", "Needs you", NeedsYou),
      section("details.screen", "Screen", () => createElement("div", { "data-testid": "details-screen" })),
      section("details.routines", "Routines", Routines),
      section("details.safety", "Safety", () => createElement("p", { "data-testid": "details-safety" }, "Asks first")),
    ],
  },
}));
vi.mock("./ShellContext", () => ({ useShell: () => ({ selection: { kind: "bot", slug: "inbox" } }) }));

const { DetailsPane } = await import("./DetailsPane");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  act(() => {
    root = createRoot(host);
    root.render(createElement(DetailsPane));
  });
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  raise = null;
  host.remove();
});

const q = (selector: string) => host.querySelector<HTMLElement>(selector);

describe("the Bot panel", () => {
  it("shows Needs you, Screen, Routines and the safety foot in order, in their panel form, with no fold", () => {
    expect(q("[data-testid=details-more]")).toBeNull();
    expect([...host.querySelectorAll("section[data-section]")].map((node) => node.getAttribute("data-section"))).toEqual(["details.needs-you", "details.screen", "details.routines", "details.safety"]);
    expect(variants.at(-1)).toBe("panel");
    // Nothing needs you: the row isn't there.
    expect(q("[data-testid=details-needs-you]")).toBeNull();
  });

  it("puts what a section reports into the Needs you row, and takes it out again", () => {
    act(() => raise!("A routine needs you"));
    expect(q("[data-testid=details-needs-you]")?.textContent).toBe("A routine needs you");
    act(() => raise!(null));
    expect(q("[data-testid=details-needs-you]")).toBeNull();
  });
});

describe("needsYouLine", () => {
  it("says apps first, then rules, then routines, and how many more", () => {
    expect(needsYouLine({})).toBeNull();
    expect(needsYouLine({ "details.routines": "A routine needs you", "connectors.apps": "Gmail isn't connected", "details.rules": "A rule is paused" })).toEqual({ id: "connectors.apps", text: "Gmail isn't connected", more: 2 });
    expect(needsYouLine({ "details.routines": "A routine needs you" })).toEqual({ id: "details.routines", text: "A routine needs you", more: 0 });
  });
});
