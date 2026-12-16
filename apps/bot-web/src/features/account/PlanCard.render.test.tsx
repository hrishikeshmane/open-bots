// @vitest-environment jsdom
/**
 * Settings › Models and usage, as UsagePage draws it: the Usage card, then Limits. Settings' search
 * and links offer the row `plan-limits` (sections.ts) on every install, so it must be on the page
 * whatever the provider reports: the rings' section with plan windows; with none (an API key, a
 * Bedrock login, the fake provider) the Usage card, which says why there are no limits to show.
 */
import type { PlanMeter } from "@open-bots/bot-kit/usage";
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tanstack/react-router", () => ({ useLocation: () => "" }));
vi.mock("../../connection/client", () => ({ t3: {} }));
vi.mock("../../lib/codexBots", () => ({ useCodexBots: () => ({ state: "loading" }) }));
vi.mock("../connection/launcher", () => ({ launcherInfo: () => null, useLauncher: () => ({ state: "loading" }) }));
vi.mock("./usePlan", () => ({ usePlan: () => ({ meter: null }), useRecentUsage: () => null, useUsageForecast: () => null }));

const { PlanRingsView, UsageSummaryCard } = await import("./PlanCard");

const NOW = Date.parse("2026-12-12T10:00:00.000Z");
const ACCOUNT = { driver: "claudeAgent" } as unknown as PlanMeter["account"];
const NO_WINDOWS: PlanMeter = { account: ACCOUNT, window: null, windows: [], label: "Claude", note: "Not reported by this login." };
const session = { id: "five_hour", kind: "session", label: "5-hour", usedPercent: 40, resetsAt: "2026-12-12T13:00:00.000Z", windowDurationMins: 300 };
const WITH_WINDOWS: PlanMeter = { account: ACCOUNT, window: session, windows: [session], label: "Claude Max", note: null };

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
});

function renderPage(meter: PlanMeter | null, environmentId: string | null = "env") {
  const state = { weekly: null, meter, forecast: null, pending: null, split: null };
  act(() =>
    root.render(
      createElement(
        Fragment,
        null,
        createElement(UsageSummaryCard, { environmentId: environmentId as never, nowMs: NOW, recent: null, state }),
        environmentId === null ? null : createElement(PlanRingsView, { meter, nowMs: NOW }),
      ),
    ),
  );
}

const limits = () => host.querySelectorAll("#plan-limits");

describe("Settings › Models and usage: the Limits row is on the page", () => {
  it("with plan windows: the rings' section, and the Usage card is not it", () => {
    renderPage(WITH_WINDOWS);
    expect(limits()).toHaveLength(1);
    expect(limits()[0]!.getAttribute("data-testid")).toBe("settings-plan-limits");
    expect(host.querySelector("[data-testid=plan-rings]")).not.toBeNull();
  });

  it("with no plan windows: the Usage card, which says why there are none, focusable as a row", () => {
    renderPage(NO_WINDOWS);
    expect(limits()).toHaveLength(1);
    const target = limits()[0] as HTMLElement;
    expect(target.getAttribute("data-testid")).toBe("plan-card");
    expect(target.textContent).toContain("No plan limits to show.");
    expect(target.textContent).toContain("Not reported by this login.");
    expect(target.tabIndex).toBe(-1);
    expect(host.querySelector("[data-testid=plan-rings]")).toBeNull();
  });

  it("with no plan read yet, or no server: the Usage card", () => {
    renderPage(null);
    expect(limits()).toHaveLength(1);
    expect(limits()[0]!.getAttribute("data-testid")).toBe("plan-card");
    renderPage(null, null);
    expect(limits()).toHaveLength(1);
    expect(limits()[0]!.textContent).toContain("Connect this browser to see plan usage.");
    expect(limits()[0]!.textContent).not.toMatch(/server/i);
  });
});
