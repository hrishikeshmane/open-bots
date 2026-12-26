// Each Bot and group chat folder's own rules, watched while OpenBots runs (control/botFolderWatch.mjs):
// what is lost is written again, a `.claude` that was moved ends the open chats, and the launcher's own
// work ends none. The files as the real ensure writes them; a chat's side is measured on real Claude Code.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { folderChangeProblems, readFolderChanges, readFolderFiles, recordFolderFiles } from "../src/control/botFolderRecord.mjs";
import { ASIDE_SAID_MS, MAX_ASIDE, setAside, setAsideIn } from "../src/control/botFolderRepair.mjs";
import { botShellPaths, writeBotFolderSettings } from "../src/control/botFolderSettings.mjs";
import { changesAreReported, createBotFolderWatch, ENDS_IN_ALL, ENDS_PER_FOLDER, RETRY_MS } from "../src/control/botFolderWatch.mjs";
import { createBotFolder, removeBotFolder } from "../src/control/bots.mjs";
import { ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { botsProviderInfo } from "../src/control/botsProviderInfo.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { BOTS_SETTINGS_ID_ENV, botsSettingsId, botsSettingsState } from "../src/control/botsGate.mjs";
import { createProviderPickup } from "../src/control/providerPickup.mjs";
import { removeSeatFolder } from "../src/control/roomSeats.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { importKit } from "../src/kit.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const ENV = { PATH: "/usr/bin:/bin" };
const nap = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Two Bots and a group chat's Bot, ensured, and a watch on them; `offline`: a watch that never tells; `platform`: whose rules are written. */
async function machine({ offline = false, platform = process.platform, clock = null, bots = ["alpha", "beta"], ...options } = {}) {
  const root = fs.realpathSync(scratchDir("openbots-folder-watch-"));
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "dev") } });
  const paths = { ...controlPaths(layout, { home: root, env: {} }), platform };
  const folder = (slug) => path.join(layout.projectsDir, slug);
  for (const slug of bots) {
    fs.mkdirSync(folder(slug), { recursive: true });
    fs.writeFileSync(path.join(folder(slug), "bot.json"), "{}\n");
  }
  const seat = path.join(paths.roomsDir, "room", "alpha");
  fs.mkdirSync(seat, { recursive: true });
  const calls = { ensures: 0, ends: 0, asked: 0, log: [] };
  const ensure = async () => {
    calls.ensures += 1;
    if (options.failing?.()) throw new Error("settings held");
    ensureBotsSettings(paths, { env: ENV });
  };
  const watch = createBotFolderWatch({
    paths,
    onChange: () => void (calls.asked += 1),
    log: (line) => calls.log.push(line),
    everyMs: 0,
    ...(offline ? { watch: () => { throw Object.assign(new Error("no watches left"), { code: "ENOSPC" }); } } : {}),
    ...(clock === null ? {} : { now: () => clock.at }),
    ...options.watch,
  });
  const look = () => watch.look({ ensure, endChats: () => void (calls.ends += 1) });
  ensureBotsSettings(paths, { env: ENV });
  await look();
  assert.deepEqual([calls.ensures, calls.ends], [0, 0], "nothing to do on a healthy install");
  const dir = (at) => path.join(at, ".claude");
  const file = (at) => path.join(at, ".claude", "settings.json");
  return { root, paths, folder, seat, dir, file, calls, watch, look, ensure, alpha: folder("alpha"), beta: folder("beta") };
}
/** Whether the file in `at` keeps its Bot out of `other`'s shell home, with its own shell named. */
function keepsOut(host, at, other) {
  let value;
  try {
    const stat = fs.lstatSync(host.file(at));
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) return false;
    value = JSON.parse(fs.readFileSync(host.file(at), "utf8"));
  } catch {
    return false;
  }
  const theirs = botShellPaths(host.paths, other).dir;
  return value.disableAllHooks === undefined && ["denyRead", "denyWrite"].every((key) => value.sandbox?.filesystem?.[key]?.includes(theirs)) && ["Read", "Edit", "Write"].every((tool) => value.permissions.deny.includes(`${tool}(/${theirs}/**)`)) && value.env?.CLAUDE_ENV_FILE === botShellPaths(host.paths, at).envFile;
}
const change = (host, at, edit) => {
  const value = JSON.parse(fs.readFileSync(host.file(at), "utf8"));
  edit(value);
  fs.writeFileSync(host.file(at), JSON.stringify(value));
};

