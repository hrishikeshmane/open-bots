/**
 * Our plain inputs to T3's literal types, refusing values this build does not
 * know (pure: contracts types only, Node-safe).
 */
import type { ProviderInstanceConfig } from "@t3tools/contracts/providerInstance";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";

import { RUNTIME_MODES, type ProviderInstanceInput, type RuntimeModeName } from "./types.ts";

const KNOWN_RUNTIME_MODES: ReadonlySet<string> = new Set(Object.values(RUNTIME_MODES));

export function toT3RuntimeMode(mode: RuntimeModeName): RuntimeMode {
  if (!KNOWN_RUNTIME_MODES.has(mode)) throw new Error(`unknown runtime mode "${mode}" (known: ${[...KNOWN_RUNTIME_MODES].join(", ")})`);
  return mode as RuntimeMode;
}

export function toT3ProviderInstance(input: ProviderInstanceInput): ProviderInstanceConfig {
  return {
    driver: input.driver as ProviderInstanceConfig["driver"],
    ...(input.displayName === undefined ? {} : { displayName: input.displayName }),
    ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
    ...(input.environment === undefined
      ? {}
      : {
          environment: input.environment.map((entry) => ({
            name: entry.name,
            value: entry.value,
            sensitive: entry.sensitive ?? false,
            ...(entry.valueRedacted === true ? { valueRedacted: true } : {}),
          })),
        }),
    ...(input.config === undefined ? {} : { config: input.config }),
  } as ProviderInstanceConfig;
}
