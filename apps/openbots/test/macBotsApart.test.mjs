// On macOS the bots settings re-allow the folder all Bots live in and the one all group chats live in
// by name (Seatbelt lets the hidden home win over a Bot's own folder), so each home Bot's own file
// denies its sandbox every other Bot's folder and every group chat's. What Seatbelt makes of it is
// checked on a Mac: verify:bots-offline (ba). Linux gets none of this: linuxRulesSame.test.mjs.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { folderLockdown, MAX_OTHER_FOLDER_PROFILE_BYTES, otherFolderDenies, otherFolderProfileBytes, writeBotFolderSettings } from "../src/control/botFolderSettings.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { roomSeatFolders } from "../src/control/roomSeats.mjs";
import { scratchDir } from "./scratch.mjs";

/** A home reached through a link, as `$HOME` often is, with Bots `slugs` and group chat seats `[room, Bot]`. */
function machine(slugs, seats = [], platform = "darwin") {
  const root = fs.realpathSync(scratchDir("openbots-mac-apart-"));
  fs.mkdirSync(path.join(root, "real"));
  fs.symlinkSync(path.join(root, "real"), path.join(root, "home"));
  const home = path.join(root, "home");
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(home, "dev") } });
  const paths = { ...controlPaths(layout, { home, env: {} }), platform };
  const bot = (slug) => (fs.mkdirSync(path.join(layout.projectsDir, slug), { recursive: true }), path.join(layout.projectsDir, slug));
  const seat = (room, slug) => (fs.mkdirSync(path.join(paths.roomsDir, room, slug), { recursive: true }), path.join(paths.roomsDir, room, slug));
  const bots = slugs.map(bot);
  for (const [room, slug] of seats) seat(room, slug);
  const ensure = () => writeBotFolderSettings(paths, [...bots, ...roomSeatFolders(paths)]);
  return { root, paths, bots, bot, seat, ensure, projects: fs.realpathSync(layout.projectsDir), rooms: path.join(root, "real", "dev", "rooms") };
}
const fileOf = (folder) => path.join(folder, ".claude", "settings.json");
const settingsOf = (folder) => JSON.parse(fs.readFileSync(fileOf(folder), "utf8"));
/** The folder's denyRead entries under the projects dir or the rooms root, sorted. */
const others = (host, folder) => (settingsOf(folder).sandbox?.filesystem?.denyRead ?? []).filter((dir) => dir.startsWith(`${host.projects}/`) || dir.startsWith(`${host.rooms}/`) || dir === host.projects || dir === host.rooms).sort();

describe("on macOS a home Bot's sandbox is denied every other Bot's folder and every group chat", () => {
  it("each by its own resolved path, never the folder that holds them (an allow of the same path wins) and never its own", () => {
    const host = machine(["alpha", "beta", "gamma"], [["launch", "alpha"], ["launch", "beta"], ["later", "beta"]]);
    host.ensure();
    assert.deepEqual(others(host, host.bots[0]), [`${host.projects}/beta`, `${host.projects}/gamma`, `${host.rooms}/later`, `${host.rooms}/launch`].sort());
    assert.deepEqual(others(host, host.bots[1]), [`${host.projects}/alpha`, `${host.projects}/gamma`, `${host.rooms}/later`, `${host.rooms}/launch`].sort());
  });

  it("also what is there without being a Bot (a deleted Bot's leftovers, a room with no seat, a loose file)", () => {
    const host = machine(["alpha"]);
    fs.mkdirSync(path.join(host.projects, ".old"));
    fs.writeFileSync(path.join(host.projects, "notes.txt"), "x");
    fs.mkdirSync(path.join(host.rooms, "empty"), { recursive: true });
    host.ensure();
    assert.deepEqual(others(host, host.bots[0]), [`${host.projects}/.old`, `${host.projects}/notes.txt`, `${host.rooms}/empty`].sort());
  });

  it("a Bot made since is denied by the same ensure that writes its own file, and one that is gone is dropped", () => {
    const host = machine(["alpha", "beta"]);
    host.ensure();
    host.bots.push(host.bot("new"));
    host.ensure();
    assert.deepEqual(others(host, host.bots[0]), [`${host.projects}/beta`, `${host.projects}/new`]);
    assert.deepEqual(others(host, host.bots[2]), [`${host.projects}/alpha`, `${host.projects}/beta`]);
    fs.rmSync(host.bots.pop(), { recursive: true });
    host.ensure();
    assert.deepEqual(others(host, host.bots[0]), [`${host.projects}/beta`]);
    assert.equal(host.ensure().written, 0, "nothing to change: nothing written");
  });

  it("keeps the person's own entries, a folder inside another Bot's included", () => {
    const host = machine(["alpha", "beta"]);
    host.ensure();
    const mine = ["/srv/private", `${host.projects}/beta/inside`, `${host.projects}/alpha/secret`];
    const own = settingsOf(host.bots[0]);
    own.sandbox.filesystem.denyRead.push(...mine);
    fs.writeFileSync(fileOf(host.bots[0]), JSON.stringify(own));
    host.ensure();
    const now = settingsOf(host.bots[0]).sandbox.filesystem.denyRead;
    for (const entry of mine) assert.equal(now.filter((each) => each === entry).length, 1, entry);
    assert.equal(now.filter((each) => each === `${host.projects}/beta`).length, 1, "ours once");
  });

  it("more than a Mac's sandbox profile has room for: the folder's lock-down with words, never a shorter list, and its own file again once it fits", () => {
    const host = machine(["alpha"]);
    const junk = Array.from({ length: 400 }, (_, index) => path.join(host.projects, `${String(index).padStart(3, "0")}-${"x".repeat(200)}`));
    for (const dir of junk) fs.mkdirSync(dir);
    assert.ok(otherFolderProfileBytes(junk) > MAX_OTHER_FOLDER_PROFILE_BYTES);
    const over = host.ensure();
    assert.deepEqual(over.lockedFolders, [host.bots[0]]);
    assert.ok(over.problems.some((problem) => problem.startsWith("A Bot is stopped from using tools")), over.problems.join("; "));
    const locked = settingsOf(host.bots[0]);
    assert.deepEqual(locked, folderLockdown({ envFile: locked.env.CLAUDE_ENV_FILE }));
    for (const dir of junk.slice(100)) fs.rmdirSync(dir);
    const fits = writeBotFolderSettings(host.paths, host.bots, { wasLocked: new Set(over.lockedFolders) });
    assert.deepEqual(fits.lockedFolders, []);
    assert.equal(others(host, host.bots[0]).length, 100);
    assert.ok(!settingsOf(host.bots[0]).permissions.deny.includes("Bash"));
  });

  it("a group chat's Bot keeps its own list (roomSeats.mjs), and Linux gets none", () => {
    const host = machine(["alpha", "beta"], [["launch", "alpha"]]);
    const seat = path.join(host.paths.roomsDir, "launch", "alpha");
    assert.deepEqual(otherFolderDenies(host.paths, seat, [...host.bots, seat]), []);
    const linux = machine(["alpha", "beta"], [["launch", "alpha"]], "linux");
    linux.ensure();
    assert.deepEqual(others(linux, linux.bots[0]), []);
  });
});