/** Each way a file loses its rules: `[name, how, what stays beside it]`. */
const LOSSES = [
  ["deleted", (host, at) => fs.rmSync(host.file(at))],
  ["cut", (host, at) => fs.writeFileSync(host.file(at), '{ "permissions": {'), "broken"],
  ["not an object", (host, at) => fs.writeFileSync(host.file(at), "[]"), "broken"],
  ["a link", (host, at) => { fs.rmSync(host.file(at)); fs.symlinkSync(path.join(host.root, "elsewhere.json"), host.file(at)); }, "link"],
  ["a folder", (host, at) => { fs.rmSync(host.file(at)); fs.mkdirSync(host.file(at)); }, "not-a-file"],
  ["too large", (host, at) => change(host, at, (value) => (value.pad = "x".repeat(2 * 1024 * 1024))), "too-large"],
  ["a deny taken out", (host, at) => change(host, at, (value) => value.permissions.deny.pop())],
  ["a denyRead taken out", (host, at) => change(host, at, (value) => value.sandbox.filesystem.denyRead.pop())],
  ["a denyWrite taken out", (host, at) => change(host, at, (value) => value.sandbox.filesystem.denyWrite.pop())],
  ["its shell's home taken out", (host, at) => change(host, at, (value) => delete value.env)],
  ["another shell's home named", (host, at) => change(host, at, (value) => (value.env.CLAUDE_ENV_FILE = "/elsewhere.env"))],
  ["every hook off", (host, at) => change(host, at, (value) => (value.disableAllHooks = true))],
];
const others = (host, at) => [host.alpha, host.beta].filter((other) => other !== at);

describe("a Bot folder's own rules come back while OpenBots runs", () => {
  for (const [name, lose, aside] of LOSSES) {
    it(`${name}: written again by one look, for a Bot and a group chat's Bot, and the next look has nothing to do`, async () => {
      const host = await machine();
      try {
        for (const at of [host.alpha, host.seat]) {
          for (const other of others(host, at)) assert.ok(keepsOut(host, at, other), "control: held before");
          lose(host, at);
          assert.ok(!keepsOut(host, at, others(host, at)[0]) || name.includes("taken out"), "lost");
          const was = host.calls.ensures;
          await host.look();
          assert.equal(host.calls.ensures, was + 1);
          for (const other of others(host, at)) assert.ok(keepsOut(host, at, other), `${path.relative(host.root, at)} is kept out again`);
          if (aside) assert.deepEqual(setAsideIn(at).map((each) => each.why), [aside]);
          await host.look();
          assert.equal(host.calls.ensures, was + 1, "right now: nothing more");
        }
        assert.equal(host.calls.ends, name === "a link" ? 2 : 0, "an open chat takes a file up itself, except after a link");
      } finally {
        host.watch.stop();
      }
    });
  }

  it("the Computer's deny taken out comes back", async () => {
    const host = await machine();
    try {
      // As the ensure writes a Bot whose Computer was turned off.
      const ensure = async () => recordFolderFiles(host.paths, writeBotFolderSettings(host.paths, [host.alpha, host.beta, host.seat], { computerOff: new Set(["alpha"]) }));
      await ensure();
      const held = () => JSON.parse(fs.readFileSync(host.file(host.alpha), "utf8")).permissions.deny.includes("mcp__computer__preview_confirm");
      assert.ok(held(), "control: there");
      change(host, host.alpha, (value) => (value.permissions.deny = value.permissions.deny.filter((rule) => !rule.startsWith("mcp__computer"))));
      await host.watch.look({ ensure, endChats: () => {} });
      assert.ok(held());
    } finally {
      host.watch.stop();
    }
  });

  it("the shell's own env file gone or changed is written again", async () => {
    const host = await machine();
    try {
      const { envFile } = botShellPaths(host.paths, host.alpha);
      const text = fs.readFileSync(envFile, "utf8");
      for (const lose of [() => fs.rmSync(envFile), () => fs.writeFileSync(envFile, "export HOME=/elsewhere\n")]) {
        lose();
        await host.look();
        assert.equal(fs.readFileSync(envFile, "utf8"), text);
      }
      assert.equal(host.calls.ends, 0);
    } finally {
      host.watch.stop();
    }
  });

  it("a person's own entries stay, and an edit of theirs that keeps ours is no loss, in any order", async () => {
    const host = await machine();
    try {
      change(host, host.alpha, (value) => {
        value.permissions.deny = ["Bash(rm:*)", ...value.permissions.deny.reverse()];
        value.permissions.allow = ["Bash(ls:*)"];
        value.env.MINE = "1";
      });
      const mine = fs.readFileSync(host.file(host.alpha), "utf8");
      await host.look();
      assert.equal(host.calls.ensures, 0);
      assert.equal(fs.readFileSync(host.file(host.alpha), "utf8"), mine, "not touched");
      change(host, host.alpha, (value) => delete value.sandbox);
      await host.look();
      assert.ok(keepsOut(host, host.alpha, host.beta));
      const now = JSON.parse(fs.readFileSync(host.file(host.alpha), "utf8"));
      assert.deepEqual([now.permissions.deny[0], now.permissions.allow, now.env.MINE], ["Bash(rm:*)", ["Bash(ls:*)"], "1"]);
    } finally {
      host.watch.stop();
    }
  });

  it("one an ensure can't put right is tried again when it changes, and else only after a while", async () => {
    const clock = { at: Date.now() };
    const host = await machine({ clock });
    try {
      // A record without the folder stands for an ensure that couldn't write it.
      const ensure = async () => {
        host.calls.ensures += 1;
      };
      const look = () => host.watch.look({ ensure, endChats: () => {} });
      fs.rmSync(host.file(host.alpha));
      for (let n = 0; n < 3; n += 1) await look();
      assert.equal(host.calls.ensures, 1);
      clock.at += RETRY_MS;
      await look();
      assert.equal(host.calls.ensures, 2);
      fs.writeFileSync(host.file(host.alpha), "{}");
      await look();
      assert.equal(host.calls.ensures, 3);
    } finally {
      host.watch.stop();
    }
  });
});

