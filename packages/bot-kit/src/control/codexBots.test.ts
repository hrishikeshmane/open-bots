import { describe, expect, it } from "vite-plus/test";

import { codexApprovalLookupProblem, normalizeCodexApprovalCheck, normalizeCodexBotsInfo } from "./codexBots.ts";

describe("normalizeCodexBotsInfo", () => {
  it("fails closed on a missing or odd answer", () => {
    const info = normalizeCodexBotsInfo({ configPresent: "yes", sandbox: { available: "maybe" }, codexConfigInFolder: [{ folder: "/b/alpha", names: [".codex", 5] }, "bad"], approvalChecks: "x" });
    expect(info.instanceId).toBe("codex-bots");
    expect(info.configPresent).toBe(false);
    expect(info.sandbox).toEqual({ available: null, problem: null });
    expect(info.codexConfigInFolder).toEqual([{ folder: "/b/alpha", names: [".codex"] }]);
    expect(info.approvalChecks).toEqual({ read: 0, unread: 0, lastReadAt: null, lastUnread: null });
    expect(info.verified).toEqual({ state: "unverified", reason: null, codexVersion: null, passedAt: null, command: null });
    expect(normalizeCodexBotsInfo(null).providerEnvironment).toEqual([]);
  });
  it("keeps what the launcher sends", () => {
    const info = normalizeCodexBotsInfo({
      instanceId: "codex-bots",
      codexHome: "/s/codex-bots",
      configPresent: true,
      providerEnvironment: [{ name: "PATH", value: "/usr/bin" }, { name: 3 }],
      codex: { path: "/t/bin/codex", realpath: "/t/x", wrapper: true },
      sandbox: { available: true, problem: null },
      approvalChecks: { read: 2, unread: 1, lastReadAt: "2026-10-15T20:00:00Z", lastUnread: { at: "2026-10-15T19:00:00Z", kind: "command", reason: "no such call" } },
    });
    expect(info.providerEnvironment).toEqual([{ name: "PATH", value: "/usr/bin" }]);
    expect(info.codex).toEqual({ path: "/t/bin/codex", realpath: "/t/x", wrapper: true });
    expect(info.approvalChecks.unread).toBe(1);
  });
});

describe("normalizeCodexApprovalCheck", () => {
  it("is unknown unless the launcher says otherwise", () => {
    expect(normalizeCodexApprovalCheck(null)).toEqual({ verdict: "unknown", reason: "OpenBots gave no reason", sessionAllowed: false });
    expect(normalizeCodexApprovalCheck({ verdict: "", reason: 4 })).toEqual({ verdict: "unknown", reason: "OpenBots gave no reason", sessionAllowed: false });
    expect(normalizeCodexApprovalCheck({ verdict: "allowed", reason: "ok", paths: ["/b/a/MEMORY.md", 1], sessionAllowed: true })).toEqual({ verdict: "allowed", reason: "ok", paths: ["/b/a/MEMORY.md"], sessionAllowed: true });
    // Only a literal true allows the session option (fail closed).
    expect(normalizeCodexApprovalCheck({ verdict: "sandboxed", reason: "ok", sessionAllowed: "yes" }).sessionAllowed).toBe(false);
  });
});

describe("codexApprovalLookupProblem", () => {
  const checks = (lastReadAt: string | null, lastUnread: { at: string; kind: string; reason: string } | null) => ({ approvalChecks: { read: 1, unread: 1, lastReadAt, lastUnread } });
  it("is a problem only while the last lookup that failed has not been followed by one that worked", () => {
    expect(codexApprovalLookupProblem(checks(null, null))).toBeNull();
    expect(codexApprovalLookupProblem(checks(null, { at: "2026-10-15T19:00:00Z", kind: "file-change", reason: "no such call" }))).toMatch(/file change.*no such call.*verify:codex-bots-offline/);
    expect(codexApprovalLookupProblem(checks("2026-10-15T20:00:00Z", { at: "2026-10-15T19:00:00Z", kind: "command", reason: "x" }))).toBeNull();
    expect(codexApprovalLookupProblem(checks("2026-10-15T18:00:00Z", { at: "2026-10-15T19:00:00Z", kind: "command", reason: "x" }))).toMatch(/command/);
  });
});
