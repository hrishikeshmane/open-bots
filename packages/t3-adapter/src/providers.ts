/**
 * Server config → our provider and server-info views. Pure (contracts types
 * only), so both the browser areas and Node scripts use it.
 */
import type { ServerConfig, ServerProvider } from "@t3tools/contracts";

import { serverCopy } from "./copy.ts";
import type { ProviderView, ServerInfo } from "./types.ts";

/**
 * Drivers whose turns take image attachments. T3 does not report this per instance: ACP agents
 * (the fake, Grok…) negotiate `promptCapabilities.image` inside the session, and a turn with an
 * image fails before the prompt when the agent says no. Unknown drivers get no attach button.
 */
const IMAGE_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent", "codex"]);

/**
 * Whether "Tidy up" can run on this provider: T3's `providerSupportsManualCompaction` (it lists
 * `compact`, ContextWindowMeter.logic.ts), but never on an ACP-registry agent. T3's registry flavor
 * has no `compactThread`, so its server fails `/compact` there ("This provider does not support
 * context compaction", RunExecutionService) whatever the agent lists. Claude and Codex compact.
 */
export function supportsCompact(provider: Pick<ServerProvider, "driver" | "slashCommands">): boolean {
  return provider.driver !== "acpRegistry" && (provider.slashCommands ?? []).some((command) => command.name === "compact");
}

export function toProviderView(provider: ServerProvider): ProviderView {
  return {
    instanceId: provider.instanceId,
    driver: provider.driver,
    displayName: provider.displayName ?? null,
    enabled: provider.enabled,
    installed: provider.installed,
    status: provider.status,
    authStatus: provider.auth.status,
    authLabel: provider.auth.email ?? provider.auth.label ?? null,
    authType: provider.auth.type ?? null,
    // T3 writes these (an install hint, a login problem): in OpenBots' words (copy.ts).
    message: serverCopy(provider.message ?? null),
    checkedAt: provider.checkedAt ?? null,
    homePath: provider.runtimePaths?.homePath ?? null,
    models: provider.models.map((model) => ({ slug: model.slug, name: model.name, isDefault: model.isDefault === true })),
    imageAttachments: IMAGE_DRIVERS.has(provider.driver),
    supportsCompact: supportsCompact(provider),
  };
}

export function toServerInfo(config: ServerConfig): ServerInfo {
  return {
    serverVersion: config.environment.serverVersion ?? null,
    providers: config.providers.map(toProviderView),
  };
}