const MOVES = [
  ["renamed and made new", (host, at) => { fs.renameSync(host.dir(at), `${host.dir(at)}.x`); }],
  ["deleted", (host, at) => fs.rmSync(host.dir(at), { recursive: true })],
  ["renamed away and back at once", (host, at) => { fs.renameSync(host.dir(at), `${host.dir(at)}.x`); fs.renameSync(`${host.dir(at)}.x`, host.dir(at)); }],
  ["replaced by a copy with every rule in it", (host, at) => { fs.cpSync(host.dir(at), `${host.dir(at)}.x`, { recursive: true }); fs.renameSync(host.dir(at), `${host.dir(at)}.old`); fs.renameSync(`${host.dir(at)}.x`, host.dir(at)); }],
  ["made a link", (host, at) => { fs.renameSync(host.dir(at), path.join(host.root, `moved-${path.basename(path.dirname(at))}`)); fs.symlinkSync(path.join(host.root, `moved-${path.basename(path.dirname(at))}`), host.dir(at)); }],
];
describe("through the launcher's look, with the Bots' gate: one write a look, and one new id only when open chats must end", () => {
  /** The machine above, its Bots registered on a server's settings file that takes each sync. */
  const registered = async (options) => {
    const host = await machine(options);
    const bin = path.join(host.root, "bin");
    fs.mkdirSync(bin);
    const cli = (body) => fs.writeFileSync(path.join(bin, "claude"), body, { mode: 0o755 });
    cli("#!/bin/sh\n");
    const kits = { bots: await importKit("t3-adapter/botsInstance"), codex: await importKit("t3-adapter/codexBots") };
    const store = (instance) => {
      fs.mkdirSync(path.dirname(host.paths.t3SettingsFile), { recursive: true });
      fs.writeFileSync(host.paths.t3SettingsFile, JSON.stringify({ providerInstances: { "claude-bots": instance } }));
    };
    store({ driver: "claudeAgent", enabled: true, config: {}, environment: [] });
    const server = [];
    const pickup = createProviderPickup({
      paths: host.paths, kits, env: { PATH: `${bin}:/usr/bin:/bin` }, installDirs: [], everyMs: 0, refusedBwrap: () => null, refusedCodexBwrap: () => null,
      ensureBots: host.ensure, ensureCodex: () => {}, folders: host.watch, log: (line) => host.calls.log.push(line),
      sync: async ({ upserts }) => {
        for (const { instance } of upserts) {
          server.push(instance.environment.find((entry) => entry.name === BOTS_SETTINGS_ID_ENV)?.value);
          store(instance);
        }
      },
    });
    /** One look: `[how often the settings were written, whether by a new id, whether the server was told that id]`. */
    const tick = async () => {
      const [ensures, told, id] = [host.calls.ensures, server.length, botsSettingsId(host.paths)];
      await nap(30); // the watch's word
      await pickup.tick();
      const now = botsSettingsId(host.paths);
      return [host.calls.ensures - ensures, now !== id, server.length === told + 1 && server.at(-1) === now];
    };
    await tick();
    assert.deepEqual(await tick(), [0, false, false], "control: nothing lost, nothing written");
    return { ...host, tick, cli, settings: path.join(host.paths.claudeBotsDir, "settings.json") };
  };
  const loseFile = (host, at) => fs.rmSync(host.file(at));
  const moveFolder = (host, at) => fs.renameSync(host.dir(at), `${host.dir(at)}.gone`);
  const loseSettings = (host) => fs.rmSync(host.settings);
  const editSettings = (host) => fs.writeFileSync(host.settings, JSON.stringify({ ...JSON.parse(fs.readFileSync(host.settings, "utf8")), language: "english" }, null, 2));
  for (const [name, lose, ends] of [
    ["a Bot's file is lost: an open chat takes it up again, so none ends", (host) => loseFile(host, host.alpha), false],
    ["a Bot's .claude is moved", (host) => moveFolder(host, host.alpha), true],
    ["a group chat Bot's .claude is moved", (host) => moveFolder(host, host.seat), true],
    ["the .claude of two Bots is moved", (host) => { moveFolder(host, host.alpha); moveFolder(host, host.beta); }, true],
    ["a .claude is deleted and the Bots' settings with it", (host) => { fs.rmSync(host.dir(host.alpha), { recursive: true }); loseSettings(host); }, true],
    ["a .claude is moved and the Bots' settings edited", (host) => { moveFolder(host, host.alpha); editSettings(host); }, true],
    ["a .claude is moved and Claude Code updated", (host) => { moveFolder(host, host.alpha); host.cli("#!/bin/sh\n# newer\n"); }, true],
    ["a file is lost and the Bots' settings edited", (host) => { loseFile(host, host.alpha); editSettings(host); }, false],
    ["only the Bots' settings are gone", loseSettings, true],
    ["only the Bots' settings are edited", editSettings, false],
  ]) {
    it(name, async () => {
      const host = await registered();
      try {
        await nap(5);
        lose(host);
        assert.deepEqual(await host.tick(), [1, ends, ends]);
        assert.equal(botsSettingsState(host.paths), "ok");
        for (const at of [host.alpha, host.beta, host.seat]) for (const other of others(host, at)) assert.ok(keepsOut(host, at, other));
        assert.deepEqual(await host.tick(), [0, false, false], "once");
      } finally {
        host.watch.stop();
      }
    });
  }

  it("a write that fails ends no chat yet, and the next look does both", async () => {
    let failing = false;
    const host = await registered({ failing: () => failing });
    try {
      moveFolder(host, host.alpha);
      failing = true;
      assert.deepEqual(await host.tick(), [1, false, false]);
      failing = false;
      assert.deepEqual(await host.tick(), [1, true, true]);
      assert.ok(keepsOut(host, host.alpha, host.beta));
      assert.deepEqual(await host.tick(), [0, false, false]);
    } finally {
      host.watch.stop();
    }
  });

  it("past the hourly limit the rules are put back and no chat ends", async () => {
    const host = await registered();
    try {
      for (let n = 0; n <= ENDS_PER_FOLDER; n += 1) {
        await nap(5);
        fs.renameSync(host.dir(host.alpha), `${host.dir(host.alpha)}.${n}`);
        const under = n < ENDS_PER_FOLDER;
        assert.deepEqual(await host.tick(), [1, under, under], `move ${n + 1}`);
      }
      assert.ok(keepsOut(host, host.alpha, host.beta));
      assert.equal(folderChangeProblems(host.paths).length, 1);
    } finally {
      host.watch.stop();
    }
  });
});

