// The launcher has one thread, and it answers every page and every Bot's permission check: what
// reads every Bot gives it back in between, and what must be loaded is loaded before it listens.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { createComputerHost } from "../src/computer/host.mjs";
import { ensureCodexBotsConfigAsync } from "../src/control/codexBotsConfig.mjs";
import { botsToSweep } from "../src/control/chatSweep.mjs";
import { controlPaths } from "../src/control/config.mjs";
import * as Bots from "../src/control/bots.mjs";
import { refreshAgentsFiles, refreshAgentsFilesInTurns } from "../src/control/personaRefresh.mjs";
import { KIT_ENTRIES } from "../src/kit.mjs";
import { connectionPeer } from "../src/listener.mjs";
import { preloadKits, START_KITS } from "../src/kitPreload.mjs";
import { botsWithFallback } from "../src/limits/fallbackWorker.mjs";
import { botsFromListing } from "../src/limits/service.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const root = fs.realpathSync(scratchDir("openbots-turns-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const BOTS = 60;
const home = path.join(root, "home");
fs.mkdirSync(home);
const paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(home, "dev") } }), { home, ancestorsTop: root });
fs.mkdirSync(paths.botsStateDir, { recursive: true });
for (let i = 0; i < BOTS; i += 1) fs.mkdirSync(path.join(paths.projectsDir, `bot-${i}`), { recursive: true });

/** How often other work of this thread ran while `work` did. */
async function turnsDuring(work) {
  let turns = 0;
  let over = false;
  const next = () => setImmediate(() => over || ((turns += 1), next()));
  next();
  try {
    return { result: await work(), turns };
  } finally {
    over = true;
  }
}

