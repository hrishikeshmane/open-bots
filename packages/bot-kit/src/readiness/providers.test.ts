import type { BotsProviderStatus } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import type { CheckStatus, ReadinessCheck } from "./reportTypes.ts";
import { CODEX_CANT_START } from "./codex.ts";
import { builtinProviderChecks, claudeLoginLabel, codexLoginLabel, isProviderCheck, providerRows, providersLine } from "./providers.ts";

const check = (id: string, status: CheckStatus, over: Partial<ReadinessCheck> = {}): ReadinessCheck => ({
  id,
  group: id.startsWith("provider") ? "providers" : "bots",
  title: id,
  status,
  summary: `${id} ${status}`,
  hint: null,
  commands: [],
  action: null,
  blocking: false,
  ...over,
});
const status = (over: Partial<BotsProviderStatus> = {}): BotsProviderStatus => ({
  instanceId: "claude-bots",
  configured: true,
  enabled: true,
  authenticated: true,
  authStatus: "authenticated",
  authType: "bedrock",
  authLabel: null,
  status: "ready",
  message: null,
  homePath: null,
  ...over,
});
const codexOk = [check("codex-bots-instance", "ok"), check("codex-bots-login", "ok"), check("codex-sandbox", "ok"), check("codex-approvals", "ok")];
const rows = (checks: ReadonlyArray<ReadinessCheck>, claude = status(), codex: BotsProviderStatus | null = status({ instanceId: "codex-bots", authType: null })) => {
  const [c, x] = providerRows({ checks }, { claude, codex });
  return { claude: c!, codex: x! };
};

describe("providerRows", () => {
  it("says how the Bots' Claude is signed in, in a few words", () => {
    const signedIn = [check("bots-instance", "ok"), check("bots-login", "ok"), ...codexOk];
    expect(rows(signedIn).claude).toMatchObject({ title: "Claude", dot: "ready", headline: "Signed in · Amazon Bedrock", action: null, needsYou: false });
    expect(rows(signedIn, status({ authType: "apiKey" })).claude.headline).toBe("Signed in · API key");
    expect(rows(signedIn, status({ authType: "max", authLabel: "Claude Max Subscription" })).claude.headline).toBe("Signed in · Claude.ai");
    expect(rows(signedIn).codex).toMatchObject({ title: "Codex", dot: "ready", headline: "Signed in · ChatGPT" });
  });
  it("offers Sign in, Set up or Re-check: the one action that moves it on", () => {
    expect(rows([check("bots-instance", "ok"), check("bots-login", "error", { action: "refresh-bots" })]).claude).toMatchObject({ dot: "error", headline: "Not signed in", action: "sign-in", needsYou: true });
    expect(rows([check("bots-instance", "todo", { action: "ensure-bots" }), check("bots-login", "off")]).claude).toMatchObject({ headline: "Not set up", action: "ensure-bots", needsYou: true });
    expect(rows([check("bots-instance", "ok"), check("bots-login", "unknown", { action: "refresh-bots" })]).claude).toMatchObject({ dot: "neutral", action: "refresh-bots" });
    expect(rows([check("bots-instance", "pending"), check("bots-login", "pending")]).claude).toMatchObject({ headline: "Checking…", action: null });
    // Codex is optional: Not set up is quiet and never opens by itself.
    const codex = rows([check("codex-bots-instance", "todo", { action: "ensure-codex-bots" }), check("codex-bots-login", "off")]).codex;
    expect(codex).toMatchObject({ dot: "disabled", headline: "Not set up", action: "ensure-codex-bots", needsYou: false });
    expect(rows([check("codex-bots-instance", "ok"), check("codex-bots-login", "unknown", { action: "refresh-codex-bots" }), check("codex-sandbox", "ok")]).codex).toMatchObject({ headline: "Set up", action: "refresh-codex-bots" });
    expect(rows([check("codex-bots-instance", "ok"), check("codex-bots-login", "ok"), check("codex-sandbox", "error", { summary: "no userns" })]).codex).toMatchObject({ dot: "error", headline: "Needs attention", detail: "no userns" });
    // A wrapper that can't start: the title alone, which a phone's closed row has room for.
    expect(rows([check("codex-bots-instance", "ok"), check("codex-bots-login", "ok"), check("codex-sandbox", "error", { title: CODEX_CANT_START, summary: "One more setting." })]).codex.detail).toBe("Codex can't start");
  });
  it("says a sign-in Claude refused, though the server still reads it as signed in; the row's own Sign in again is the way", () => {
    const refused = rows([check("bots-instance", "ok"), check("bots-login", "error", { action: "sign-in-again" })], status({ authType: "max", authLabel: "Claude Pro" })).claude;
    expect(refused).toMatchObject({ dot: "error", headline: "Sign-in refused", detail: null, action: null, needsYou: true });
    expect(providersLine([refused])).toBe("Claude: Sign-in refused");
  });
  it("keeps a dev launcher's switched-off Claude quiet, with its reason", () => {
    expect(rows([check("bots-instance", "off", { summary: "off: fake agent" }), check("bots-login", "off")]).claude).toMatchObject({ dot: "disabled", headline: "Off", detail: "off: fake agent", action: null });
  });
  it("owns the provider checks, which Diagnostics leaves out", () => {
    const all = [check("server", "ok", { group: "server" }), check("provider:claudeAgent", "off"), check("bots-instance", "ok"), check("bots-login", "ok"), check("sandbox", "ok"), check("mcp", "ok"), check("executor", "warning"), ...codexOk];
    expect(all.filter((item) => !isProviderCheck(item)).map((item) => item.id)).toEqual(["server", "sandbox", "mcp", "executor"]);
    expect(builtinProviderChecks({ checks: all }).map((item) => item.id)).toEqual(["provider:claudeAgent"]);
    const { claude, codex } = rows(all);
    expect(claude.checks.map((item) => item.id)).toEqual(["bots-instance", "bots-login"]);
    expect(codex.checks.map((item) => item.id)).toEqual(["codex-bots-instance", "codex-bots-login", "codex-sandbox", "codex-approvals"]);
  });
  it("sums the providers up in one line for the account menu", () => {
    const line = (checks: ReadonlyArray<ReadinessCheck>) => providersLine(providerRows({ checks }, { claude: status(), codex: status({ instanceId: "codex-bots" }) }));
    expect(line([check("bots-instance", "ok"), check("bots-login", "ok"), check("codex-bots-instance", "todo")])).toBe("Claude signed in");
    expect(line([check("bots-instance", "ok"), check("bots-login", "ok"), ...codexOk])).toBe("Claude and Codex signed in");
    expect(line([check("bots-instance", "ok"), check("bots-login", "error")])).toBe("Sign in to Claude");
    expect(line([check("bots-instance", "todo"), check("bots-login", "off")])).toBe("Set up Claude");
  });
  it("names logins plainly", () => {
    expect(claudeLoginLabel({ authType: null, authLabel: "Inherited Amazon Bedrock" })).toBe("Amazon Bedrock");
    expect(codexLoginLabel({ authType: "apiKey", authLabel: null })).toBe("API key");
  });
});