describe("a person's own entry added to a file is no loss", () => {
  for (const platform of ["linux", "darwin"]) {
    for (const who of ["alpha", "seat"]) {
      it(`${who === "seat" ? "a group chat Bot's" : "a home Bot's"} file, ${platform}`, async () => {
        const host = await machine({ platform });
        try {
          const value = JSON.parse(fs.readFileSync(host.file(host[who]), "utf8"));
          value.permissions.deny.push("WebSearch");
          fs.writeFileSync(host.file(host[who]), JSON.stringify(value));
          await nap(20);
          await host.look();
          assert.equal(host.calls.ensures, 0);
        } finally {
          host.watch.stop();
        }
      });
    }
  }
});

describe("on a Mac the denies of the other Bots' and group chats' folders are ours too", () => {
  const change = (host, at, edit) => {
    const value = JSON.parse(fs.readFileSync(host.file(at), "utf8"));
    edit(value.sandbox.filesystem);
    fs.writeFileSync(host.file(at), JSON.stringify(value, null, 2));
  };
  const denied = (host, at) => JSON.parse(fs.readFileSync(host.file(at), "utf8")).sandbox.filesystem.denyRead;

  for (const [who, at, lost] of [
    ["a home Bot's deny of another Bot's folder", (host) => host.alpha, (host) => host.beta],
    ["a home Bot's deny of a group chat", (host) => host.alpha, (host) => path.dirname(host.seat)],
    ["a group chat Bot's deny of the Bots' folders", (host) => host.seat, (host) => path.dirname(host.alpha)],
  ]) {
    it(`${who}, taken out, is written again, once, and ends no chat`, async () => {
      const host = await machine({ platform: "darwin" });
      try {
        const [folder, entry] = [at(host), lost(host)];
        assert.ok(denied(host, folder).includes(entry), "control: it is there");
        change(host, folder, (filesystem) => { filesystem.denyRead = filesystem.denyRead.filter((each) => each !== entry); });
        await nap(20);
        await host.look();
        assert.deepEqual([host.calls.ensures, host.calls.ends], [1, 0]);
        assert.ok(denied(host, folder).includes(entry));
        await host.look();
        assert.equal(host.calls.ensures, 1, "once");
      } finally {
        host.watch.stop();
      }
    });
  }

  it("a person's own deny deeper inside a Bot's folder is theirs: added, kept by a write and taken out again, it is no loss", async () => {
    const host = await machine({ platform: "darwin" });
    try {
      const theirs = path.join(host.beta, "private");
      change(host, host.alpha, (filesystem) => { filesystem.denyRead.push(theirs); });
      await nap(20);
      await host.look();
      assert.equal(host.calls.ensures, 0, "added");
      await host.ensure();
      assert.ok(denied(host, host.alpha).includes(theirs), "kept");
      const written = host.calls.ensures;
      change(host, host.alpha, (filesystem) => { filesystem.denyRead = filesystem.denyRead.filter((each) => each !== theirs); });
      await nap(20);
      await host.look();
      assert.deepEqual([host.calls.ensures - written, host.calls.ends], [0, 0], "taken out");
    } finally {
      host.watch.stop();
    }
  });
});

