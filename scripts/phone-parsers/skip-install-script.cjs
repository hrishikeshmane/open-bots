// pnpm's own configuration hook, given to every pnpm this repo starts (scripts/lib/common.mjs
// PNPM_ENV): react-native-enriched-markdown's install script never runs. It downloads parser sources
// from npm by version and checks them against nothing; phoneParsers.mjs fetches the same files
// against digests we commit. T3's workspace allows that script, and vendor/ is never edited.
const LIBRARY = "react-native-enriched-markdown";

module.exports = {
  hooks: {
    updateConfig(config) {
      const allowBuilds = { ...config.allowBuilds, [LIBRARY]: false };
      for (const key of Object.keys(allowBuilds)) if (key.startsWith(`${LIBRARY}@`)) allowBuilds[key] = false;
      return { ...config, allowBuilds };
    },
  },
};
