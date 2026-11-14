// From T3 Code's apps/mobile/metro.config.js (SYNC.md): the default Expo config plus a watch folder
// over the workspace. Ours is the OpenBots checkout: the app's own files and packages/* live there
// (the overlay mounts them into vendor/t3code), and pnpm's node_modules live under vendor/t3code.
const fs = require("node:fs");
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const projectRoot = __dirname;
// This file's real place (the mount links it into vendor/t3code/apps/bot-mobile): the checkout's apps/bot-mobile.
const repoRoot = path.resolve(path.dirname(fs.realpathSync(__filename)), "../..");
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const under = (...segments) => new RegExp(`^${escape(path.join(repoRoot, ...segments))}[/\\\\].*`);

/** @type {import("expo/metro-config").MetroConfig} */
const config = getDefaultConfig(projectRoot);
config.watchFolders = [...new Set([...(config.watchFolders ?? []), repoRoot])];
config.resolver = {
  ...config.resolver,
  // Never crawl agent worktrees, build output, or T3's own apps (only its packages and node_modules).
  blockList: [
    ...(Array.isArray(config.resolver?.blockList) ? config.resolver.blockList : config.resolver?.blockList ? [config.resolver.blockList] : []),
    under(".claude"),
    under(".cache"),
    under("apps", "bot-web"),
    under("apps", "desktop"),
    under("apps", "bot-mobile", "ios"),
    under("apps", "bot-mobile", "android"),
    under("vendor", "t3code", "apps", "web"),
    under("vendor", "t3code", "apps", "server"),
    under("vendor", "t3code", "apps", "desktop"),
    under("vendor", "t3code", "apps", "marketing"),
    under("vendor", "t3code", "apps", "mobile"),
    under("vendor", "t3code", "apps", "bot-web"),
    under("vendor", "t3code", "apps", "bot-mobile", "ios"),
    under("vendor", "t3code", ".repos"),
  ],
};

module.exports = config;
