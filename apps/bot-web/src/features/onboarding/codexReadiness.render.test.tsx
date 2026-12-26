// @vitest-environment jsdom
/**
 * FI-04: the Codex readiness warnings (Allow once only until the offline checks pass, and the
 * T3-UI approvals notice) are shown under the Codex approvals row (Settings › Models and usage › Codex).
 */
import { normalizeCodexBotsInfo } from "@open-bots/bot-kit/control";
import { CODEX_VERIFY_COMMAND, CODEX_WRAPPER_GUIDE, codexReadinessChecks, codexWarningsOf, codexReadinessWarnings, type ReadinessReport } from "@open-bots/bot-kit/readiness";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../connection/launcher", () => ({ launcherInfo: () => null, recheck: vi.fn(), setUpBots: vi.fn(), setBotsOptions: vi.fn() }));
vi.mock("../../lib/codexBots", () => ({ CODEX_T3_WARNING: "t3 warning", recheckCodexBots: vi.fn(), setUpCodexBots: vi.fn() }));
vi.mock("../../connection/control", () => ({ useLauncherControl: () => null }));
vi.mock("./useReadiness", () => ({ useReadiness: () => ({}) }));

const { CheckRow } = await import("./ReadinessChecklist");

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

/** The Codex approvals row as Settings › Models and usage shows it under Codex. */
const approvalsRow = (shown: ReadinessReport) =>
  createElement("ul", null, createElement(CheckRow, { item: shown.checks.find((item) => item.id === "codex-approvals")!, info: null, environmentId: null, httpBaseUrl: null, codexWarnings: codexWarningsOf(shown.warnings) }));

function render(element: ReturnType<typeof createElement>) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(element));
  return { container, unmount: () => act(() => root.unmount()) };
}

describe("Codex readiness warnings are shown (FI-04)", () => {
  it("the Codex approvals row warns Allow once only, opens to the command and every Codex warning", () => {
    const view = render(approvalsRow(report({})));
    try {
      const row = view.container.querySelector('[data-testid="check-codex-approvals"]')!;
      expect(row.getAttribute("data-status")).toBe("warning");
      expect(row.textContent).toContain("Allow once only");
      // Warnings stay folded until opened; the row can be opened.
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

  it("once verified, the row is ok and names no internal server UI", () => {
    const view = render(approvalsRow(report({ state: "verified", reason: null, stamp: {} })));
    try {
      const row = view.container.querySelector('[data-testid="check-codex-approvals"]')!;
      expect(row.getAttribute("data-status")).toBe("ok");
      expect(view.container.textContent).not.toMatch(/\bT3\b/);
    } finally {
      view.unmount();
    }
  });
});

describe("a codex that is a wrapper and can't start for Bots", () => {
  const row = (sandbox: Record<string, unknown>) => {
    const input = codexInput({});
    const probe = { state: "ok" as const, info: normalizeCodexBotsInfo({ codexHome: "/s/codex-bots", configPresent: true, sandbox }) };
    const item = codexReadinessChecks({ ...input, probe }).find((check) => check.id === "codex-sandbox")!;
    return render(createElement("ul", null, createElement(CheckRow, { item, info: null, environmentId: null, httpBaseUrl: null, codexWarnings: [] })));
  };
  const open = (view: ReturnType<typeof render>) => act(() => view.container.querySelector<HTMLButtonElement>("[data-check-toggle]")!.click());

  it("says it plainly; opened, what to name, the wrapper's words and the guide's section; the sandbox's own failure has no such link", () => {
    const stuck = row({ available: false, problem: "corp-tool: no install", wrapperStuck: true });
    expect(stuck.container.textContent).toContain("Codex can't start");
    if (stuck.container.querySelector("[data-testid=check-codex-sandbox-detail]") === null) open(stuck);
    expect(stuck.container.querySelector("[data-check-toggle]")!.textContent).not.toMatch(/OPEN_BOTS_HOME_POINTERS|corp-tool/);
    expect(stuck.container.querySelector("[data-testid=check-codex-sandbox-detail]")!.textContent).toMatch(/OPEN_BOTS_HOME_POINTERS.*The wrapper said: corp-tool: no install/);
    const link = stuck.container.querySelector<HTMLAnchorElement>("[data-testid=check-codex-sandbox-guide]")!;
    expect([link.href, link.target, link.rel]).toEqual([CODEX_WRAPPER_GUIDE, "_blank", "noreferrer"]);
    stuck.unmount();
    const plain = row({ available: false, problem: "bwrap: no user namespaces" });
    if (plain.container.querySelector("[data-testid=check-codex-sandbox-detail]") === null) open(plain);
    expect(plain.container.querySelector("[data-testid=check-codex-sandbox-detail]")).not.toBeNull();
    expect(plain.container.querySelector("[data-testid=check-codex-sandbox-guide]")).toBeNull();
    plain.unmount();
  });
});
