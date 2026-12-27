/**
 * Server config → our provider and server-info views. Pure (contracts types
 * only), so both the browser areas and Node scripts use it.
 */
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts/chatAttachment";
import { type ServerConfig, type ServerProvider } from "@t3tools/contracts/server";

import { serverCopy } from "./copy.ts";
import { effortOf } from "./modelSelection.ts";
import type { ProviderPromptView, ProviderView, ServerInfo } from "./types.ts";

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

/** Each name once (the first a provider lists), as T3's `dedupeProviderSkillsByName` keeps them. */
function prompts(list: ReadonlyArray<{ readonly name: string; readonly description?: string | undefined; readonly shortDescription?: string | undefined }>): ReadonlyArray<ProviderPromptView> {
  const seen = new Set<string>();
  return list.flatMap((entry) => {
    if (seen.has(entry.name)) return [];
    seen.add(entry.name);
    return [{ name: entry.name, description: entry.shortDescription ?? entry.description ?? null }];
  });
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
    models: provider.models.map((model) => ({ slug: model.slug, name: model.name, isDefault: model.isDefault === true, effort: effortOf(model) })),
    imageAttachments: IMAGE_DRIVERS.has(provider.driver),
    supportsCompact: supportsCompact(provider),
    slashCommands: prompts(provider.slashCommands ?? []),
    // Agent-only skills (Claude's `user-invocable: false`) are never offered to a person (T3's rule).
    skills: prompts((provider.skills ?? []).filter((skill) => skill.enabled && skill.userInvocable !== false)),
  };
}

export function toServerInfo(config: ServerConfig): ServerInfo {
  return {
    serverVersion: config.environment.serverVersion ?? null,
    providers: config.providers.map(toProviderView),
    // T3's `clampFileAttachmentUploadBytes`: a larger advertised size must not admit what a turn refuses.
    fileAttachments: config.environment.capabilities.fileAttachments ? { maxUploadBytes: Math.min(config.environment.capabilities.fileAttachments.maxUploadBytes, PROVIDER_SEND_TURN_MAX_FILE_BYTES) } : null,
    freshContext: config.environment.capabilities.freshContext === true,
  };
}
