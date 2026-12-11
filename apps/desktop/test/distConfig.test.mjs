import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { createRequire } from "node:module";

import { builderConfig, targetKey } from "../scripts/distConfig.mjs";

const { signsAdHoc, signAdHoc } = createRequire(import.meta.url)("../scripts/afterPack.cjs");

const here = path.dirname(fileURLToPath(import.meta.url));
const base = JSON.parse(fs.readFileSync(path.join(here, "..", "electron-builder.json"), "utf8"));

test("every platform builds the files a release names", () => {
  assert.deepEqual(base.mac.target, ["dmg", "zip"]);
  assert.deepEqual(base.linux.target, ["AppImage", "deb"]);
  assert.equal(base.dmg.artifactName, "OpenBots-${version}-${arch}.${ext}");
  assert.equal(base.mac.artifactName, "OpenBots-${version}-${arch}-mac.${ext}", "the zip's name can't collide with the dmg's");
  assert.equal(base.linux.artifactName, "OpenBots-${version}-${arch}.${ext}");
  // /usr/bin/openbots-desktop for the deb: never the name of the `openbots` command.
  assert.equal(base.linux.executableName, "openbots-desktop");
  assert.equal(base.mac.identity, undefined, "the config names no identity: dist.mjs decides ad hoc or the certificate");
});

test("a Mac build without a certificate is signed ad hoc by the afterPack hook, never notarized", () => {
  const config = builderConfig(base, { platform: "darwin", signed: false, serverBundled: false });
  // identity null: electron-builder signs nothing (it skips ad hoc signing on a pull request's build anyway).
  assert.deepEqual({ identity: config.mac.identity, notarize: config.mac.notarize }, { identity: null, notarize: false });
  assert.equal(base.mac.identity, undefined, "the base config is not changed");
  assert.equal(base.afterPack, "scripts/afterPack.cjs");
  const context = (platform, identity) => ({ electronPlatformName: platform, packager: { platformSpecificBuildOptions: { identity } } });
  assert.equal(signsAdHoc(context("darwin", config.mac.identity)), true);
  assert.equal(signsAdHoc(context("darwin", undefined)), false, "a build with a certificate is electron-builder's to sign");
  assert.equal(signsAdHoc(context("linux", null)), false);
  const calls = [];
  signAdHoc("/out/OpenBots.app", (command, args) => calls.push([command, ...args]));
  assert.deepEqual(calls, [
    ["codesign", "--force", "--deep", "--sign", "-", "/out/OpenBots.app"],
    ["codesign", "--verify", "--deep", "--strict", "/out/OpenBots.app"],
  ]);
});

test("a Mac build with a certificate leaves signing and notarization to electron-builder", () => {
  const config = builderConfig(base, { platform: "darwin", signed: true, serverBundled: false });
  assert.equal(config.mac.identity, undefined);
  assert.equal(config.mac.notarize, undefined);
  assert.equal(config.mac.hardenedRuntime, undefined, "electron-builder's default: on");
});

test("the chat server rides in the app's resources only when one was staged", () => {
  const without = builderConfig(base, { platform: "linux", signed: false, serverBundled: false });
  assert.deepEqual(without.extraResources, [{ from: "release/launcher/package", to: "openbots" }]);
  assert.equal(without.mac.identity, undefined, "ad hoc signing is macOS's");
  const withServer = builderConfig(base, { platform: "linux", signed: false, serverBundled: true });
  assert.deepEqual(withServer.extraResources.at(-1), { from: "release/server", to: "server" });
});

test("a build target's chat server is named as the launcher names it", () => {
  assert.equal(targetKey("darwin", "arm64"), "darwin-arm64");
  assert.equal(targetKey("linux", "x64"), "linux-x64");
});
