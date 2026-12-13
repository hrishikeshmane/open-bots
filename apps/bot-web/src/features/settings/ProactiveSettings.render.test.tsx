// @vitest-environment jsdom
/**
 * Settings › Notifications: with no primary Bot both rows are dimmed, and the sentence that says how
 * to get them shows once, on the first (design-2: it was on both rows, the same words twice). The
 * check-ins row then says what check-ins are.
 */
import { PROACTIVE_COPY } from "@open-bots/bot-kit/proactive";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ProactiveRows } from "./ProactiveSettings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({ primary: null as null | { slug: string }, brief: false, checkIns: false }));
vi.mock("../../lib/proactive", () => ({
  saveProactive: vi.fn(async () => ({ ok: true })),
  useProactive: () => ({
    status: "ready",
    view: { primary: state.primary, settings: { brief: state.brief, checkIns: state.checkIns, checkInHours: 2 }, window: { start: "22:00", end: "07:00" }, today: { runsAtMost: 6 } },
  }),
}));
vi.mock("../../connection/control", () => ({ useIsPhoneCredential: () => false }));
vi.mock("../../lib/bots", () => ({ useBotDirectory: () => ({ records: [] }) }));

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Object.assign(state, { primary: null, brief: false, checkIns: false });
});

const text = () => host.textContent ?? "";
const count = (needle: string) => text().split(needle).length - 1;

describe("ProactiveRows", () => {
  it("says how to get a brief and check-ins once when no Bot is primary", () => {
    act(() => root.render(createElement(ProactiveRows)));
    expect(count(PROACTIVE_COPY.noPrimary)).toBe(1);
    expect(text()).toContain(PROACTIVE_COPY.checkInsDetail);
  });

  it("tells it on the check-ins row when the brief is already on", () => {
    state.brief = true;
    act(() => root.render(createElement(ProactiveRows)));
    expect(count(PROACTIVE_COPY.noPrimary)).toBe(1);
  });
});