describe("a .claude that was moved ends the open chats", () => {
  for (const offline of [false, true]) {
    for (const [name, move] of MOVES) {
      it(`${name}${offline ? ", with no watch at all" : ""}: once, and the rules are there`, async () => {
        const host = await machine({ offline });
        try {
          for (const [n, at] of [host.alpha, host.seat].entries()) {
            await nap(5); // past this tick of the disk's clock
            move(host, at);
            await nap(30);
            await host.look();
            assert.equal(host.calls.ends, n + 1);
            for (const other of others(host, at)) assert.ok(keepsOut(host, at, other));
            await nap(30);
            await host.look();
            assert.equal(host.calls.ends, n + 1, "once");
          }
        } finally {
          host.watch.stop();
        }
      });
    }
  }

  it("a move and back is told by the watch also when the Bot's next command made something in the folder; without one it is not (the known limit)", { skip: process.platform !== "linux" }, async () => {
    for (const offline of [false, true]) {
      const host = await machine({ offline });
      try {
        fs.renameSync(host.dir(host.alpha), `${host.dir(host.alpha)}.x`);
        fs.renameSync(`${host.dir(host.alpha)}.x`, host.dir(host.alpha));
        await nap(20);
        fs.mkdirSync(path.join(host.dir(host.alpha), "hooks"));
        fs.rmdirSync(path.join(host.dir(host.alpha), "hooks"));
        await nap(30);
        await host.look();
        assert.equal(host.calls.ends, offline ? 0 : 1);
        if (offline) assert.match(host.calls.log.join("\n"), /doesn't tell every change of a folder, so 3 of them are looked at/);
      } finally {
        host.watch.stop();
      }
    }
  });

  it("an ensure that fails leaves it to the next look, however often it fails", async () => {
    let failing = true;
    const host = await machine({ failing: () => failing });
    try {
      // Moved and back, and then a command of the Bot: only the watch said so, once.
      fs.renameSync(host.dir(host.alpha), `${host.dir(host.alpha)}.x`);
      fs.renameSync(`${host.dir(host.alpha)}.x`, host.dir(host.alpha));
      await nap(20);
      if (process.platform === "linux") fs.mkdirSync(path.join(host.dir(host.alpha), "hooks"));
      await nap(30);
      for (let n = 0; n < ENDS_PER_FOLDER + 2; n += 1) await assert.rejects(host.look(), /settings held/);
      failing = false;
      host.calls.ends = 0;
      await host.look();
      assert.ok(keepsOut(host, host.alpha, host.beta));
      assert.equal(host.calls.ends, 1, "the failed ones don't count against it");
      assert.deepEqual(folderChangeProblems(host.paths), []);
    } finally {
      host.watch.stop();
    }
  });

  it("the Bot's whole folder moved away and back is none, and it is watched again", { skip: process.platform !== "linux" }, async () => {
    const host = await machine();
    try {
      fs.renameSync(host.alpha, path.join(host.root, "away"));
      await nap(30);
      await host.look();
      fs.renameSync(path.join(host.root, "away"), host.alpha);
      await nap(30);
      await host.look();
      assert.equal(host.calls.ends, 0, "an open chat still sees the file there (measured)");
      assert.doesNotMatch(host.calls.log.join("\n"), /doesn't tell every change/);
      fs.renameSync(host.dir(host.alpha), `${host.dir(host.alpha)}.x`);
      fs.renameSync(`${host.dir(host.alpha)}.x`, host.dir(host.alpha));
      await nap(20);
      fs.mkdirSync(path.join(host.dir(host.alpha), "hooks"));
      await nap(30);
      await host.look();
      assert.equal(host.calls.ends, 1);
    } finally {
      host.watch.stop();
    }
  });

  it("one between the launcher's start and its first look counts too", async () => {
    const host = await machine();
    host.watch.stop();
    const later = createBotFolderWatch({ paths: host.paths, everyMs: 0 });
    try {
      await later.start();
      fs.rmSync(host.dir(host.alpha), { recursive: true });
      let ends = 0;
      await later.look({ ensure: host.ensure, endChats: () => void (ends += 1) });
      assert.equal(ends, 1);
      assert.ok(keepsOut(host, host.alpha, host.beta));
    } finally {
      later.stop();
    }
  });

  it("another move while the ensure writes is one of its own", async () => {
    for (const offline of [false, true]) {
      const host = await machine({ offline });
      try {
        const move = () => { fs.renameSync(host.dir(host.alpha), `${host.dir(host.alpha)}.x`); fs.renameSync(`${host.dir(host.alpha)}.x`, host.dir(host.alpha)); };
        await nap(5);
        move();
        await nap(30);
        await host.watch.look({ endChats: () => void (host.calls.ends += 1), ensure: async () => { await host.ensure(); await nap(5); move(); await nap(20); if (!offline && process.platform === "linux") fs.mkdirSync(path.join(host.dir(host.alpha), "hooks")); await nap(30); } });
        assert.equal(host.calls.ends, 1);
        await host.look();
        assert.equal(host.calls.ends, 2, offline ? "with no watch" : "by the watch");
      } finally {
        host.watch.stop();
      }
    }
  });
});

describe("something that keeps moving a folder doesn't keep ending everybody's chats", () => {
  const touch = async (host, at) => {
    await nap(5);
    fs.chmodSync(host.dir(at), 0o700);
    fs.chmodSync(host.dir(at), 0o755);
    await nap(30);
    await host.look();
  };
  it("a folder ends them a few times an hour; then it is said, by its name, until it is quiet, and then once more", async () => {
    const clock = { at: Date.now() };
    const host = await machine({ clock });
    try {
      for (let n = 0; n < ENDS_PER_FOLDER + 4; n += 1) await touch(host, host.alpha);
      assert.equal(host.calls.ends, ENDS_PER_FOLDER);
      const said = () => botsProviderInfo(host.paths).problems.filter((problem) => problem.startsWith("Something keeps changing the folder"));
      assert.equal(said().length, 1);
      assert.ok(said()[0].includes(host.dir(host.alpha)) && said()[0].includes("alpha's safety settings"));
      fs.rmSync(host.file(host.alpha));
      await host.look();
      assert.ok(keepsOut(host, host.alpha, host.beta), "still put right");
      await touch(host, host.beta);
      assert.equal(host.calls.ends, ENDS_PER_FOLDER + 1, "another Bot's still does");
      clock.at += 61 * 60_000;
      await host.look();
      assert.equal(host.calls.ends, ENDS_PER_FOLDER + 2, "once it is quiet");
      assert.deepEqual([said(), folderChangeProblems(host.paths)], [[], []]);
      await host.look();
      assert.equal(host.calls.ends, ENDS_PER_FOLDER + 2);
    } finally {
      host.watch.stop();
    }
  });

  it("many folders at once end them once, and in all only so often", async () => {
    const bots = Array.from({ length: 12 }, (_, n) => `bot-${n}`);
    const host = await machine({ bots });
    try {
      for (const slug of bots) fs.chmodSync(host.dir(host.folder(slug)), 0o700);
      await nap(30);
      await host.look();
      assert.equal(host.calls.ends, 1);
      for (let n = 0; n < ENDS_IN_ALL + 2; n += 1) await touch(host, host.folder(bots[n % bots.length]));
      assert.equal(host.calls.ends, ENDS_IN_ALL);
      assert.ok(Object.keys(readFolderChanges(host.paths).held).length > 0);
    } finally {
      host.watch.stop();
    }
  });
});

describe("a Bot made while OpenBots runs is watched from its first ensure on, not from the next look", () => {
  const make = async (host, slug) => {
    createBotFolder(host.paths, slug);
    fs.writeFileSync(path.join(host.folder(slug), "bot.json"), "{}\n");
    await host.ensure();
    host.calls.ensures = 0;
    await host.watch.start();
  };

  it("its .claude moved before any look ends the open chats", async () => {
    const host = await machine();
    try {
      await make(host, "gamma");
      await nap(5);
      fs.renameSync(host.dir(host.folder("gamma")), `${host.dir(host.folder("gamma"))}.gone`);
      await nap(30);
      await host.look();
      assert.deepEqual([host.calls.ensures, host.calls.ends], [1, 1]);
      assert.ok(keepsOut(host, host.folder("gamma"), host.alpha));
    } finally {
      host.watch.stop();
    }
  });

  it("its file lost before any look asks for one at once", { skip: process.platform !== "linux" }, async () => {
    const host = await machine();
    try {
      await make(host, "gamma");
      await nap(300);
      host.calls.asked = 0;
      fs.rmSync(host.file(host.folder("gamma")));
      for (let waited = 0; waited < 4_000 && host.calls.asked === 0; waited += 20) await nap(20);
      assert.equal(host.calls.asked, 1);
    } finally {
      host.watch.stop();
    }
  });

  it("deleted and made again by the launcher, the new one is the one watched", async () => {
    const host = await machine();
    try {
      await make(host, "gamma");
      removeBotFolder(host.paths, "gamma");
      await make(host, "gamma");
      await host.look();
      assert.equal(host.calls.ends, 0, "the launcher's own work");
      await make(host, "delta");
      removeBotFolder(host.paths, "delta");
      await make(host, "delta");
      await nap(5);
      fs.renameSync(host.dir(host.folder("delta")), `${host.dir(host.folder("delta"))}.gone`);
      await nap(30);
      await host.look();
      assert.equal(host.calls.ends, 1);
    } finally {
      host.watch.stop();
    }
  });

  it("a move of one already known isn't taken for how it was", async () => {
    const host = await machine({ offline: true });
    try {
      fs.renameSync(host.dir(host.alpha), `${host.dir(host.alpha)}.gone`);
      await make(host, "gamma"); // its ensure puts alpha's folder there again, before any look
      await host.look();
      assert.equal(host.calls.ends, 1);
    } finally {
      host.watch.stop();
    }
  });

  it("in the launcher itself: a Bot made by the app, its .claude moved at once", { skip: process.platform !== "linux" }, async () => {
    const root = fs.realpathSync(scratchDir("openbots-folder-watch-"));
    const paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "dev") } }), { home: root, env: {} });
    ensureBotsSettings(paths, { env: ENV });
    const token = ensureControlToken(paths.controlDir);
    fs.mkdirSync(path.dirname(paths.t3SettingsFile), { recursive: true });
    fs.writeFileSync(paths.t3SettingsFile, JSON.stringify({ providerInstances: { "claude-bots": { driver: "claudeAgent", enabled: true, config: {}, environment: [] } } }));
    // One look after 5 s and none in the hour after it.
    const server = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, providerSync: async () => {}, pickupEveryMs: 3_600_000 });
    try {
      const answer = await fetch(`http://127.0.0.1:${server.address().port}/v1/bots/gamma/folder`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: "{}" });
      assert.equal(answer.status, 200);
      const dir = path.join(paths.projectsDir, "gamma", ".claude");
      const id = botsSettingsId(paths);
      fs.renameSync(dir, `${dir}.gone`);
      // The write that puts the file back takes the new id a moment later.
      for (let waited = 0; waited < 12_000 && botsSettingsId(paths) === id; waited += 20) await nap(20);
      assert.notEqual(botsSettingsId(paths), id, "the chats open before it end");
      assert.ok(fs.existsSync(path.join(dir, "settings.json")));
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("a first install, with no folder for Bots yet: the disk is asked once there is one", async () => {
    const root = fs.realpathSync(scratchDir("openbots-folder-watch-"));
    const paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "dev") } }), { home: root, env: {} });
    const [asked, log] = [[], []];
    const watch = createBotFolderWatch({ paths, everyMs: 0, log: (line) => log.push(line), reported: (dir) => (asked.push(fs.existsSync(dir)), fs.existsSync(dir)) });
    try {
      await watch.start();
      fs.mkdirSync(paths.projectsDir, { recursive: true });
      createBotFolder(paths, "alpha");
      ensureBotsSettings(paths, { env: ENV });
      await watch.start();
      await watch.look({ ensure: async () => {}, endChats: () => {} });
      assert.deepEqual([asked, log], [[true], []]);
    } finally {
      watch.stop();
    }
  });
});

