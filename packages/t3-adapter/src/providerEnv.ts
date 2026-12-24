/**
 * The environment T3 starts a provider's CLI with, for the launcher's own runs of the same CLI
 * (control/codexBotsConfig.mjs codexEnvironment): the server's environment without an AppImage's
 * mount, the instance's `environment` over it in its order, and T3's CLI install folders after
 * PATH's own. T3 does this inside Effect (provider-core `mergeProviderInstanceEnvironment`, then
 * `withVendorCliInstallPath`) in a package the launcher doesn't load; the pieces are T3's own, and
 * apps/openbots/test/codexEnvironment.test.mjs compares the whole with T3's.
 */
import { stripAppImageRuntimeEnv } from "@t3tools/shared/appImageRuntimeEnv";
import { vendorCliInstallDirectories } from "@t3tools/shared/vendorCliInstall";

export interface ProviderEnvInput {
  /** What the server itself runs with (its `HOME` included). */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The provider instance's `environment`. */
  readonly environment: ReadonlyArray<{ readonly name: string; readonly value: string }>;
  readonly platform?: NodeJS.Platform;
}

export function providerProcessEnv({ env, environment, platform = process.platform }: ProviderEnvInput): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [name, value] of Object.entries(stripAppImageRuntimeEnv({ ...env }))) if (value !== undefined) next[name] = value;
  for (const { name, value } of environment) next[name] = value;
  if (next.PATH === undefined) return next;
  const bare = (dir: string) => dir.replace(/\/+$/u, "");
  const present = new Set(next.PATH.split(":").map(bare));
  const missing = vendorCliInstallDirectories({ platform, home: next.HOME ?? "", env: next }).filter((dir) => !present.has(bare(dir)));
  return { ...next, PATH: [next.PATH, ...missing].join(":") };
}
