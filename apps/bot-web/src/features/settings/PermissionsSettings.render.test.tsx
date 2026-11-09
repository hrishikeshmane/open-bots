// @vitest-environment jsdom
/**
 * Settings › Permissions names each level one way (FLOW-WALK-2 P3): the default's select and a Bot
 * with its own level say the level's name; a Bot that follows the default says "Same as default",
 * never "Default (Asks for important things)".
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tanstack/react-router", () => ({ useLocation: () => "" }));
vi.mock("../../connection/control", () => ({ launcherControlClient: () => ({ permissions: { setDefault: vi.fn(), setBot: vi.fn() } }), useIsPhoneCredential: () => false }));
vi.mock("../../lib/bots/directory", () => ({
  useBotDirectory: () => ({
    records: [
      { slug: "level-check", state: {}, spec: { name: "Level Check" } },
      { slug: "openbot", state: {}, spec: { name: "OpenBot" } },
    ],
  }),
}));
vi.mock("../../lib/permissions", () => ({ usePermissions: () => ({ view: { defaultLevel: "important", bots: { "level-check": "everything" } }, error: null, save: vi.fn() }) }));

const { PermissionsSettings } = await import("./PermissionsSettings");

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(createElement(PermissionsSettings)));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const said = (testId: string) => host.querySelector(`[data-testid=${testId}]`)?.textContent?.trim();

describe("Settings › Permissions", () => {
  it("names the default level, a Bot's own level, and a Bot that follows the default", () => {
    expect(said("permissions-default")).toBe("Asks for important things");
    expect(said("permissions-bot-level-check")).toBe("Acts without asking");
    expect(said("permissions-bot-openbot")).toBe("Same as default");
    expect(host.textContent).not.toContain("Default (");
  });
});
