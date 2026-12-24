// @vitest-environment jsdom
/** While the page waits for a slow launcher to say who has the server's port, it says that the server isn't answering. */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({ phase: "connecting", slow: false }));
vi.mock("../../connection/hooks", () => ({ useActiveEnvironment: () => null, useConnectionState: () => ({ phase: state.phase, ready: state.phase === "connected", error: null }), useConnectionStatus: () => null, useServerInfo: () => null }));
vi.mock("../../connection/control", () => ({ useLauncherControl: () => null }));
vi.mock("../../connection/keptData", () => ({ isSignedOut: () => false, subscribeKept: () => () => undefined }));
vi.mock("../../connection/serverPort", () => ({ lacksKey: () => false, useSlowAnswer: () => state.slow }));
const { useServerHealth } = await import("./health");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("a slow answer reads as down while it connects, marked as only asking; a connection that is there does not", async () => {
  let seen: { readonly state: string; readonly asking?: true } = { state: "" };
  const Reader = () => ((seen = useServerHealth({ environmentId: "env", label: "x", httpBaseUrl: "http://127.0.0.1:4773" } as never)), null);
  const root = createRoot(document.createElement("div"));
  const read = async (next: Partial<typeof state>) => {
    Object.assign(state, next);
    await act(async () => root.render(createElement(Reader)));
    return [seen.state, seen.asking];
  };
  expect(await read({})).toEqual(["connecting", undefined]);
  expect(await read({ slow: true })).toEqual(["server-down", true]);
  expect(await read({ phase: "connected" })).toEqual(["connected", undefined]);
  await act(async () => root.unmount());
});
