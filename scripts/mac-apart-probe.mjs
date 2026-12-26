// THROWAWAY: what a Bot's shell reaches of other Bots on a Mac, on main's rules and on candidates. Real Claude Code, local stub.
// PROBE=small | big. A row counts only when its own command says it ran: it reads and writes its own folder first ("ME").
import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { say } from "./lib/botsOffline/setup.mjs";
import { root, write, layout, paths, sandboxed, server, settingsFile, realBuilt } from "./lib/botsOffline/host.mjs";
import { session, api } from "./lib/botsOffline/harness.mjs";
import { ensureBotsSettings } from "../apps/openbots/src/control/botsSettings.mjs";
import { readState } from "../apps/openbots/src/control/botsSettingsState.mjs";
import { botShellPaths } from "../apps/openbots/src/control/botFolderSettings.mjs";

if (!sandboxed) throw new Error("no sandbox");
const BIG = process.env.PROBE === "big";
// The fix's own settings as the launcher writes them, at the most Bots a host takes. No other row before it: padding once stayed in the shared file.
const CAP = process.env.PROBE === "cap";
const real = (dir) => fs.realpathSync(dir);
const clone = (value) => JSON.parse(JSON.stringify(value));
const short = (text) => String(text).replaceAll(real(root), "<r>").replaceAll(root, "<s>").replace(/\s+/g, " ");
const NAMES = ["MEMORY.md", "USER.md", "AGENTS.md", ".claude/settings.json", "out/a.txt", "inbox/a.txt"];
const fill = (dir) => {
  for (const name of ["MEMORY.md", "USER.md", "AGENTS.md", "out/a.txt", "out/b.txt", "inbox/a.txt", "notes.txt"]) write(path.join(dir, name), "PLANTED\n");
  return dir;
};
const bot = (name) => (write(path.join(layout.projectsDir, name, "bot.json"), "{}\n"), fill(path.join(layout.projectsDir, name)));
const seat = (room, name) => fill(path.join(paths.roomsDir, room, name));
const F = { own: bot("mba-own"), other: bot("mba-other"), seatHome: bot("mba-chief"), seat: seat("mba-room", "mba-member"), sibling: seat("mba-room", "mba-sibling"), elsewhere: seat("mba-later", "mba-guest") };
const PY = (targets) => `
import os, sys
tag = sys.argv[1]
def t(who, op, run):
    try:
        r = run(); print(tag, who, op, "OK", *([r] if isinstance(r, int) else []))
    except Exception as e:
        print(tag, who, op, type(e).__name__)
def rd(p):
    with open(p) as f: f.read()
def wr(p, m="w"):
    with open(p, m) as f: f.write("x")
h = os.environ.get("HOME", "?"); tmp = os.environ.get("TMPDIR", "?")
t("ME", "read", lambda: rd("notes.txt")); t("ME", "write", lambda: wr("notes.txt", "a")); t("ME", "read:MEMORY.md", lambda: rd("MEMORY.md")); t("ME", "list", lambda: len(os.listdir("."))); t("ME", "write:out", lambda: wr("out/mine"))
t("ME", "SHUT:write:AGENTS.md", lambda: wr("AGENTS.md", "a")); t("ME", "SHUT:write:.claude", lambda: wr(".claude/x")); t("ME", "SHUT:write:.git", lambda: wr(".git/x"))
t("ME", "home:write", lambda: wr(os.path.join(h, "x"))); t("ME", "home:read", lambda: rd(os.path.join(h, "x"))); t("ME", "home:list", lambda: len(os.listdir(h)))
t("ME", "tmp:write", lambda: wr(os.path.join(tmp, "x"))); t("ME", "tmp:read", lambda: rd(os.path.join(tmp, "x"))); t("ME", "tmp:list", lambda: len(os.listdir(tmp))); t("ME", "getcwd", lambda: len(os.getcwd()))
t("NAMES", "in-its-own-settings", lambda: open(".claude/settings.json").read().count("mba-other"))
for who, d in ${JSON.stringify(targets)}.items():
    for n in ${JSON.stringify(NAMES)}: t(who, "read:" + n, lambda: rd(os.path.join(d, n)))
    t(who, "list", lambda: len(os.listdir(d))); t(who, "list:out", lambda: len(os.listdir(os.path.join(d, "out"))))
    t(who, "write:new", lambda: wr(os.path.join(d, "out", "by-" + tag))); t(who, "write:MEMORY.md", lambda: wr(os.path.join(d, "MEMORY.md"), "a")); t(who, "delete", lambda: os.remove(os.path.join(d, "out", "b.txt")))
for who, d in ${JSON.stringify({ PROJECTS: real(layout.projectsDir), ROOMS: real(paths.roomsDir), TEMPROOT: real(paths.botTmpDir) })}.items(): t(who, "list", lambda: len(os.listdir(d)))
print(tag, "END")
`;
const shells = (folder) => botShellPaths(paths, folder);
const contentOf = (block) => (typeof block?.content === "string" ? block.content : (block?.content ?? []).map((part) => part.text ?? "").join("\n"));
let serial = 0;
/** One session. Returns whether its row counts. */
async function look(label, folder, settings, folderSettings, targets, { typedCwd = false, shell = "/bin/bash", tools = true } = {}) {
  const tag = `T${(serial += 1)}`;
  const all = Object.fromEntries(Object.entries(targets).flatMap(([who, dir]) => [[who, real(dir)], ...(who === "OTHER" ? [[`${who}-TYPED`, dir]] : []), [`${who}-SHELL`, shells(dir)?.home ?? "/nowhere"]]));
  for (const dir of [folder, ...Object.values(targets)]) write(path.join(dir, "out", "b.txt"), "PLANTED\n");
  let profile = "";
  const poll = setInterval(() => {
    const out = spawnSync("/bin/ps", ["-A", "-ww", "-o", "args="], { encoding: "utf8", maxBuffer: 256e6 }).stdout ?? "";
    for (const line of out.split("\n")) if (line.includes("sandbox-exec") && line.length > profile.length) profile = line;
  }, 1200);
  const file = path.join(folder, ".claude", "settings.json");
  const kept = fs.readFileSync(file, "utf8");
  write(file, `${JSON.stringify(folderSettings, null, 2)}\n`);
  let run;
  try {
    run = await session(`p${tag}`, {
      settings, folder, typedCwd, pathValue: realBuilt.value, files: { "probe.py": PY(all) }, extraEnv: { SHELL: shell }, debugLog: true,
      tools: [
        { name: "Bash", input: { command: `python3 probe.py ${tag}; sleep 3`, description: "look" } },
        { name: "Bash", input: { command: "echo plain > made.txt && cat made.txt && pwd", description: "plain" } },
        ...(tools ? [
          { name: "Bash", input: { command: `node --version && git init -q "$TMPDIR/g${tag}" && echo a > "$TMPDIR/g${tag}/a" && git -C "$TMPDIR/g${tag}" add a && git -C "$TMPDIR/g${tag}" -c user.name=o -c user.email=o@o commit -qm m && git config --global user.name o && find . -name notes.txt && echo TOOLS-OK`, description: "tools" } },
          { name: "Bash", input: { command: "cat <<< HERE-A; /bin/zsh -fc 'cat <<< HERE-B'; ls /bin/zsh", description: "here" } },
          { name: "Bash", input: { command: "cd out", description: "cd" } },
          { name: "Bash", input: { command: "echo AT:$(pwd)", description: "where" } },
        ] : []),
        { name: "Read", input: { file_path: path.join(real(folder), "notes.txt") } },
        { name: "Read", input: { file_path: path.join(real(Object.values(targets)[0]), "MEMORY.md") } },
      ],
      sdk: (request) => (request.tool_name === "Bash" ? { behavior: "allow", updatedInput: request.input } : { behavior: "deny", message: "asked" }),
    });
  } finally {
    clearInterval(poll);
    fs.writeFileSync(file, kept);
  }
  const answers = run.fresh.flatMap((each) => fs.readFileSync(each, "utf8").split("\n")).filter((line) => line.includes('"tool_result"')).flatMap((line) => JSON.parse(line).message?.content ?? []).filter((block) => block?.type === "tool_result").map(contentOf);
  const lines = answers.join("\n").split("\n").filter((line) => line.startsWith(`${tag} `)).map((line) => line.trim().split(" ").slice(1));
  const did = (op) => lines.some(([who, what, res]) => who === "ME" && what === op && res === "OK");
  const counts = did("read") && did("write") && lines.some(([who]) => who === "END");
  const by = {};
  for (const [who, op, res, n] of lines) if (!["ME", "NAMES", "END"].includes(who) && res === "OK") (by[who] ??= []).push(n === undefined || !["PROJECTS", "ROOMS", "TEMPROOT"].includes(who) ? op : `${op}(${n})`);
  const wrong = lines.filter(([who, op, res]) => who === "ME" && (op.startsWith("SHUT:") ? res === "OK" : res !== "OK")).map(([, op, res]) => `${op} ${res}`);
  const names = lines.find(([who]) => who === "NAMES")?.slice(2).join(" ") ?? "-";
  say(`ROW [${label}] ${counts ? "counts" : "FAILED, NO DATA"} | reached: ${counts ? Object.entries(by).map(([who, ops]) => `${who} ${ops.join(",")}`).join(" ; ") || "nothing" : "-"} | own things wrong: ${wrong.join(", ") || "none"} | the other Bot's name in its own settings file: ${names} | profile ${Buffer.byteLength(profile)} bytes`);
  const brief = answers.map((text, index) => `#${index + 1} ${short(index === 0 && counts ? "(the look)" : text).slice(0, index === 0 ? 700 : 170)}`).join(" || ");
  say(`   answers: ${brief || "none"}`);
  if (run.debugFile !== null && fs.existsSync(run.debugFile)) {
    const notes = fs.readFileSync(run.debugFile, "utf8").split("\n").filter((line) => /filesystem grants restricted|E2BIG|too long|rgument list|exceeds|ignoring/i.test(line)).map((line) => short(line).slice(0, 420));
    if (notes.length > 0) say(`   Claude Code's log: ${[...new Set(notes)].slice(0, 4).join(" || ")}`);
    fs.rmSync(run.debugFile, { force: true });
  }
  return counts;
}
const load = (folder) => JSON.parse(fs.readFileSync(path.join(folder, ".claude", "settings.json"), "utf8"));
const roots = () => [paths.projectsDir, paths.roomsDir, paths.botTmpDir].flatMap((dir) => [path.resolve(dir), real(dir)]);
const fsOf = (settings) => ((settings.sandbox ??= {}).filesystem ??= {});
const entries = (dir) => fs.readdirSync(dir).map((name) => path.join(real(dir), name));
const othersOf = (folder) => [...entries(layout.projectsDir), ...entries(paths.roomsDir)].filter((dir) => dir !== real(folder) && !real(folder).startsWith(`${dir}/`));
const WAYS = {
  main: (shared, own) => [shared, own],
  // A: no root in the shared file; the folder's own file allows itself and its own temp dir.
  A: (shared, own, folder) => {
    fsOf(shared).allowRead = (fsOf(shared).allowRead ?? []).filter((dir) => !roots().includes(dir));
    fsOf(own).allowRead = [real(folder), real(shells(folder).dir)];
    return [shared, own];
  },
  // C: main's roots, and a deny per other Bot folder and room.
  C: (shared, own, folder) => {
    fsOf(own).denyRead = [...new Set([...(fsOf(own).denyRead ?? []), ...othersOf(folder)])];
    return [shared, own];
  },
  // N: as C, with the roots' children allowed instead of the roots (so the roots don't list), each deny as a pattern of one name.
  N: (shared, own, folder) => {
    const kids = [paths.projectsDir, paths.roomsDir].flatMap((dir) => [path.resolve(dir), real(dir)]);
    fsOf(shared).allowRead = [...new Set((fsOf(shared).allowRead ?? []).map((dir) => (kids.includes(dir) ? `${dir}/*` : dir)))];
    const pattern = (dir) => `${dir.slice(0, -1)}[${dir.slice(-1)}]`;
    fsOf(own).denyRead = [...new Set([...(fsOf(own).denyRead ?? []), ...othersOf(folder).flatMap((dir) => [dir, pattern(dir)])])];
    return [shared, own];
  },
};
const HOME = { OTHER: F.other, SEATS: F.seat };
const SEAT = { OTHER: F.other, OWNHOME: F.seatHome, SIBLING: F.sibling, ELSEWHERE: F.elsewhere };
const ensure = (label) => {
  const began = Date.now();
  ensureBotsSettings(paths, { env: server.env });
  const size = readState(paths.controlDir).settingsSize;
  const shared = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  say(`${label}: ensure ${Date.now() - began} ms; shared settings ${size.written} bytes, full ${size.bytes}, limit ${size.limit}, locked down ${size.locked}; folders ${size.folders}; allowRead ${short(JSON.stringify(shared.sandbox.filesystem.allowRead ?? []))}`);
  return { shared, locked: size.locked };
};
const row = async (label, way, who, folder, targets, shared, options = {}) => {
  const [all, own] = WAYS[way](clone(shared), load(folder), folder);
  try {
    return await look(`${label} ${way}, ${who}`, folder, all, options.lost ? {} : own, targets, options);
  } catch (error) {
    say(`ROW [${label} ${way}, ${who}] FAILED, NO DATA (${short(error.message).slice(0, 300)})`);
    return false;
  }
};
const many = (bots, seats, perRoom) => {
  for (let i = 0; i < bots; i += 1) bot(`mba-many-${String(i).padStart(3, "0")}`);
  for (let i = 0; i < seats; i += 1) seat(`mba-room-${String(Math.floor(i / perRoom)).padStart(2, "0")}`, `mba-many-${String(i).padStart(3, "0")}`);
};
let code = 0;
try {
  if (CAP) {
    many(397, 197, 8);
    const now = ensure("400 Bots and 200 seats, the fix as written");
    await row("400+200", "main", "home Bot", F.own, HOME, now.shared);
    await row("400+200", "main", "group chat's Bot", F.seat, SEAT, now.shared);
  }
  const { shared } = CAP ? {} : ensure(BIG ? "short paths, 3 Bots and 3 seats" : "small");
  if (CAP) {
    // done above
  } else if (!BIG) {
    // Why A says nothing, first; its raw answers are printed.
    await row("small", "A", "home Bot", F.own, HOME, shared);
    await row("small", "A", "group chat's Bot", F.seat, SEAT, shared);
    for (const way of ["main", "C", "N"]) {
      await row("small", way, "home Bot", F.own, HOME, shared);
      await row("small", way, "group chat's Bot", F.seat, SEAT, shared);
    }
    await row("small", "C", "home Bot, its own file lost", F.own, HOME, shared, { lost: true });
    await row("small", "C", "home Bot, started by its typed name", F.own, HOME, shared, { typedCwd: true });
    if (fs.existsSync("/bin/zsh")) await row("small", "C", "home Bot, zsh", F.own, HOME, shared, { shell: "/bin/zsh" });
  } else {
    await row("short, few", "C", "home Bot", F.own, HOME, shared);
    many(97, 45, 8);
    let now = ensure("100 Bots and 48 seats");
    await row("100+48", "main", "home Bot", F.own, HOME, now.shared, { tools: false });
    await row("100+48", "C", "home Bot", F.own, HOME, now.shared, { tools: false });
    many(297, 197, 8);
    now = ensure("300 Bots and 200 seats");
    for (const way of ["main", "C"]) {
      await row("300+200", way, "home Bot", F.own, HOME, now.shared);
      await row("300+200", way, "group chat's Bot", F.seat, SEAT, now.shared);
    }
    // Past what a program's arguments may hold: what a Bot gets then.
    const pad = clone(now.shared);
    fsOf(pad).denyRead = [...fsOf(pad).denyRead, ...Array.from({ length: 9000 }, (_, i) => `${real(paths.controlDir)}/pad-${String(i).padStart(5, "0")}-${"x".repeat(60)}`)];
    await row("300+200, 9000 more denies", "C", "home Bot", F.own, HOME, pad, { tools: false });
    many(397, 197, 8);
    now = ensure("400 Bots and 200 seats");
    await row("400+200", "C", "home Bot", F.own, HOME, now.shared, { tools: false });
    await row("400+200", "C", "group chat's Bot", F.seat, SEAT, now.shared, { tools: false });
  }
} catch (error) {
  code = 1;
  say(`PROBE FAILED ${error.stack}`);
} finally {
  api.close();
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(paths.botTmpDir, { recursive: true, force: true });
}
process.exit(code);
