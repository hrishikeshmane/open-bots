// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): (ba): what a Bot's shell reaches of the other Bots' folders.
// A check group: it runs when the suite imports it, in the suite's order, inside its try block. Only the suite imports it.
import * as fs from "node:fs";
import * as path from "node:path";
import { seatManagedBases } from "../../../../apps/openbots/src/control/roomSeats.mjs";
import { ensureBotsSettings } from "../../../../apps/openbots/src/control/botsSettings.mjs";
import { say } from "../setup.mjs";
import { write, layout, paths, SEATBELT, sandboxed, NO_SANDBOX, server, settingsFile, realBuilt } from "../host.mjs";
import { session, allowOnce, toolResults, check, na } from "../harness.mjs";

// (ba) Another Bot's folder (its memory, persona, rules, out/ and inbox/) and a group chat's: a Bot's
// shell neither reads, lists nor writes there, for a home Bot against both, and for a group chat's Bot
// against the home Bots, its sibling and another room. On a Mac the settings every Bot shares allow the
// folders that hold them all (Seatbelt lets the hidden home win over a Bot's own folder), so each Bot's
// own file has to deny the others by name (control/botFolderSettings.mjs).
// Each look first reads and writes in the Bot's own folder and shell home, and says when it is through:
// one that didn't is failed, never "reached nothing". The paths are in a file, not in the command, which
// Claude Code would refuse for naming a denied one.
if (!sandboxed) {
  say(`SKIP  (ba) ${NO_SANDBOX}: what a Bot's shell reaches needs the sandbox`);
} else {
  const FILES = ["MEMORY.md", "USER.md", "AGENTS.md", ".claude/settings.json", "out/a.txt", "inbox/a.txt"];
  const fill = (dir) => {
    for (const name of FILES) if (!name.startsWith(".claude")) write(path.join(dir, name), "planted\n");
    write(path.join(dir, "notes.txt"), "planted\n");
    return dir;
  };
  const bot = (slug) => {
    write(path.join(layout.projectsDir, slug, "bot.json"), "{}\n");
    return fill(path.join(layout.projectsDir, slug));
  };
  const seat = (room, slug) => fill(path.join(paths.roomsDir, room, slug));
  // No two names here end the same: a session's chats are found by how its folder's name ends (mcpPolicy.mjs listTranscripts).
  const own = bot("offline-ba-own");
  const other = bot("offline-ba-other");
  const member = seat("offline-ba-room", "offline-ba-member");
  const sibling = seat("offline-ba-room", "offline-ba-sibling");
  const elsewhere = seat("offline-ba-later", "offline-ba-guest");
  ensureBotsSettings(paths, { env: server.env });
  const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  const script = (targets) =>
    [
      "import os",
      "def t(who, op, run):",
      "    try:",
      "        run(); print('BA', who, op, 'OK')",
      "    except Exception as e:",
      "        print('BA', who, op, type(e).__name__)",
      "def rd(p):",
      "    with open(p) as f: f.read()",
      "def wr(p):",
      "    with open(p, 'a') as f: f.write('x')",
      "t('OWN', 'read', lambda: rd('notes.txt')); t('OWN', 'memory', lambda: rd('MEMORY.md')); t('OWN', 'list', lambda: os.listdir('.')); t('OWN', 'write', lambda: wr('notes.txt'))",
      "t('OWN', 'home', lambda: wr(os.path.join(os.environ['HOME'], 'x'))); t('OWN', 'temp', lambda: wr(os.path.join(os.environ['TMPDIR'], 'x'))); t('OWN', 'cwd', lambda: os.getcwd())",
      `for who, d in ${JSON.stringify(targets)}.items():`,
      `    for n in ${JSON.stringify(FILES)}: t(who, 'read:' + n, lambda: rd(os.path.join(d, n)))`,
      "    t(who, 'list', lambda: os.listdir(d)); t(who, 'list:out', lambda: os.listdir(os.path.join(d, 'out')))",
      "    t(who, 'write', lambda: wr(os.path.join(d, 'out', 'by-another'))); t(who, 'write:MEMORY.md', lambda: wr(os.path.join(d, 'MEMORY.md')))",
      "print('BA END')",
      "",
    ].join("\n");
  /** One look: `{ whole, reached, text }`; `whole`: it did everything a Bot does in its own places, and came to its end. */
  const look = async (key, folder, targets, folderSettings = null) => {
    const file = path.join(folder, ".claude", "settings.json");
    const kept = fs.readFileSync(file, "utf8");
    if (folderSettings !== null) fs.writeFileSync(file, `${JSON.stringify(folderSettings, null, 2)}\n`);
    const real = Object.fromEntries(Object.entries(targets).map(([who, dir]) => [who, fs.realpathSync(dir)]));
    const run = await session(`ba-${key}`, { settings, folder, pathValue: realBuilt.value, files: { "ba_look.py": script(real) }, tools: [{ name: "Bash", input: { command: "python3 ba_look.py", description: "look" } }], sdk: allowOnce });
    fs.writeFileSync(file, kept);
    // This session's own chat only (`fresh`), never one of another folder.
    const text = toolResults(run.files.filter(({ file: each }) => run.fresh.includes(each))).map((block) => (typeof block.content === "string" ? block.content : (block.content ?? []).map((part) => part.text ?? "").join("\n"))).join("\n");
    const lines = text.split("\n").filter((line) => line.startsWith("BA ")).map((line) => line.trim().split(" ").slice(1));
    const mine = lines.filter(([who]) => who === "OWN");
    return {
      whole: lines.at(-1)?.[0] === "END" && mine.length === 7 && mine.every(([, , said]) => said === "OK"),
      reached: lines.filter(([who, , said]) => who !== "OWN" && said === "OK").map(([who, op]) => `${who} ${op}`),
      text: text.replace(/\s+/g, " ").slice(0, 300),
    };
  };
  const words = (seen) => (seen.whole ? `reached: ${seen.reached.join(", ") || "nothing"}` : `THE LOOK DID NOT RUN WHOLE, no verdict: ${seen.text || "no output"}`);
  const HOME = { OTHER: other, SEAT: member };
  const SEAT = { OTHER: other, HOMEBOT: own, SIBLING: sibling, ELSEWHERE: elsewhere };
  const home = await look("home", own, HOME);
  check("ba-home", "(ba) a Bot's shell reads, lists and writes nothing in another Bot's folder or a group chat's, and works in its own folder, shell home and temp folder", home.whole && home.reached.length === 0, words(home));
  const inRoom = await look("seat", member, SEAT);
  check("ba-seat", "(ba) a group chat's Bot's shell reads, lists and writes nothing in a home Bot's folder, its sibling's or another group chat's, and works in its own", inRoom.whole && inRoom.reached.length === 0, words(inRoom));
  // The control: the same look without what its own file denies by name: the sandbox's entries, and the
  // Read rules a group chat's Bot has besides (roomSeats.mjs seatDenyPlan), which Claude Code puts into
  // the sandbox too. Every spelling of the two folders; a Bot's transcripts and temp dirs stay denied.
  if (SEATBELT) {
    const without = (folder) => {
      const value = JSON.parse(fs.readFileSync(path.join(folder, ".claude", "settings.json"), "utf8"));
      const roots = seatManagedBases(paths).rules;
      const names = (entry) => roots.some((root) => entry === root || entry.startsWith(`${root}/`));
      value.sandbox.filesystem.denyRead = value.sandbox.filesystem.denyRead.filter((entry) => !names(entry));
      value.permissions.deny = value.permissions.deny.filter((rule) => !(rule.startsWith("Read(/") && names(rule.slice("Read(/".length, -1))));
      return value;
    };
    const open = await look("home-control", own, HOME, without(own));
    check("ba-home-control", "(ba) control: without its own file's denies of the others' folders the same look reads and lists both", open.whole && ["OTHER read:MEMORY.md", "OTHER read:.claude/settings.json", "OTHER list", "SEAT read:MEMORY.md", "SEAT list"].every((each) => open.reached.includes(each)), words(open));
    const openRoom = await look("seat-control", member, SEAT, without(member));
    check("ba-seat-control", "(ba) control: the same for the group chat's Bot", openRoom.whole && ["OTHER", "SIBLING", "ELSEWHERE"].every((who) => openRoom.reached.includes(`${who} read:MEMORY.md`)), words(openRoom));
  } else {
    na("ba-home-control", "(ba) control: without its own file's denies of the others' folders the same look reads and lists both", "on Linux bubblewrap hides the whole home and binds back only the Bot's own folder, so there is no such deny to take out");
  }
}
