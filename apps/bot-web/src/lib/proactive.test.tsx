// @vitest-environment jsdom
/** The brief and check-ins are read again once the launcher that couldn't answer is back, without a reload. */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const launcher = vi.hoisted(() => ({ up: false, reads: 0, back: new Set<() => void>() }));
vi.mock("../connection/control", () => ({
  launcherControlClient: () => ({
    proactive: async () => ((launcher.reads += 1), launcher.up ? { ok: true, value: { settings: {} } } : { ok: false, status: 0, error: "Can't reach your computer right now." }),
  }),
}));
vi.mock("../connection/launcherGate", () => ({ onLauncherBack: (listener: () => void) => (launcher.back.add(listener), () => launcher.back.delete(listener)) }));
const { useProactive } = await import("./proactive");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("an error goes with the launcher's return, by one read; what is there isn't read again", async () => {
  let shown = "";
  const Reader = () => ((shown = useProactive().status), null);
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Reader)));
  expect([shown, launcher.reads]).toEqual(["error", 1]);
  const isBack = () => act(async () => launcher.back.forEach((listener) => listener()));
  launcher.up = true;
  await isBack();
  expect([shown, launcher.reads]).toEqual(["ready", 2]);
  await isBack();
  expect(launcher.reads).toBe(2);
  await act(async () => root.unmount());
});
