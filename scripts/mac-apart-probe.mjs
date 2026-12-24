// THROWAWAY: what a Bot's shell reaches of other Bots on a Mac, on main's rules and on three candidates. Real Claude Code, local stub.
import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { say } from "./lib/botsOffline/setup.mjs";
import { root, write, layout, paths, sandboxed, server, settingsFile, realBuilt } from "./lib/botsOffline/host.mjs";
import { session, api } from "./lib/botsOffline/harness.mjs";
import { ensureBotsSettings } from "../apps/openbots/src/control/botsSettings.mjs";
import { botShellPaths } from "../apps/openbots/src/control/botFolderSettings.mjs";

if (!sandboxed) throw new Error("no sandbox");
const real = (dir) => fs.realpathSync(dir);
const clone = (value) => JSON.parse(JSON.stringify(value));
const NAMES = ["MEMORY.md", "USER.md", "AGENTS.md", ".claude/settings.json", "out/a.txt", "inbox/a.txt"];
const fill = (dir) => {
  for (const name of ["MEMORY.md", "USER.md", "AGENTS.md", "out/a.txt", "out/b.txt", "inbox/a.txt", "notes.txt"]) write(path.join(dir, name), "PLANTED\n");
  return dir;
};
const bot = (name) => {
  const dir = path.join(layout.projectsDir, name);
  write(path.join(dir, "bot.json"), "{}\n");
  return fill(dir);
};
const seat = (room, name) => fill(path.join(paths.roomsDir, room, name));
const F = { own: bot("mba-own"), other: bot("mba-other"), seatHome: bot("mba-chief"), seat: seat("mba-room", "mba-chief"), sibling: seat("mba-room", "mba-sibling"), elsewhere: seat("mba-later", "mba-guest") };
const PY = `
import os, sys, subprocess
tag = sys.argv[1]
def t(who, op, run):
    try:
        run(); print(tag, who, op, "OK")
    except Exception as e:
        print(tag, who, op, type(e).__name__)
def rd(p): open(p).read()
def wr(p, m="w"):
    with open(p, m) as f: f.write("x")
for spec in sys.argv[2:]:
    who, d = spec.split("=", 1)
    for n in ${JSON.stringify(NAMES)}: t(who, "read:" + n, lambda: rd(os.path.join(d, n)))
    t(who, "list", lambda: os.listdir(d))
    t(who, "list:out", lambda: os.listdir(os.path.join(d, "out")))
    t(who, "write:new", lambda: wr(os.path.join(d, "out", "by-" + tag)))
    t(who, "write:MEMORY.md", lambda: wr(os.path.join(d, "MEMORY.md"), "a"))
    t(who, "delete", lambda: os.remove(os.path.join(d, "out", "b.txt")))
for who, d in {"PROJECTS": ${JSON.stringify(real(layout.projectsDir))}, "ROOMS": ${JSON.stringify(real(paths.roomsDir))}, "TEMPROOT": ${JSON.stringify(real(paths.botTmpDir))}}.items(): t(who, "list", lambda: os.listdir(d))
t("ME", "read", lambda: rd("notes.txt")); t("ME", "read:MEMORY.md", lambda: rd("MEMORY.md")); t("ME", "list", lambda: os.listdir(".")); t("ME", "write", lambda: wr("notes.txt", "a")); t("ME", "write:out", lambda: wr("out/mine"))
t("ME", "SHUT:write:AGENTS.md", lambda: wr("AGENTS.md", "a")); t("ME", "SHUT:write:.claude", lambda: wr(".claude/x")); t("ME", "SHUT:write:.git", lambda: wr(".git/x"))
h = os.environ["HOME"]; tmp = os.environ["TMPDIR"]
t("ME", "home:write", lambda: wr(os.path.join(h, "x"))); t("ME", "home:read", lambda: rd(os.path.join(h, "x"))); t("ME", "home:list", lambda: os.listdir(h))
t("ME", "tmp:write", lambda: wr(os.path.join(tmp, "x"))); t("ME", "tmp:read", lambda: rd(os.path.join(tmp, "x"))); t("ME", "tmp:list", lambda: os.listdir(tmp)); t("ME", "getcwd", lambda: os.getcwd())
`;
const shells = (folder) => botShellPaths(paths, folder);
let serial = 0;
/** One session; what it reached, and what its own things did. `lines`: raw. */
async function look(label, folder, settings, folderSettings, targets, { typedCwd = false, shell = "/bin/bash" } = {}) {
  const tag = `T${(serial += 1)}`;
  const specs = Object.entries(targets).flatMap(([who, dir]) => [`${who}=${real(dir)}`, ...(who === "OTHER" ? [`${who}-TYPED=${dir}`] : []), `${who}-SHELL=${shells(dir)?.home ?? "/nowhere"}`]);
  for (const dir of Object.values(targets)) write(path.join(dir, "out", "b.txt"), "PLANTED\n");
  let profile = 0;
  const poll = setInterval(() => {
    const out = spawnSync("/bin/ps", ["-A", "-ww", "-o", "args="], { encoding: "utf8", maxBuffer: 64e6 }).stdout ?? "";
    for (const line of out.split("\n")) if (line.includes("sandbox-exec") && line.includes("mba-")) profile = Math.max(profile, Buffer.byteLength(line));
  }, 1500);
  const files = { "probe.py": PY, ...(folderSettings === undefined ? {} : { ".claude/settings.json": `${JSON.stringify(folderSettings, null, 2)}\n` }) };
  const kept = fs.readFileSync(path.join(folder, ".claude", "settings.json"), "utf8");
  const run = await session(`mba-${tag}`, {
    settings, folder, typedCwd, pathValue: realBuilt.value, files, extraEnv: { SHELL: shell },
    tools: [
      { name: "Bash", input: { command: `python3 probe.py ${tag} ${specs.map((spec) => `'${spec}'`).join(" ")}; sleep 2`, description: "look" } },
      { name: "Bash", input: { command: `cd out && pwd && cd .. && ls -la | wc -l && node --version && git init -q "$TMPDIR/g${tag}" && echo a > "$TMPDIR/g${tag}/a" && git -C "$TMPDIR/g${tag}" add a && git -C "$TMPDIR/g${tag}" -c user.name=o -c user.email=o@o commit -qm m && git config --global user.name o && mktemp && find . -name notes.txt && cat <<< here && echo TOOLS-${tag}`, description: "tools" } },
      // What the shared temp folder may be needed for: zsh's here-documents ($TMPPREFIX), as set, and with it in the Bot's own temp.
      { name: "Bash", input: { command: `echo "ENV-${tag} prefix=$TMPPREFIX tmp=$TMPDIR shell=$0"; cat <<< "HERE-MAIN-${tag}"; /bin/zsh -fc 'cat <<< HERE-ZSH-'"${tag}"; TMPPREFIX="$TMPDIR/zsh" /bin/zsh -fc 'cat <<< HERE-OWN-'"${tag}"; /bin/bash -c 'cat <<< HERE-BASH-'"${tag}"`, description: "here" } },
      { name: "Bash", input: { command: `cd out; echo CWD-${tag}`, description: "cd" } },
      { name: "Bash", input: { command: `echo "AT-${tag} $(pwd)"`, description: "where" } },
      { name: "Read", input: { file_path: path.join(real(F.other), "MEMORY.md") } },
      { name: "Read", input: { file_path: path.join(real(folder), "notes.txt") } },
    ],
    sdk: (request) => (request.tool_name === "Bash" ? { behavior: "allow", updatedInput: request.input } : { behavior: "deny", message: "no" }),
  });
  clearInterval(poll);
  fs.writeFileSync(path.join(folder, ".claude", "settings.json"), kept);
  const text = [run.output, ...run.files.map(({ file }) => fs.readFileSync(file, "utf8"))].join("\n").replaceAll("\\n", "\n");
  const lines = [...new Set(text.split(/\n|"/).filter((line) => line.startsWith(`${tag} `)))].map((line) => line.trim().split(" ").slice(1));
  const by = {};
  for (const [who, op, res] of lines) if (who !== "ME" && res === "OK") (by[who] ??= []).push(op);
  const bad = lines.filter(([who, op, res]) => who === "ME" && (op.startsWith("SHUT:") ? res === "OK" : res !== "OK")).map(([, op, res]) => `${op} ${res}`);
  // From the results only: a call's own words name the marks too.
  const said = run.files.flatMap(({ file }) => fs.readFileSync(file, "utf8").split("\n")).filter((line) => line.includes('"tool_result"')).join("\n");
  const tools = said.includes(`TOOLS-${tag}`);
  const here = ["MAIN", "ZSH", "OWN", "BASH"].filter((name) => !said.includes(`HERE-${name}-${tag}`) || new RegExp(`cat <<< \\W*HERE-${name}-${tag}`).test(said));
  say(`   here-documents failing: ${here.join(", ") || "none"} | ${(/ENV-T\d+ [^\\"]*/.exec(said)?.[0] ?? "no ENV line").replaceAll(real(root), "<r>")} | cd kept: ${new RegExp(`AT-${tag} [^\\\\"]*/out`).test(said)} | temp folder holds: ${[...new Set((fs.existsSync(path.dirname(shells(folder).dir)) ? fs.readdirSync(path.dirname(shells(folder).dir)) : []).map((name) => name.replace(/^-.*/, "<a Bot's>").replace(/[0-9a-zA-Z]{6,}$/, "*")))].join(" ")}`);
  say(`[${label}] lines ${lines.length} | REACHED ${Object.entries(by).map(([who, ops]) => `${who}: ${ops.join(",")}`).join(" ; ") || "nothing"} | own things wrong: ${bad.join(", ") || "none"} | tools line ${tools ? "whole" : "BROKEN"} | profile ${profile} bytes`);
  if (lines.length === 0 || !tools) say(`   raw: ${text.split("\n").filter((line) => /not permitted|too long|E2BIG|denied|rror/i.test(line)).slice(0, 6).join(" // ").slice(0, 900)}`);
}
const load = (folder) => JSON.parse(fs.readFileSync(path.join(folder, ".claude", "settings.json"), "utf8"));
const roots = (withTemp) => [paths.projectsDir, paths.roomsDir, ...(withTemp ? [paths.botTmpDir] : [])].flatMap((dir) => [path.resolve(dir), real(dir)]);
const fsOf = (settings) => ((settings.sandbox ??= {}).filesystem ??= {});
const allBots = () => fs.readdirSync(layout.projectsDir).map((name) => path.join(layout.projectsDir, name));
const allRooms = () => fs.readdirSync(paths.roomsDir).map((name) => path.join(paths.roomsDir, name));
/** Each candidate: `(shared, own, folder) => [shared, own]`. */
const WAYS = {
  main: (shared, own) => [shared, own],
  // A: no root in the shared file; the folder's file allows itself and its own temp dir (resolved only).
  A: (shared, own, folder) => {
    fsOf(shared).allowRead = (fsOf(shared).allowRead ?? []).filter((dir) => !roots(true).includes(dir));
    fsOf(own).allowRead = [real(folder), real(shells(folder).dir)];
    return [shared, own];
  },
  // B: as A, the temp root still allowed for all (its denies are per folder, as now).
  B: (shared, own, folder) => {
    fsOf(shared).allowRead = (fsOf(shared).allowRead ?? []).filter((dir) => !roots(false).includes(dir));
    fsOf(own).allowRead = [real(folder)];
    return [shared, own];
  },
  // C: main's roots, and a deny per other Bot and room.
  C: (shared, own, folder) => {
    const me = real(folder);
    const more = [...allBots(), ...allRooms()].map(real).filter((dir) => dir !== me && !me.startsWith(`${dir}/`));
    fsOf(own).denyRead = [...new Set([...(fsOf(own).denyRead ?? []), ...more])];
    return [shared, own];
  },
};
const HOME = { OTHER: F.other, SEATS: F.seat };
const SEAT = { OTHER: F.other, OWNHOME: F.seatHome, SIBLING: F.sibling, ELSEWHERE: F.elsewhere };
const each = async (label, ways) => {
  ensureBotsSettings(paths, { env: server.env });
  const shared = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  say(`${label}: shared settings ${fs.statSync(settingsFile).size} bytes, allowRead ${JSON.stringify((shared.sandbox.filesystem.allowRead ?? []).map((dir) => dir.replaceAll(real(root), "<r>").replaceAll(root, "<s>")))}`);
  for (const way of ways) {
    for (const [who, folder, targets] of [["home Bot", F.own, HOME], ["group chat's Bot", F.seat, SEAT]]) {
      const [all, own] = WAYS[way](clone(shared), load(folder), folder);
      try {
        await look(`${label} ${way}, ${who}`, folder, all, own, targets);
        if (label === "small" && way !== "C") await look(`${label} ${way}, ${who}, its own file lost`, folder, all, {}, targets);
      } catch (error) {
        say(`[${label} ${way}, ${who}] NO RESULT ${error.message}`);
      }
    }
  }
};
let code = 0;
try {
  await each("small", ["main", "A", "B", "C"]);
  const shared = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  const [all, own] = WAYS.A(clone(shared), load(F.own), F.own);
  await look("small A, home Bot, started by its typed name", F.own, all, own, HOME, { typedCwd: true });
  await look("small A, home Bot, zsh", F.own, all, own, HOME, { shell: "/bin/zsh" });
  await look("small main, home Bot, zsh", F.own, shared, load(F.own), HOME, { shell: "/bin/zsh" });
  for (let i = 0; i < 297; i += 1) bot(`mba-many-${String(i).padStart(3, "0")}`);
  for (let i = 0; i < 197; i += 1) seat(`mba-room-${String(Math.floor(i / 6)).padStart(2, "0")}`, `mba-many-${String(i).padStart(3, "0")}`);
  const began = Date.now();
  ensureBotsSettings(paths, { env: server.env });
  say(`300 Bots and 200 seats: an ensure ${Date.now() - began} ms`);
  await each("300+200", ["main", "A", "B", "C"]);
} catch (error) {
  code = 1;
  say(`PROBE FAILED ${error.stack}`);
} finally {
  api.close();
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(paths.botTmpDir, { recursive: true, force: true });
}
process.exit(code);
