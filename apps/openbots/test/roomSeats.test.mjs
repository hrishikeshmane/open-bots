import assert from "node:assert/strict";
import { LOCKDOWN_TOOLS } from "../src/control/lockdownTools.mjs";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { botShellPaths, transcriptDirNames } from "../src/control/botFolderSettings.mjs";
import { ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { seatsNotIsolated, uncoveredBotFolders } from "../src/control/botsSettingsState.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { importKit } from "../src/kit.mjs";
import { MAX_DENIED_BOT_FOLDERS, roomSeatFolders, SEAT_FILES_VERSION, seatLinks, seatSourceDigest, seatDenyPlan, seatFolder, seatOf, strangersIn, underRoomsRoot, writeSeatFolder } from "../src/control/roomSeats.mjs";
import { resolveLayout } from "../src/paths.mjs";

function machine({ deep = [] } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-seats-")));
  const realHome = path.join(root, "real", "home");
  fs.mkdirSync(realHome, { recursive: true });
  const linkHome = path.join(root, "link-home");
  fs.symlinkSync(realHome, linkHome);
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(linkHome, ...deep, "opne-bots-dev") } });
  const paths = controlPaths(layout, { home: linkHome, env: {} });
  const bot = (slug) => {
    const dir = path.join(layout.projectsDir, slug);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "bot.json"), "{}\n");
    fs.writeFileSync(path.join(dir, "AGENTS.md"), `# ${slug}\nrules\n`);
    fs.writeFileSync(path.join(dir, "SOUL.md"), `soul of ${slug}\n`);
    fs.writeFileSync(path.join(dir, "IDENTITY.md"), `${slug}\n`);
    fs.writeFileSync(path.join(dir, "MEMORY.md"), `secret of ${slug}\n`);
    return dir;
  };
  return { root, linkHome, layout, paths, bot, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const settingsOf = (folder) => JSON.parse(fs.readFileSync(path.join(folder, ".claude", "settings.json"), "utf8"));
const roster = [
  { slug: "chief", mentionName: "Chief", name: "Chief of Staff", lead: true },
  { slug: "scout", mentionName: "Scout", name: "Scout", lead: false },
];

describe("room seats (rooms phase 1, R2/R3)", () => {
  let host;
  let kit;
  before(async () => {
    host = machine();
    kit = await importKit("bot-kit/rooms");
    host.bot("chief");
    host.bot("scout");
    host.bot("other");
  });
  after(() => host.cleanup());

  it("writes a seat: persona copies, room rules, ROOM.md, CLAUDE.md with in-folder imports, NOTES.md once; no private memory, no .mcp.json", () => {
    const made = writeSeatFolder(host.paths, kit, { room: "launch", roomName: "Launch @crew", purpose: "Ship it", bot: "chief", roster });
    const folder = made.folder;
    assert.equal(folder, seatFolder(host.paths, "launch", "chief"));
    assert.equal(made.personaSyncedFrom, seatSourceDigest(host.paths, "chief", { roomName: "Launch @crew", purpose: "Ship it", roster }));
    const names = fs.readdirSync(folder).sort();
    assert.deepEqual(names, ["AGENTS.md", "CLAUDE.md", "IDENTITY.md", "NOTES.md", "ROOM.md", "SOUL.md"]);
    assert.match(fs.readFileSync(path.join(folder, "AGENTS.md"), "utf8"), /^# chief\nrules\n\n## In a group chat/);
    const claude = fs.readFileSync(path.join(folder, "CLAUDE.md"), "utf8");
    assert.deepEqual(claude.split("\n").filter((line) => line.startsWith("@")), ["@AGENTS.md", "@SOUL.md", "@IDENTITY.md", "@ROOM.md"], "nothing the seat can write (security review M2)");
    assert.equal(SEAT_FILES_VERSION, kit.SEAT_FILES_VERSION, "the launcher's copy of the seat files' version is bot-kit's");
    const room = fs.readFileSync(path.join(folder, "ROOM.md"), "utf8");
    assert.match(room, /# Launch \\@crew/);
    assert.match(room, /\\@Chief: Chief of Staff \(lead/);
    fs.writeFileSync(path.join(folder, "NOTES.md"), "mine\n");
    writeSeatFolder(host.paths, kit, { room: "launch", roomName: "Launch", bot: "chief", roster });
    assert.equal(fs.readFileSync(path.join(folder, "NOTES.md"), "utf8"), "mine\n");
  });

  it("knows a seat in every spelling, and the rooms root apart from Bot folders", () => {
    const folder = seatFolder(host.paths, "launch", "chief");
    assert.deepEqual(seatOf(host.paths, folder), { room: "launch", bot: "chief" });
    assert.deepEqual(seatOf(host.paths, fs.realpathSync(folder)), { room: "launch", bot: "chief" });
    assert.equal(seatOf(host.paths, path.join(host.layout.projectsDir, "chief")), null);
    assert.equal(seatOf(host.paths, path.join(host.paths.roomsDir, "launch")), null);
    assert.equal(underRoomsRoot(host.paths, path.join(host.paths.roomsDir, "launch")), true);
    assert.equal(underRoomsRoot(host.paths, path.join(host.layout.projectsDir, "chief")), false);
    assert.equal(botShellPaths(host.paths, folder).envFile.endsWith("room-launch--chief.env"), true);
  });

  it("denies a seat the projects dir, other rooms and its siblings in both layers and every spelling; its own folder stays", () => {
    writeSeatFolder(host.paths, kit, { room: "launch", roomName: "Launch", bot: "scout", roster });
    writeSeatFolder(host.paths, kit, { room: "other-room", roomName: "Other", bot: "chief", roster });
    ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
    const chief = seatFolder(host.paths, "launch", "chief");
    const settings = settingsOf(chief);
    const deny = settings.permissions.deny;
    const projectsReal = fs.realpathSync(host.layout.projectsDir);
    for (const spelling of [host.layout.projectsDir, projectsReal]) {
      for (const tool of ["Read", "Edit", "Write"]) assert.ok(deny.includes(`${tool}(/${spelling}/**)`), `${tool} ${spelling}`);
    }
    const sibling = fs.realpathSync(seatFolder(host.paths, "launch", "scout"));
    const otherRoom = fs.realpathSync(path.join(host.paths.roomsDir, "other-room"));
    for (const dir of [sibling, otherRoom]) assert.ok(deny.includes(`Read(/${dir}/**)`), dir);
    assert.ok(deny.includes(`Write(/${fs.realpathSync(chief)}/ROOM.md)`));
    assert.ok(!deny.some((rule) => rule.startsWith(`Read(/${fs.realpathSync(chief)}`)), "never its own folder");
    // The home Bot's transcripts are a project dir like any other's: denied to the seat.
    const home = path.join(host.layout.projectsDir, "chief");
    for (const name of transcriptDirNames(home)) assert.ok(deny.some((rule) => rule.includes(`/${name}/**`)), name);
    const fsDeny = settings.sandbox.filesystem;
    for (const dir of [projectsReal, sibling, otherRoom]) {
      assert.ok(fsDeny.denyRead.includes(dir), `sandbox read ${dir}`);
      assert.ok(fsDeny.denyWrite.includes(dir), `sandbox write ${dir}`);
    }
    assert.ok(fsDeny.denyWrite.includes(path.join(fs.realpathSync(chief), "ROOM.md")));
    assert.ok(!fsDeny.denyRead.includes(fs.realpathSync(chief)));
    assert.equal(settings.env.CLAUDE_ENV_FILE.endsWith("room-launch--chief.env"), true);
    assert.equal(fs.existsSync(path.join(chief, ".mcp.json")), false);
    // Home Bots: the seats' transcripts are denied to them too; no deny of the rooms root.
    const homeDeny = settingsOf(home).permissions.deny;
    for (const name of transcriptDirNames(chief)) assert.ok(homeDeny.some((rule) => rule.includes(`/${name}/**`)), `home denies seat transcripts ${name}`);
    assert.ok(!homeDeny.some((rule) => rule.includes(`${fs.realpathSync(host.paths.roomsDir)}/**`)));
    // Its own Claude project dir: earlier wakes' sessions denied, its tool outputs not (security review L7); a home Bot keeps its own.
    for (const name of transcriptDirNames(chief)) {
      assert.ok(deny.some((rule) => rule.endsWith(`/${name}/*.jsonl)`)) && deny.some((rule) => rule.endsWith(`/${name}/*/subagents/**)`)), `own sessions ${name}`);
      assert.ok(!deny.some((rule) => rule.endsWith(`/${name}/**)`)), `own tool outputs ${name}`);
    }
    for (const name of transcriptDirNames(home)) assert.ok(!homeDeny.some((rule) => rule.includes(`/${name}/`)), `a home Bot's own ${name}`);
    // The instance settings list seats like Bot folders (literal root-file write denies).
    const instance = JSON.parse(fs.readFileSync(path.join(host.paths.claudeBotsDir, "settings.json"), "utf8"));
    assert.ok(instance.sandbox.filesystem.denyWrite.some((entry) => entry === path.join(fs.realpathSync(chief), "AGENTS.md") || entry === path.join(chief, "AGENTS.md")));
    // Nested memory below a seat's root never loads (security review A1).
    const roomsReal = fs.realpathSync(host.paths.roomsDir);
    for (const file of ["CLAUDE.md", "AGENTS.md"]) assert.ok(instance.claudeMdExcludes.includes(`${roomsReal}/*/*/*/**/${file}`), file);
    assert.ok(instance.claudeMdExcludes.includes(`${roomsReal}/*/*/*/**/.claude/**`));
    assert.deepEqual(uncoveredBotFolders(host.paths), []);
    assert.deepEqual(seatsNotIsolated(host.paths), []);
  });

  it("rewrites a seat's own denies as rooms come and go, keeping what else the file holds", () => {
    const chief = seatFolder(host.paths, "launch", "chief");
    const file = path.join(chief, ".claude", "settings.json");
    const current = settingsOf(chief);
    current.permissions.deny.push("Bash(rm -rf /)");
    fs.writeFileSync(file, JSON.stringify(current));
    fs.rmSync(path.join(host.paths.roomsDir, "other-room"), { recursive: true });
    ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
    const deny = settingsOf(chief).permissions.deny;
    assert.ok(deny.includes("Bash(rm -rf /)"));
    // The room's dir deny goes with it; its seat's leftovers (a temp key dir) stay denied until swept (Fable rooms r1 change 2).
    assert.ok(!deny.some((rule) => rule.includes(`${fs.realpathSync(host.paths.roomsDir)}/other-room`)));
    assert.ok(deny.some((rule) => rule.includes("rooms-other-room-chief")), "the gone seat's temp dir is still denied");
    assert.equal(new Set(deny).size, deny.length);
    assert.equal(deny.filter((rule) => rule.endsWith("/*.jsonl)")).length, transcriptDirNames(chief).length * 2, "its own-session denies are rewritten, never piled up");
  });

  it("finds a link anywhere in a seat's folder, never following it (security review M2)", () => {
    const folder = seatFolder(host.paths, "launch", "scout");
    assert.deepEqual(seatLinks(host.paths, "launch", "scout").links, []);
    fs.mkdirSync(path.join(folder, "deep"), { recursive: true });
    fs.symlinkSync(path.join(host.layout.projectsDir, "scout", "MEMORY.md"), path.join(folder, "deep", "m.md"));
    assert.deepEqual(seatLinks(host.paths, "launch", "scout").links, [path.join("deep", "m.md")]);
    fs.rmSync(path.join(folder, "deep"), { recursive: true });
  });

  it("lists seats, and names what in a room's dir isn't one", () => {
    assert.deepEqual(roomSeatFolders(host.paths).map((folder) => path.relative(host.paths.roomsDir, folder)), ["launch/chief", "launch/scout"]);
    fs.writeFileSync(path.join(host.paths.roomsDir, "launch", "CLAUDE.md"), "@../../projects/chief/MEMORY.md");
    assert.deepEqual(strangersIn(host.paths, "launch"), ["CLAUDE.md"]);
    fs.rmSync(path.join(host.paths.roomsDir, "launch", "CLAUDE.md"));
  });

  it("a seat's plan never denies its own folder, and an unknown folder gets no plan", () => {
    const plan = seatDenyPlan(host.paths, seatFolder(host.paths, "launch", "scout"));
    assert.ok(plan.sandboxRead.includes(fs.realpathSync(seatFolder(host.paths, "launch", "chief"))));
    assert.ok(!plan.sandboxRead.includes(fs.realpathSync(seatFolder(host.paths, "launch", "scout"))));
    assert.deepEqual(seatDenyPlan(host.paths, path.join(host.layout.projectsDir, "chief")).rules, []);
  });

  // macOS: the bots settings re-allow the projects dir by name, and Seatbelt lets that allow win over a
  // seat's deny of the same path (verify:rooms-offline (s): a seat's shell read the home Bots' MEMORY.md).
  // A deny below it holds, so each home Bot's folder is denied by its own path too.
  it("a seat's plan denies each home Bot's folder by its own path, besides the projects dir the bots settings re-allow", () => {
    const plan = seatDenyPlan(host.paths, seatFolder(host.paths, "launch", "scout"));
    const projects = fs.realpathSync(host.layout.projectsDir);
    for (const bot of ["chief", "scout"]) {
      const folder = path.join(projects, bot);
      assert.ok(plan.sandboxRead.includes(folder), `${bot} in sandboxRead`);
      assert.ok(plan.sandboxWrite.includes(folder), `${bot} in sandboxWrite`);
      assert.ok(plan.rules.includes(`Read(/${folder}/**)`), `${bot}: a Read deny`);
    }
    assert.ok(plan.sandboxRead.includes(projects), "the projects dir itself stays denied (a Bot made after this ensure)");
    assert.equal(new Set(plan.sandboxRead).size, plan.sandboxRead.length);
  });
});

describe("room seats at the most a host takes (research 25 §6.5: 8 rooms of 6 Bots)", () => {
  it("every one of the 48 seats is isolated in full: no plan cut short, each denies its five siblings and the other seven rooms", async () => {
    const big = machine();
    try {
      const kit = await importKit("bot-kit/rooms");
      const bots = ["chief", "writer", "editor", "researcher", "designer", "analyst"];
      for (const slug of bots) big.bot(slug);
      const team = bots.map((slug, index) => ({ slug, mentionName: slug[0].toUpperCase() + slug.slice(1), name: slug, lead: index === 0 }));
      for (let room = 1; room <= 8; room += 1) for (const bot of bots) writeSeatFolder(big.paths, kit, { room: `room-${room}`, roomName: `Room ${room}`, bot, roster: team });
      ensureBotsSettings(big.paths, { env: { PATH: "/usr/bin:/bin" } });
      assert.equal(roomSeatFolders(big.paths).length, 48);
      assert.deepEqual(seatsNotIsolated(big.paths), [], "no seat's deny plan was truncated");
      const folder = seatFolder(big.paths, "room-3", "writer");
      const denyRead = settingsOf(folder).sandbox.filesystem.denyRead;
      for (const sibling of bots.filter((bot) => bot !== "writer")) assert.ok(denyRead.includes(fs.realpathSync(seatFolder(big.paths, "room-3", sibling))), sibling);
      for (let room = 1; room <= 8; room += 1) if (room !== 3) assert.ok(denyRead.includes(fs.realpathSync(path.join(big.paths.roomsDir, `room-${room}`))), `room-${room}`);
      assert.match(fs.readFileSync(path.join(seatFolder(big.paths, "room-3", "chief"), "AGENTS.md"), "utf8"), /You are this group chat's lead/);
      assert.doesNotMatch(fs.readFileSync(path.join(folder, "AGENTS.md"), "utf8"), /You are this group chat's lead/);
    } finally {
      big.cleanup();
    }
  });
});

// Each entry of the projects dir a seat is denied by its own path is about 1 KB of its settings file,
// and Claude ignores a settings file over 2 MiB whole (measured on 2.1.345): every one of the seat's
// denies would be gone. Past the cap, or past that size, the seat is in seatsTruncated (the room
// host says why and doesn't wake it); no deny is dropped without that.
describe("a seat's per-Bot denies are bounded (MAX_DENIED_BOT_FOLDERS)", () => {
  const PROBLEM = /^Group chats would go past the sandbox's limit/;
  // Entries in the projects dir that aren't Bot folders (no slug name): only the seat's own list counts them.
  const fill = (host, count, name = (index) => `Note ${String(index).padStart(4, "0")}.txt`) => {
    for (let index = 0; index < count; index += 1) fs.writeFileSync(path.join(host.layout.projectsDir, name(index)), "x\n");
  };
  const seated = async (options) => {
    const host = machine(options);
    const kit = await importKit("bot-kit/rooms");
    host.bot("chief");
    host.bot("scout");
    for (const bot of ["chief", "scout"]) writeSeatFolder(host.paths, kit, { room: "launch", roomName: "Launch", bot, roster });
    return host;
  };

  it("at the cap every entry is denied and the seat wakes; one more and the plan is marked cut, the seat's own Bot kept, and the seat is not woken", async () => {
    const host = await seated();
    try {
      const folder = seatFolder(host.paths, "launch", "scout");
      const projects = fs.realpathSync(host.layout.projectsDir);
      const perBot = (plan) => plan.sandboxRead.filter((entry) => entry.startsWith(`${projects}/`));
      fill(host, MAX_DENIED_BOT_FOLDERS - 2);
      const atCap = seatDenyPlan(host.paths, folder);
      assert.equal(atCap.truncated, 0);
      assert.equal(perBot(atCap).length, MAX_DENIED_BOT_FOLDERS);
      const fine = ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
      assert.deepEqual(seatsNotIsolated(host.paths), []);
      assert.ok(!fine.problems.some((problem) => PROBLEM.test(problem)), fine.problems.join("; "));

      fs.writeFileSync(path.join(host.layout.projectsDir, "Note one more.txt"), "x\n");
      const over = seatDenyPlan(host.paths, folder);
      assert.equal(over.truncated, 1);
      assert.equal(perBot(over).length, MAX_DENIED_BOT_FOLDERS);
      // Its own Bot's folder (its private memory) sorts after every "Note" here, and is kept first.
      assert.ok(over.sandboxRead.includes(path.join(projects, "scout")), "the seat's own Bot's folder stays denied");
      assert.ok(over.sandboxRead.includes(projects), "and the projects dir itself");
      const info = ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
      assert.deepEqual(seatsNotIsolated(host.paths).sort(), [seatFolder(host.paths, "launch", "chief"), folder].sort());
      assert.ok(info.problems.some((problem) => PROBLEM.test(problem)), info.problems.join("; "));
    } finally {
      host.cleanup();
    }
  });

  it("a seat whose settings would be over the 2 MiB Claude reads is never written so, and is not woken, under the cap", async () => {
    // A long state path (each entry's six rules and two sandbox entries carry it) and long names: 490
    // entries (the cap is MAX_DENIED_BOT_FOLDERS), about 3 MB. Every path stays under a Mac's 1,024-byte
    // PATH_MAX (Linux allows 4,096): a deeper state path fails to be made there (ENAMETOOLONG).
    const host = await seated({ deep: Array.from({ length: 2 }, (_, index) => `${String(index)}${"d".repeat(200)}`) });
    try {
      const folder = seatFolder(host.paths, "launch", "scout");
      const file = path.join(folder, ".claude", "settings.json");
      ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
      assert.deepEqual(seatsNotIsolated(host.paths), []);
      const before = fs.readFileSync(file, "utf8");
      fill(host, MAX_DENIED_BOT_FOLDERS - 10, (index) => `Note ${String(index).padStart(4, "0")} ${"n".repeat(240)}`);
      assert.equal(seatDenyPlan(host.paths, folder).truncated, 0, "under the count cap");
      const info = ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
      assert.ok(seatsNotIsolated(host.paths).includes(folder));
      assert.ok(info.problems.some((problem) => PROBLEM.test(problem)), info.problems.join("; "));
      // Not the stale file (it lacks the new entries' denies): the folder's lock-down, every tool denied (botFolderSettings.mjs folderLockdown).
      assert.notEqual(fs.readFileSync(file, "utf8"), before);
      const locked = JSON.parse(fs.readFileSync(file, "utf8"));
      for (const tool of LOCKDOWN_TOOLS) assert.ok(locked.permissions.deny.includes(tool), tool);
      assert.ok(fs.statSync(file).size <= 2 * 1024 * 1024);
    } finally {
      host.cleanup();
    }
  });
});
