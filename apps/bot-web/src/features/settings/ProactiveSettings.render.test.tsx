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

const state = vi.hoisted(() => ({ primary: null as null | { slug: string }, brief: false, checkIns: false, quietHoursOn: false }));
vi.mock("../../lib/proactive", () => ({
  saveProactive: vi.fn(async () => ({ ok: true })),
  useProactive: () => ({
    status: "ready",
    view: {
      primary: state.primary,
      settings: { brief: state.brief, checkIns: state.checkIns, checkInHours: 2 },
      window: { start: "22:00", end: "07:00", quietHoursOn: state.quietHoursOn },
      // The launcher's count: the brief (1) and the daily cap of check-ins (3).
      today: { runsAtMost: (state.brief ? 1 : 0) + (state.checkIns ? 3 : 0), maxCheckIns: 3 },
    },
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
  Object.assign(state, { primary: null, brief: false, checkIns: false, quietHoursOn: false });
});

const text = () => host.textContent ?? "";
const count = (needle: string) => text().split(needle).length - 1;

describe("ProactiveRows", () => {
  it("says how to get a brief and check-ins once when no Bot is primary", () => {
    act(() => root.render(createElement(ProactiveRows)));
    expect(count(PROACTIVE_COPY.noPrimary)).toBe(1);
    expect(text()).toContain("a message only when something can't wait");
  });

  it("tells it on the check-ins row when the brief is already on", () => {
    state.brief = true;
    act(() => root.render(createElement(ProactiveRows)));
    expect(count(PROACTIVE_COPY.noPrimary)).toBe(1);
  });

  it("says when the brief comes with quiet hours off, and the check-ins' numbers agree (qa-2 d-09, d-10, e-07)", () => {
    Object.assign(state, { primary: { slug: "openbot" }, brief: true, checkIns: true });
    act(() => root.render(createElement(ProactiveRows)));
    expect(text()).not.toContain("When quiet hours end");
    expect(text()).toContain("Each morning at 7:00 AM");
    expect(text()).toContain("at most 3 a day, at least 2 hours apart, only between 7:00 AM and 10:00 PM.");
    expect(text()).toContain("With the brief, at most 4 runs a day of its 48.");
    expect(text()).not.toContain("How often your primary Bot looks");
  });

  it("hangs the brief off quiet hours when they are on", () => {
    Object.assign(state, { primary: { slug: "openbot" }, brief: true, checkIns: true, quietHoursOn: true });
    act(() => root.render(createElement(ProactiveRows)));
    expect(text()).toContain("When quiet hours end (7:00 AM)");
    expect(text()).toContain("never in quiet hours.");
  });
});
