// The bots settings ensure (botsSettings.mjs ensureBotsSettings, botFolderSettings.mjs) runs on the
// launcher's thread after every Bot create, delete and settings change. Each Bot folder's own
// settings name every other Bot's dirs, so what it writes grows with the square of the Bots; what it
// RESOLVES must not: it resolved every path again for every folder's plan and for every rule of
// every folder's file (25 s at 400 Bots, 100 s for a run that changed nothing). Counted here: the
// real-path lookups of a run that changes nothing, at 10 and at 30 Bots, on a host whose home is a
// symbolic link (two spellings of every path).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const root = fs.realpathSync(scratchDir("openbots-settings-scale-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

let hosts = 0;
/** A host with `bots` Bot folders and a group chat of two seats; its home a link, like /home/u -> /local/home/u. */
function host(bots) {
  const base = path.join(root, `h${(hosts += 1)}`);
  const realHome = path.join(base, "real");
  fs.mkdirSync(realHome, { recursive: true });
  const linkHome = path.join(base, "link");
  fs.symlinkSync(realHome, linkHome);
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(linkHome, "dev") } });
  const paths = controlPaths(layout, { home: linkHome, env: {} });
  for (let i = 0; i < bots; i += 1) {
    const folder = path.join(layout.projectsDir, `bot-${String(i).padStart(3, "0")}`);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "bot.json"), "{}\n");
  }
  for (const bot of ["bot-000", "bot-001"]) fs.mkdirSync(path.join(paths.roomsDir, "weekly-plan", bot), { recursive: true });
  return { paths, layout };
}

/** Every file the ensure manages under the host, with its bytes (the state file without its times). */
function snapshot({ paths, layout }) {
  const out = new Map();
  const add = (file) => {
    if (!fs.existsSync(file)) return;
    let text = fs.readFileSync(file, "utf8");
    if (file.endsWith("bots-settings.state.json")) text = text.replace(/"at": "[^"]*"/g, '"at": "-"');
    out.set(file, text);
  };
  add(path.join(paths.claudeBotsDir, "settings.json"));
  add(path.join(paths.controlDir, "bots-settings.state.json"));
  for (const dir of [layout.projectsDir, path.join(paths.roomsDir, "weekly-plan")]) for (const name of fs.readdirSync(dir)) add(path.join(dir, name, ".claude", "settings.json"));
  const shells = path.join(paths.controlDir, "bot-shell");
  for (const name of fs.readdirSync(shells)) add(path.join(shells, name));
  return out;
}

const cjsFs = createRequire(import.meta.url)("node:fs");
/** How many real-path lookups `run` makes (fs.realpathSync, as canonicalPath does them). */
function realpathsIn(run) {
  const original = cjsFs.realpathSync;
  let calls = 0;
  cjsFs.realpathSync = function counted(...args) {
    calls += 1;
    return original.apply(this, args);
  };
  cjsFs.realpathSync.native = original.native;
  syncBuiltinESMExports();
  try {
    run();
  } finally {
    cjsFs.realpathSync = original;
    syncBuiltinESMExports();
  }
  return calls;
}

describe("the bots settings ensure at many Bots", () => {
  const ENV = { PATH: "/usr/bin:/bin" };

  it("resolves paths in proportion to the Bots, not their square, on a run that changes nothing", () => {
    const counts = [10, 30].map((bots) => {
      const h = host(bots);
      ensureBotsSettings(h.paths, { env: ENV });
      return realpathsIn(() => ensureBotsSettings(h.paths, { env: ENV }));
    });
    // Each added Bot adds a few lookups (its folder's spellings, its shell). Resolving the other
    // folders again in each folder's plan, or the bases again for each rule of a file, adds a number
    // that grows with the Bots.
    const perBot = (counts[1] - counts[0]) / 20;
    assert.ok(perBot < 60, `real-path lookups at 10 and 30 Bots: ${counts.join(", ")} (${perBot} more for each Bot)`);
  });

  it("a run that changes nothing writes the same bytes, and the folders' files are not rewritten", () => {
    const h = host(12);
    ensureBotsSettings(h.paths, { env: ENV });
    const before = snapshot(h);
    const mtimes = [...before.keys()].filter((file) => file.endsWith(path.join(".claude", "settings.json"))).map((file) => fs.statSync(file).mtimeMs);
    ensureBotsSettings(h.paths, { env: ENV });
    const after = snapshot(h);
    assert.deepEqual([...after.keys()], [...before.keys()]);
    for (const [file, text] of before) assert.equal(after.get(file), text, file);
    assert.deepEqual([...before.keys()].filter((file) => file.endsWith(path.join(".claude", "settings.json"))).map((file) => fs.statSync(file).mtimeMs), mtimes);
    assert.equal(before.size, 2 + 12 + 2 + 14, "the shared settings, the state, 14 folders' settings and 14 shell env files");
  });
});

describe("the bots settings ensure resolves each path once a run", () => {
  const ENV = { PATH: "/usr/bin:/bin" };

  it("adds only a few lookups for each Bot on a run that changes nothing", () => {
    const counts = [10, 30].map((bots) => {
      const h = host(bots);
      ensureBotsSettings(h.paths, { env: ENV });
      return realpathsIn(() => ensureBotsSettings(h.paths, { env: ENV }));
    });
    // Resolved once a run: a Bot adds its folder, its shell and its files' own guarded reads. Every
    // dir resolved again for every folder (the seats' bases, the homes' spellings) adds dozens.
    const perBot = (counts[1] - counts[0]) / 20;
    assert.ok(perBot < 12, `real-path lookups at 10 and 30 Bots: ${counts.join(", ")} (${perBot} more for each Bot)`);
  });

  it("sees a home moved between two runs (nothing resolved is kept from the run before)", () => {
    const h = host(8);
    ensureBotsSettings(h.paths, { env: ENV });
    const shared = path.join(h.paths.claudeBotsDir, "settings.json");
    const linkHome = h.paths.homes[0];
    const realBefore = fs.realpathSync(linkHome);
    assert.ok(fs.readFileSync(shared, "utf8").includes(realBefore), "the home's resolved spelling is in the file");
    // The home's link now points at a copy of the same tree somewhere else.
    const moved = `${realBefore}-moved`;
    fs.cpSync(realBefore, moved, { recursive: true, verbatimSymlinks: true });
    fs.unlinkSync(linkHome);
    fs.symlinkSync(moved, linkHome);
    ensureBotsSettings(h.paths, { env: ENV });
    const text = fs.readFileSync(shared, "utf8");
    assert.ok(text.includes(`"${moved}/`), "the next run denies under the home's new resolved spelling");
  });
});
