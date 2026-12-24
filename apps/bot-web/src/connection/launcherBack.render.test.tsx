// @vitest-environment jsdom
/**
 * What the page read once and couldn't get is read again when the launcher answers again: once, and nothing that
 * worked is. Else its error stayed until a reload or the next visit.
 */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const launcher = vi.hoisted(() => ({ up: false, reads: {} as Record<string, number> }));
vi.mock("./control", () => {
  const values: Record<string, unknown> = { downloadFile: new TextEncoder().encode("x"), "rules.list": { status: "ok", rules: [] }, listFiles: { files: [] }, "pages.list": { pages: [] }, "owner.get": { name: "Ada" }, "handoffs.settingsView": { settings: { paused: false, caps: { sentPerBot: 10, receivedPerBot: 10, perPair: 5 } }, ledgerWarning: null } };
  const area = (path: string): unknown =>
    new Proxy(() => undefined, {
      get: (_target, name) => (name === "then" ? undefined : area(path === "" ? String(name) : `${path}.${String(name)}`)),
      apply: async () => {
        launcher.reads[path] = (launcher.reads[path] ?? 0) + 1;
        return launcher.up ? { ok: true, value: values[path] ?? {}, mime: "text/plain" } : { ok: false, status: 0, error: "Can't reach your computer right now." };
      },
    });
  const client = area("");
  const control = { environmentId: "env", url: "http://127.0.0.1:4779", token: "t", device: false };
  return { launcherControlClient: () => client, readLauncherControl: () => control, useLauncherControl: () => control, useIsPhoneCredential: () => false, isPhoneCredential: () => false };
});
vi.mock("../features/settings/rows", async (original) => ({ ...(await original<object>()), Fold: () => null, Folds: () => null, Row: () => null, Section: () => null, SwitchRow: () => null }));
vi.mock("./client", () => ({ t3: {} }));
vi.mock("../lib/handoffs", () => ({ useHandoffSettings: () => null, saveHandoffSettings: async () => ({ ok: true }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { launcherFetch } = await import("./launcherGate");
const { usePermissions } = await import("../lib/permissions");
const { useOwnerName } = await import("../lib/owner");
const { useCodexBots } = await import("../lib/codexBots");
const { useAvailableApps } = await import("../lib/connectors");
const { useBotRules } = await import("../lib/savedRules");
const { useBotFiles } = await import("../lib/files");
const { useBotPages } = await import("../features/files/PagesSection");
const { useAllBotRules } = await import("../features/settings/RulesSettings");
const { HandoffSettings } = await import("../features/settings/HandoffSettings");
const { FileViewerOverlay, previewBotFile } = await import("../features/files/viewer");
const { launcherControlClient } = await import("./control");

const BOTS = [{ slug: "b", name: "B" }];
const READS: ReadonlyArray<readonly [string, string, () => unknown]> = [
  ["the permission levels", "permissions.get", () => usePermissions()],
  ["the owner's name", "owner.get", () => useOwnerName()],
  ["the Codex report", "codexBots", () => useCodexBots()],
  ["the apps to add", "availableApps", () => useAvailableApps()],
  ["a Bot's rules", "rules.list", () => useBotRules("a")],
  ["every Bot's rules", "rules.list", () => useAllBotRules(launcherControlClient(), BOTS)],
  ["a Bot's files", "listFiles", () => useBotFiles("a", "out")],
  ["a Bot's Pages", "pages.list", () => useBotPages("a")],
  ["the handoff limits", "handoffs.settingsView", () => HandoffSettings],
  ["a file open in the viewer", "downloadFile", () => FileViewerOverlay],
];

/** Calls through the gate: one that fails, then one that is answered. */
const goneAndBack = async () => {
  const call = launcherFetch({ url: "https://box.tail1234.ts.net", token: "t", device: true });
  vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("Failed to fetch")));
  await call("https://box.tail1234.ts.net/v1/health").catch(() => undefined);
  vi.stubGlobal("fetch", async () => new Response("{}"));
  await act(async () => {
    await call("https://box.tail1234.ts.net/v1/health");
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
};

for (const [name, path, use] of READS) {
  it(`${name}: again once the launcher is back, and not a third time`, async () => {
    Object.assign(launcher, { up: false, reads: {} });
    const Reader = () => {
      const drawn = use();
      return drawn === HandoffSettings || drawn === FileViewerOverlay ? createElement(drawn as () => null) : null;
    };
    if (path === "downloadFile") previewBotFile({ slug: "a", path: "out/a.txt", name: "a.txt" } as never);
    const root = createRoot(document.createElement("div"));
    await act(async () => {
      root.render(createElement(Reader));
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    expect(launcher.reads[path]).toBe(1);
    launcher.up = true;
    await goneAndBack();
    expect(launcher.reads[path]).toBe(2);
    await goneAndBack();
    expect(launcher.reads[path]).toBe(2);
    await act(async () => root.unmount());
  });
}
