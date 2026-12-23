// A Bot folder made through POST /v1/bots/:bot/folder is whole when the route hands it on: its
// empty `.git` stand-in is there BEFORE any bots-settings ensure runs, so a session that starts in
// the folder between the create and the ensure finds no place to `git init` a repository.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { botsRoutes } from "../src/control/botsApi.mjs";
import { BOTS_SETTINGS_LOCK } from "../src/control/botsSettings.mjs";
import { whileWriting } from "../src/control/botsSettingsThread.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

function machine() {
  const home = fs.realpathSync(scratchDir("openbots-folder-create-"));
  const state = path.join(home, "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  return controlPaths(layout, { home, env: { PATH: "/usr/bin:/bin" } });
}

describe("a Bot folder made through the route", () => {
  it("has its empty .git directory before the route's ensure runs", async () => {
    const paths = machine();
    const seen = [];
    const routes = botsRoutes({
      paths,
      readJson: async () => ({}),
      finishBotDelete: async () => {},
      removeBotRecord: async () => {},
      // Where the server runs the bots-settings ensure: record what the folder holds when it is called.
      afterFolderChange: async (result) => {
        const git = path.join(result.path, ".git");
        const stat = fs.lstatSync(git, { throwIfNoEntry: false });
        seen.push({ dir: stat?.isDirectory() === true && !stat.isSymbolicLink(), entries: stat?.isDirectory() ? fs.readdirSync(git) : null, settings: fs.existsSync(path.join(paths.claudeBotsDir, "settings.json")) });
        return result;
      },
      sweepLater: () => {},
      roomHost: null,
      computerHost: null,
      onError: (error) => assert.fail(error),
    });
    const [, , create] = routes.find(([method, parts]) => method === "POST" && parts.join("/") === "v1/bots/:bot/folder");
    const result = await create({}, { bot: "fresh" }, { can: () => true });
    assert.equal(result.created, true);
    assert.deepEqual(seen, [{ dir: true, entries: [], settings: false }], "an empty .git dir, and no ensure has run yet");
  });
});

describe("a Bot's folder while the Bots' settings are written", () => {
  const paths = machine();
  const routes = botsRoutes({ paths, readJson: async () => ({}), finishBotDelete: async () => {}, removeBotRecord: async () => {}, afterFolderChange: async (result) => result, sweepLater: () => {}, roomHost: null, computerHost: null, onError: (error) => assert.fail(error) });
  const route = (verb) => routes.find(([method, parts]) => method === verb && parts.join("/") === "v1/bots/:bot/folder")[2];
  const folder = path.join(paths.projectsDir, "late");
  /** What \`look\` says of the folder while a pass is writing and \`began\` has been asked for. */
  const under = async (began, look) => {
    let release;
    const pass = whileWriting(path.join(paths.controlDir, BOTS_SETTINGS_LOCK), () => new Promise((resolve) => (release = resolve)));
    const done = began();
    await new Promise((resolve) => setTimeout(resolve, 200));
    const seen = look();
    release();
    await pass;
    await done;
    return seen;
  };

  it("is made only once that pass has ended", async () => {
    assert.equal(await under(() => route("POST")({}, { bot: "late" }, { can: () => true }), () => fs.existsSync(folder)), false);
    assert.equal(fs.existsSync(folder), true);
  });

  it("is deleted only once that pass has ended, so the pass never writes a deleted Bot's folder back", async () => {
    assert.equal(await under(() => route("DELETE")({}, { bot: "late" }, { can: () => true }), () => fs.existsSync(folder)), true);
    assert.equal(fs.existsSync(folder), false);
  });
});
