// What `npm run dist` hands electron-builder: electron-builder.json plus what only a build knows
// (dist.mjs). Pure, so its rules are tested (test/distConfig.test.mjs).

/** The chat server's name for a build target: `<platform>-<arch>` (serverFetch.mjs platformKey). */
export const targetKey = (platform, arch) => `${platform}-${arch}`;

/**
 * `base` (electron-builder.json) for one build.
 * - `serverBundled`: the chat server archive in release/server rides in the app's resources.
 * - macOS without a certificate (`signed` false): electron-builder signs nothing (`identity: null`)
 *   and scripts/afterPack.cjs signs the app ad hoc, so the bundle is sealed and opens on Apple
 *   silicon (an unsigned or half-signed one is "damaged"). electron-builder's own ad hoc path
 *   (`identity: "-"`) is skipped on a pull request's build, which is why the hook does it. No
 *   notarization. With a certificate electron-builder finds it itself (CSC_LINK), turns on the
 *   hardened runtime and notarizes when the App Store Connect key is in the environment.
 */
export function builderConfig(base, { platform, signed, serverBundled }) {
  const config = structuredClone(base);
  if (serverBundled) config.extraResources = [...(config.extraResources ?? []), { from: "release/server", to: "server" }];
  if (platform === "darwin" && !signed) config.mac = { ...config.mac, identity: null, notarize: false };
  return config;
}
