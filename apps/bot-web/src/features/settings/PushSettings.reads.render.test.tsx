// @vitest-environment jsdom
/** The brief is read while the push answer is still out: one after the other, a slow launcher was waited for twice. */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({ push: { status: "loading" } as Record<string, unknown>, reads: 0 }));
vi.mock("../../lib/push", () => ({ usePush: () => state.push, savePush: async () => ({ ok: true }), sendTestPush: async () => ({ ok: true }) }));
vi.mock("../../lib/proactive", () => ({ useProactive: () => ((state.reads += 1), { status: "error", error: "the brief's own error" }), saveProactive: async () => ({ ok: true }) }));
vi.mock("../../connection/control", () => ({ useIsPhoneCredential: () => false }));
vi.mock("../../lib/bots", () => ({ useBotDirectory: () => ({ records: [] }) }));
vi.mock("./DevicePush", () => ({ DevicePushRows: () => null, GroupLabel: () => null }));
vi.mock("./QuietDayLine", () => ({ QuietDayLine: () => null }));
const { PushSettings } = await import("./PushSettings");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("both are asked for at once, and a push answer that failed shows its own error alone", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const draw = () => act(async () => root.render(createElement(PushSettings)));
  await draw();
  expect(host.querySelector("[data-testid=push-loading]")).not.toBeNull();
  expect(state.reads).toBeGreaterThan(0);
  state.push = { status: "error", error: "push failed", httpStatus: 0, value: null };
  await draw();
  await act(async () => root.unmount());
  await act(async () => createRoot(host).render(createElement(PushSettings)));
  expect(host.textContent).toContain("push failed");
  expect(host.textContent).not.toContain("the brief's own error");
});
