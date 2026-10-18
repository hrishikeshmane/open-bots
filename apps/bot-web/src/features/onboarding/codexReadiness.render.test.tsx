// @vitest-environment jsdom
/**
 * FI-04: the Codex readiness warnings (Allow once only until the offline checks pass, and the
 * T3-UI approvals notice) are shown: under the Codex approvals row on Get ready, and in Settings.
 */
import { normalizeCodexBotsInfo } from "@open-bots/bot-kit/control";
import { CODEX_VERIFY_COMMAND, codexReadinessChecks, codexReadinessWarnings, type ReadinessReport } from "@open-bots/bot-kit/readiness";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../connection/launcher", () => ({ launcherInfo: () => null, recheck: vi.fn(), setUpBots: vi.fn(), setBotsOptions: vi.fn() }));
vi.mock("../../lib/codexBots", () => ({ CODEX_T3_WARNING: "t3 warning", recheckCodexBots: vi.fn(), setUpCodexBots: vi.fn() }));
vi.mock("../../connection/control", () => ({ useLauncherControl: () => null }));
vi.mock("./useReadiness", () => ({ useReadiness: () => ({}) }));

const { ReadinessChecklist } = await import("./ReadinessChecklist");
const { CodexPanel } = await import("./BotsRuntime");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const codexInput = (verified: Record<string, unknown>) => ({
  connected: true,
  status: { instanceId: "codex-bots", configured: true, enabled: true, authenticated: true, authStatus: "authenticated", authType: null, authLabel: "Amazon Bedrock", status: "ready", message: null, homePath: "/s/codex-bots" } as const,
  probe: { state: "ok" as const, info: normalizeCodexBotsInfo({ codexHome: "/s/codex-bots", configPresent: true, sandbox: { available: true, problem: null }, verified }) },
});

function report(verified: Record<string, unknown>): ReadinessReport {
  const input = codexInput(verified);
  const checks = codexReadinessChecks(input);
  return { checks, warnings: codexReadinessWarnings(input), ready: true, blocked: [], unverified: [], done: 0, total: checks.length, attention: 0 };
}

function render(element: ReturnType<typeof createElement>) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(element));
  return { container, unmount: () => act(() => root.unmount()) };
}

describe("Codex readiness warnings are shown (FI-04)", () => {
  it("Get ready: the Codex approvals row warns Allow once only, opens to the command and every Codex warning", () => {
    const view = render(createElement(ReadinessChecklist, { report: report({}), info: null, environmentId: null, httpBaseUrl: null }));
    try {
      const row = view.container.querySelector('[data-testid="check-codex-approvals"]')!;
      expect(row.getAttribute("data-status")).toBe("warning");
      expect(row.textContent).toContain("Allow once only");
      // Warnings stay folded until opened; the row can be opened (it used to be a disabled toggle).
      const toggle = row.querySelector<HTMLButtonElement>("[data-check-toggle]")!;
      expect(toggle.disabled).toBe(false);
      act(() => toggle.click());
      const detail = view.container.querySelector('[data-testid="check-codex-approvals-detail"]')!;
      expect(detail.textContent).toContain(CODEX_VERIFY_COMMAND);
      const warnings = [...detail.querySelectorAll('[data-testid="codex-warnings"] [data-testid="readiness-warning"]')];
      expect(warnings.map((item) => item.getAttribute("data-severity"))).toEqual(["warning"]);
      expect(detail.textContent).not.toContain("Dropped permanently");
    } finally {
      view.unmount();
    }
  });

  it("Get ready: once verified, the row is ok and names no internal server UI", () => {
    const view = render(createElement(ReadinessChecklist, { report: report({ state: "verified", reason: null, stamp: {} }), info: null, environmentId: null, httpBaseUrl: null }));
    try {
      const row = view.container.querySelector('[data-testid="check-codex-approvals"]')!;
      expect(row.getAttribute("data-status")).toBe("ok");
      expect(view.container.textContent).not.toMatch(/\bT3\b/);
    } finally {
      view.unmount();
    }
  });

  it("Settings: the Codex panel says Allow once only with the command, and lists the warnings", () => {
    const shown = report({});
    const check = shown.checks.find((item) => item.id === "codex-approvals")!;
    const view = render(createElement(CodexPanel, { check, warnings: shown.warnings }));
    try {
      const panel = view.container.querySelector('[data-testid="codex-panel"]')!;
      expect(panel.querySelector('[data-testid="codex-approvals-summary"]')?.getAttribute("data-status")).toBe("warning");
      expect(panel.querySelector('[data-testid="command-line"]')?.textContent).toContain(CODEX_VERIFY_COMMAND);
      expect(panel.querySelectorAll('[data-testid="readiness-warning"]').length).toBe(1);
    } finally {
      view.unmount();
    }
    // Not set up and nothing to say: no panel.
    const none = render(createElement(CodexPanel, { check: { ...check, status: "off" }, warnings: [] }));
    try {
      expect(none.container.querySelector('[data-testid="codex-panel"]')).toBeNull();
    } finally {
      none.unmount();
    }
  });
});
