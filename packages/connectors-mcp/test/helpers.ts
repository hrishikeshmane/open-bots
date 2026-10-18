/** Shared test helpers: rules contexts, gates and installed rules built the way the CLI builds them. */
import type { ConnectorBackend } from "../src/backend/backend.ts";
import { buildCatalog, type Catalog } from "../src/catalog.ts";
import type { Overrides } from "../src/classify.ts";
import type { RulesGate } from "../src/gateway.ts";
import type { InstalledRules } from "../src/installed-rules.ts";
import { buildManifest, claudeSettings, parseRulesGate, serverKeys, type RulesContext } from "../src/rules.ts";
import { formatAllowlist, parseAllowlist } from "../src/scope.ts";
import type { ConnectorMode } from "../src/types.ts";

/** Allowlist granting every class except financial for the fixture apps (and financial for stripe). */
export const ALL_APPS = "gmail:read+write+outbound+destructive,notes:read+write+destructive,stripe:read+write+financial";

export const context = (overrides: Partial<RulesContext> = {}): RulesContext => {
  const launch = (mode: ConnectorMode) => ({
    command: "/usr/bin/node",
    args: ["/repo/packages/connectors-mcp/src/cli.ts", "serve", "--bot", "chief", "--apps", "gmail:read", "--bot-dir", "/bots/chief", "--mode", mode],
    env: {
      CONNECTORS_EXECUTOR_URL: "http://127.0.0.1:4312",
      CONNECTORS_EXECUTOR_KEY_FILE: "/home/u/.open-bots/executor/api.key",
      CONNECTORS_AUDIT_FILE: "/home/u/.open-bots/audit/chief.jsonl",
      CONNECTORS_RULES_MANIFEST: "/home/u/.open-bots/connectors/chief/manifest.json",
    },
  });
  return {
    botId: "chief",
    serverName: "connectors",
    allowlist: "gmail:read",
    launch: { interactive: launch("interactive"), unattended: launch("unattended") },
    protectRead: ["/home/u/.open-bots/executor/api.key", "/home/u/.executor"],
    protectWrite: ["/home/u/.open-bots/audit/chief.jsonl", "/home/u/.open-bots/connectors/chief"],
    executorHosts: ["127.0.0.1:4312"],
    generatedAt: "2026-10-14T12:00:00.000Z",
    ...overrides,
  };
};

const catalogFor = (backend: ConnectorBackend, apps: string, overrides?: Overrides) =>
  buildCatalog(backend, parseAllowlist(apps), overrides ? { overrides } : {});

/** The gate one adapter process would enforce, from a manifest of the backend's current catalog. */
export const gateFor = async (
  backend: ConnectorBackend,
  apps: string,
  mode: ConnectorMode,
  options: { overrides?: Overrides; edit?: (catalog: Catalog) => Catalog } = {},
): Promise<RulesGate> => {
  const catalog = await catalogFor(backend, apps, options.overrides);
  const ctx = context({ allowlist: formatAllowlist(parseAllowlist(apps)), withUnattended: mode === "unattended" });
  const manifest = buildManifest(options.edit ? options.edit(catalog) : catalog, ctx);
  return parseRulesGate(JSON.parse(JSON.stringify(manifest)), { bot: "chief", server: serverKeys("connectors")[mode], mode });
};

/** Installed Claude rules exactly as the bundle's claude-settings.json would install them. */
export const installedFor = async (backend: ConnectorBackend, apps: string, mode: ConnectorMode = "interactive"): Promise<InstalledRules> => {
  const catalog = await catalogFor(backend, apps);
  const settings = claudeSettings(catalog, context({ withUnattended: mode === "unattended" })) as { permissions: { ask: string[] } };
  return { asks: (qualified) => settings.permissions.ask.includes(qualified) };
};
