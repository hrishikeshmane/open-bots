// @vitest-environment jsdom
/**
 * The safety line the panel's foot and Bot settings › Rules say (review G2 R2): never more than
 * holds. While the chat on screen has "Allow edits this session", it says edits are allowed this
 * session; another chat's grant, or none, doesn't.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let pathname = "/bots/inbox";
let grantedThread: string | null = null;
const GRANT = { providerSessionId: "s", answered: [] };
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ pathname, mode: "desktop" }) }));
vi.mock("../../lib/bots", () => ({ useBotRecord: () => ({ directory: { environmentId: "env" }, record: { homeThread: { id: "t-home" } } }) }));
vi.mock("../../lib/connectors", () => ({ useBotAccess: () => ({ state: "none", compact: "No apps", line: "No apps" }) }));
vi.mock("../../lib/savedRules", () => ({ useBotRules: () => ({ status: "ok", view: { status: "ok", rules: [] } }) }));
vi.mock("../../lib/atomRegistry", () => ({ appAtomRegistry: {} }));
vi.mock("../chat/useEditGrant", () => ({ useEditGrantOf: (_slug: string | null, thread: string | null) => ({ grantedAt: thread !== null && thread === grantedThread ? "2026-10-16T12:00:00Z" : null, allowed: {}, waiting: {} }) }));

const { useBotSafetyLine } = await import("./settingsPages");

function Line() {
  return createElement("p", null, useBotSafetyLine("inbox").line.label);
}

let root: Root | null = null;
let host: HTMLDivElement;
const render = () =>
  act(() => {
    root ??= createRoot(host);
    root.render(createElement(Line));
  });
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe("the panel's safety line", () => {
  it("says edits are allowed this session while the chat on screen holds the grant", () => {
    pathname = "/bots/inbox";
    grantedThread = "t-home";
    render();
    expect(host.textContent).toContain("edits allowed this session");
  });

  it("says nothing of it without a grant, or with another chat's", () => {
    grantedThread = null;
    render();
    expect(host.textContent).not.toContain("edits allowed");
    pathname = "/bots/inbox/chats/t-side";
    grantedThread = "t-home";
    render();
    expect(host.textContent).not.toContain("edits allowed");
  });
});
