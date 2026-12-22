// @vitest-environment jsdom
/**
 * The overlays the app mounts, read from the real registry (features/index.ts collects every
 * feature's register.ts with the same glob the app uses). An overlay's own render test passes
 * whether or not the app ever mounts it: this one fails, by name, when one is no longer registered.
 * Inside the desktop app the main window adds its bridge (features/desktop), held below too.
 */
import { describe, expect, it, vi } from "vite-plus/test";

/** Every overlay a person depends on, in a browser: what each one does is in its register.ts. */
const BROWSER_OVERLAYS = [
  "bots.cut-create",
  "bots.openbot",
  "bots.session-restarter",
  "connection.browser-requests",
  "connection.device-renewal",
  "connection.disk-full",
  "connection.reconnect-when-back",
  "connection.signed-out",
  "connectors.dialog",
  "details.panel-tab",
  "files.viewer",
  "pwa.overlay",
  "pwa.reach",
  "pwa.viewport",
  "roster.overlay",
  "voice.stopper",
];

const overlayIds = async () => {
  const { registry } = await import("./index");
  return registry.overlays.map((overlay) => overlay.id).toSorted();
};

// Each case imports every feature, which is what it checks: 3 s alone. The first run after a change
// that empties the compiled modules' cache compiles all of them too, beside the rest of the package:
// 66 to 90 s on a 48-core computer, 29 s of it with nothing else running.
const IMPORT_ALL = { timeout: 180_000 };

describe("the app's overlays", () => {
  it("mounts every overlay a person depends on, in a browser (and nothing unnamed)", IMPORT_ALL, async () => {
    vi.resetModules();
    expect(await overlayIds()).toEqual(BROWSER_OVERLAYS);
  });

  it("adds the desktop app's bridge in its main window", IMPORT_ALL, async () => {
    vi.resetModules();
    vi.doMock("../lib/desktop", async (importOriginal) => ({ ...(await importOriginal<typeof import("../lib/desktop")>()), desktop: { role: "main", platform: "linux" }, followPalette: () => undefined }));
    try {
      expect(await overlayIds()).toEqual([...BROWSER_OVERLAYS, "desktop.bridge"].toSorted());
    } finally {
      vi.doUnmock("../lib/desktop");
    }
  });
});
