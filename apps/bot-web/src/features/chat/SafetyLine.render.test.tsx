// @vitest-environment jsdom
/**
 * The chat header's safety line (docs/design/simplify-v04.md change 3, §6 row 5): every chat says
 * "Asks first", a Bot's with what acts without asking (its saved rules, the session's edits grant)
 * and what it can reach, and a tap to its Rules or Apps; a raw chat in another mode says that mode
 * instead, as a fact you can't tap.
 */
import { chatSafetyLine } from "@open-bots/bot-kit/chat";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { SafetyLineControl } from "./SafetyLine";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noApps = { state: "none", compact: "No apps", line: "No apps" } as const;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function render(element: React.ReactElement) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(element));
  return host.querySelector<HTMLElement>("[data-testid=chat-access]")!;
}

describe("SafetyLineControl", () => {
  it("says 'Asks first · No apps' on a Bot's chat and opens its apps, naming 'No apps' once", () => {
    const opened: Array<string> = [];
    const line = chatSafetyLine({ runtimeMode: "approval-required", bot: true, access: noApps });
    const node = render(createElement(SafetyLineControl, { accessState: "none", line, onOpen: (target) => opened.push(target) }));
    expect(node.textContent).toBe("Asks first · No apps");
    expect(node.tagName).toBe("BUTTON");
    expect(node.hasAttribute("data-asks-first")).toBe(true);
    expect(node.getAttribute("aria-label")).toBe("Asks first. Asks before it changes or sends anything. No apps. Open this Bot's apps.");
    expect(node.getAttribute("aria-label")!.match(/No apps/g)).toHaveLength(1);
    act(() => node.click());
    expect(opened).toEqual(["apps"]);
  });

  it("counts saved rules, and then opens Rules", () => {
    const opened: Array<string> = [];
    const line = chatSafetyLine({ runtimeMode: "approval-required", bot: true, access: noApps, rules: 2 });
    const node = render(createElement(SafetyLineControl, { line, onOpen: (target) => opened.push(target) }));
    expect(node.textContent).toBe("Asks first · 2 rules · No apps");
    expect(node.getAttribute("data-opens")).toBe("rules");
    expect(node.getAttribute("title")).toBe("Asks before it changes or sends anything, except what 2 saved rules allow. No apps.");
    act(() => node.click());
    expect(opened).toEqual(["rules"]);
  });

  it("says when edits are allowed for the session", () => {
    const node = render(createElement(SafetyLineControl, { line: chatSafetyLine({ runtimeMode: "approval-required", bot: true, access: noApps, editsThisSession: true }), onOpen: () => undefined }));
    expect(node.textContent).toBe("Asks first · edits allowed this session · No apps");
  });

  it("still says 'Asks first' before the apps are known", () => {
    const node = render(createElement(SafetyLineControl, { line: chatSafetyLine({ runtimeMode: "approval-required", bot: true, access: null }), onOpen: () => undefined }));
    expect(node.textContent).toBe("Asks first");
  });

  it("states a raw chat's other mode as a warning, not a button", () => {
    const node = render(createElement(SafetyLineControl, { line: chatSafetyLine({ runtimeMode: "full-access", bot: false, access: null }) }));
    expect(node.textContent).toBe("Full access");
    expect(node.tagName).toBe("SPAN");
    expect(node.getAttribute("data-tone")).toBe("warning");
    expect(node.hasAttribute("data-asks-first")).toBe(false);
  });
});