describe("what reads every Bot gives the launcher's thread back", () => {
  for (const [name, work] of [
    ["the limits service's list", () => botsFromListing(paths)],
    ["the fallback worker's list", () => botsWithFallback(paths, {})],
    ["the chat sweep's list", () => botsToSweep(paths)],
    ["the AGENTS.md refresh", () => refreshAgentsFilesInTurns(paths, { kit: {} })],
    // Folders no Bot was saved for are looked at a second time, for a create that was cut off.
    ["the list with folders that hold no Bot", () => Bots.listBotsInTurns(paths, { perTurn: 1 }), BOTS * 2 - 2],
  ]) {
    const least = name.startsWith("the list with") ? BOTS * 2 - 2 : BOTS / 6 - 1;
    it(name, async () => {
      const { turns } = await turnsDuring(work);
      assert.ok(turns >= least, `${turns} turns for ${BOTS} folders, at least ${least}`);
    });
  }

  it("who holds the other end of a connection, when it isn't ours: every process is looked at", async () => {
    // A computer of 40 processes; the last one holds the connection's far end.
    const proc = path.join(root, "proc");
    fs.mkdirSync(path.join(proc, "net"), { recursive: true });
    const row = (near, far, inode) => `   0: 0100007F:${near} 0100007F:${far} 01 00000000:00000000 00:00000000 00000000 ${process.getuid()} 0 ${inode} 1 0 0 0 0`;
    fs.writeFileSync(path.join(proc, "net", "tcp"), `header\n${row("12FD", "C350", 777)}\n`);
    for (let pid = 1; pid <= 40; pid += 1) fs.mkdirSync(path.join(proc, String(pid), "fd"), { recursive: true });
    fs.symlinkSync("socket:[777]", path.join(proc, "40", "fd", "3"));
    const ask = (pids) => connectionPeer(0x12fd, 0xc350, { pids, procRoot: proc, platform: "linux" });
    // Counted at the call itself: how many turns pass while a file is read depends on the computer.
    const real = globalThis.setImmediate;
    let given = 0;
    globalThis.setImmediate = (...args) => ((given += 1), real(...args));
    try {
      assert.equal((await ask([40])).peer, "ours");
      assert.equal(given, 0, "nobody else is looked at");
      const { peer, reason } = await ask([1]);
      assert.equal(peer, "other");
      assert.match(reason, /pid 40/);
      assert.ok(given >= 4, `${given} times for 40 processes`);
      fs.rmSync(path.join(proc, "40", "fd", "3"));
      assert.deepEqual(await ask([1]), { peer: "gone", doubt: true, reason: "the process at the other end is ending" });
    } finally {
      globalThis.setImmediate = real;
    }
  });

  it("reads the same list and does the same refresh as in one go", async () => {
    assert.deepEqual(await Bots.listBotsInTurns(paths, { now: 1 }), Bots.listBots(paths, { now: 1 }));
    assert.deepEqual(await refreshAgentsFilesInTurns(paths, { kit: {} }), refreshAgentsFiles(paths, { kit: {} }));
  });

  it("the browsers' host opens the sockets of a list it waits for", async () => {
    const said = [];
    const host = createComputerHost({ paths, log: (line) => said.push(line), isEnabled: (botId) => (said.push(botId), false), botIds: async () => ["bot-1", "bot-2"] });
    await host.start();
    assert.deepEqual(said, ["bot-1", "bot-2"]);
    await host.close();
  });

  it("the Codex config's four passes over the folders (their real paths, their files, the scan, the computers)", async () => {
    fs.mkdirSync(paths.codexBotsDir, { recursive: true });
    const ensure = () => ensureCodexBotsConfigAsync(paths, { env: { PATH: "/usr/bin:/bin" }, trial: false });
    // Once before: then no folder's file is due, and no wait for the disk is counted as a turn given back.
    await ensure();
    // Every look at the clock is past a slice, so each place that may give the thread back does.
    const now = performance.now;
    let clock = 0;
    performance.now = () => (clock += 1_000);
    try {
      const { turns } = await turnsDuring(ensure);
      assert.ok(turns >= BOTS * 4, `${turns} turns for ${BOTS} folders`);
    } finally {
      performance.now = now;
    }
  });

  it("the Codex config is the same bytes whichever way it is written", async () => {
    // Its last part (skills, computers, config.toml) in turns too: compared with a second pass over what the first left.
    fs.mkdirSync(paths.codexBotsDir, { recursive: true });
    const env = { PATH: "/usr/bin:/bin" };
    await ensureCodexBotsConfigAsync(paths, { env, trial: false });
    const first = fs.readFileSync(path.join(paths.codexBotsDir, "config.toml"), "utf8");
    const { ensureCodexBotsConfig } = await import("../src/control/codexBotsConfig.mjs");
    fs.rmSync(path.join(paths.codexBotsDir, "config.toml"));
    ensureCodexBotsConfig(paths, { env, trial: false });
    assert.equal(fs.readFileSync(path.join(paths.codexBotsDir, "config.toml"), "utf8"), first);
  });
});

describe("the kits loaded before the launcher listens", () => {
  it("are kits the launcher has, the server's client first", () => {
    assert.deepEqual(START_KITS.filter((name) => KIT_ENTRIES[name] === undefined), []);
    assert.equal(START_KITS[0], "t3-adapter/script");
    const code = fs.readFileSync(new URL("../src/supervisor.mjs", import.meta.url), "utf8");
    const at = (text) => (assert.ok(code.includes(text), text), code.indexOf(text));
    assert.ok(at("await preloadKits(") < Math.min(at("await startStaticServer("), at("await startControlServer(")), "before the web app and the API listen");
  });

  it("one that can't be loaded is said, and the rest still load", async () => {
    const loaded = [];
    const said = [];
    await preloadKits({ names: ["a", "b", "c"], load: async (name) => (name === "b" ? Promise.reject(new Error("cut off")) : loaded.push(name)), log: (line) => said.push(line) });
    assert.deepEqual(loaded, ["a", "c"]);
    assert.deepEqual(said, ["could not load b: cut off"]);
  });
});