describe("the launcher's own work ends no chat", () => {
  for (const [offline, platform] of [[false], [true], [false, "darwin"], [true, "darwin"]]) {
    it(`an ensure, a new Bot, one deleted and made again, a group chat made, removed and made again${offline ? ", with no watch" : ""}${platform ? ", on a Mac, where each changes every other Bot's file" : ""}`, async () => {
      const host = await machine({ offline, platform });
      try {
        const files = () => [host.alpha, host.beta].map((at) => fs.readFileSync(host.file(at), "utf8")).join();
        const step = async (name, act) => {
          await act();
          await nap(20);
          await host.look();
          assert.equal(host.calls.ends, 0, name);
        };
        const seat = path.join(host.paths.roomsDir, "later", "beta");
        await step("an ensure", host.ensure);
        const before = files();
        await step("a new Bot, looked at before its ensure", () => createBotFolder(host.paths, "gamma"));
        await step("its ensure", host.ensure);
        if (platform) assert.ok(!before.includes('/gamma"') && files().split('/gamma"').length === 3, "both the others' files name it now");
        await step("a Bot deleted", () => removeBotFolder(host.paths, "gamma"));
        await step("the same name again", () => createBotFolder(host.paths, "gamma"));
        await step("deleted and made between two looks", () => { removeBotFolder(host.paths, "gamma"); createBotFolder(host.paths, "gamma"); });
        await step("a group chat, looked at before its ensure", () => fs.mkdirSync(seat, { recursive: true }));
        await step("its ensure", host.ensure);
        await step("removed", () => removeSeatFolder(host.paths, "later", "beta"));
        await step("made again", async () => { fs.mkdirSync(seat, { recursive: true }); await host.ensure(); });
        await step("removed and made between two looks", async () => { removeSeatFolder(host.paths, "later", "beta"); fs.mkdirSync(seat, { recursive: true }); await host.ensure(); });
        assert.ok(keepsOut(host, seat, host.alpha));
        const wrote = host.calls.ensures;
        await host.look();
        assert.equal(host.calls.ensures, wrote, "and nothing is left to put right");
      } finally {
        host.watch.stop();
      }
    });
  }

  it("what a Bot's command makes and removes in its folder is none either, and asks for no look", { skip: process.platform !== "linux" }, async () => {
    const host = await machine();
    try {
      await nap(300);
      host.calls.asked = 0;
      for (const name of [".cc-writes", "hooks", "skills", "settings.local.json"]) {
        fs.mkdirSync(path.join(host.dir(host.alpha), name));
        fs.rmdirSync(path.join(host.dir(host.alpha), name));
      }
      await nap(300);
      assert.equal(host.calls.asked, 0);
      await host.look();
      assert.deepEqual([host.calls.ensures, host.calls.ends], [0, 0]);
    } finally {
      host.watch.stop();
    }
  });
});

describe("a loss is noticed between two looks", () => {
  it("by the watch at once, and without one every few seconds", { skip: process.platform !== "linux" }, async () => {
    for (const offline of [false, true]) {
      const host = await machine({ offline, watch: { everyMs: 50 } });
      try {
        await nap(300);
        host.calls.asked = 0;
        fs.rmSync(host.file(host.alpha));
        const from = performance.now();
        while (host.calls.asked === 0 && performance.now() - from < 5_000) await nap(10);
        assert.equal(host.calls.asked > 0, true, offline ? "without a watch" : "by the watch");
      } finally {
        host.watch.stop();
      }
    }
  });

  it("only a disk of this Linux is taken to tell every change", () => {
    const on = (type) => ({ statfs: () => ({ type }) });
    assert.equal(changesAreReported("/x", { platform: "linux", ...on(0xef53) }), true);
    assert.equal(changesAreReported("/x", { platform: "linux", ...on(0x6969) }), false, "nfs");
    assert.equal(changesAreReported("/x", { platform: "darwin", ...on(0xef53) }), false);
    assert.equal(changesAreReported("/x", { platform: "linux", statfs: () => { throw new Error("gone"); } }), false);
  });
});

describe("what couldn't be used is kept beside it", () => {
  it("never over an older one, the same one only once, and no more than a few", () => {
    const dir = fs.realpathSync(scratchDir("openbots-aside-"));
    const file = path.join(dir, "settings.json");
    for (const text of ["{ one", "{ two", "{ one"]) {
      fs.writeFileSync(file, text);
      setAside(file, "broken");
      assert.equal(fs.existsSync(file), false);
    }
    assert.deepEqual(fs.readdirSync(dir).sort(), ["settings.json.broken", "settings.json.broken-2"]);
    assert.equal(fs.readFileSync(`${file}.broken`, "utf8"), "{ one");
    for (let n = 0; n < MAX_ASIDE + 5; n += 1) {
      fs.writeFileSync(file, `{ ${n}`);
      setAside(file, "broken");
    }
    assert.equal(fs.readdirSync(dir).length, MAX_ASIDE);
  });

  it("said by the Bot's name for a day, then no more; the copy stays, and a link is never followed", async () => {
    const host = await machine();
    try {
      const target = path.join(host.root, "elsewhere.json");
      fs.writeFileSync(target, "{}");
      fs.rmSync(host.file(host.alpha));
      fs.symlinkSync(target, host.file(host.alpha));
      await host.look();
      assert.equal(fs.readFileSync(target, "utf8"), "{}");
      assert.equal(fs.readlinkSync(`${host.file(host.alpha)}.link`), target);
      const said = botsProviderInfo(host.paths).problems.filter((problem) => problem.startsWith("alpha's safety settings were a link to somewhere else"));
      assert.equal(said.length, 1);
      assert.deepEqual(setAsideIn(host.alpha, { now: Date.now() + ASIDE_SAID_MS + 1_000 }), []);
    } finally {
      host.watch.stop();
    }
  });

  it("the record names every folder the ensure wrote", async () => {
    const host = await machine();
    host.watch.stop();
    assert.deepEqual(Object.keys(readFolderFiles(host.paths).files).sort(), [host.alpha, host.beta, host.seat].sort());
  });
});
