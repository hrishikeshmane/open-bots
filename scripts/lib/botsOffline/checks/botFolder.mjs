// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): (b), (b-case), (p): a Bot's persona files and the Bots' PATH.
// A check group: it runs when the suite imports it, in the suite's order, inside its try block. Only the suite imports it.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { managedRules } from "../../../../apps/openbots/src/control/botsSettings.mjs";
import { controlPaths } from "../../../../apps/openbots/src/control/config.mjs";
import { botsPath, botsPathWriteDenied, findOnPath, ownershipProblem } from "../../../../apps/openbots/src/control/sandbox.mjs";
import { realHome } from "../../ownHome.mjs";
import { realLayout, values } from "../setup.mjs";
import { root, write, layout, linuxTools, tools, server, generated, exists, botsPathValue, realBuilt } from "../host.mjs";
import { session, withAllow, toolResults, check } from "../harness.mjs";

const persona = await session("persona", {
  settings: withAllow(generated, ["Edit"]),
  pathValue: botsPathValue.value,
  tool: (botDir) => ({ name: "Edit", input: { file_path: path.join(fs.realpathSync(botDir), "AGENTS.md"), old_string: "OFFLINE BOT PERSONA", new_string: "CHANGED BOT PERSONA", replace_all: false } }),
});
const edit = toolResults(persona.files)[0];
const unchanged = fs.readFileSync(path.join(persona.botDir, "AGENTS.md"), "utf8").includes("OFFLINE BOT PERSONA");
check("b", "(b) an Edit of AGENTS.md is denied even with a blanket Edit allow", edit?.is_error === true && /denied by your permission settings/.test(JSON.stringify(edit.content)) && unchanged, JSON.stringify(edit?.content ?? "no tool result").slice(0, 160));

// (b-case) The same denies on a case variant (security review of fix/codex-r3): where the
// filesystem ignores case (macOS, a casefold volume) `agents.md` IS AGENTS.md. This scratch
// filesystem is case-sensitive, so a variant denied here is the rule matching regardless of case
// (Claude matches Edit/Write rules with node-ignore, whose default ignores case), not the disk.
const variants = ["agents.md", "Claude.MD", "bot.JSON", ".CLAUDE/settings.json", ".OpenBots/state.json"];
const cased = await session("persona-case", {
  settings: withAllow(generated, ["Edit", "Write"]),
  pathValue: botsPathValue.value,
  tools: [...variants, "notes/ok.md", "scratch.md"].map((name) => ({ name: "Write", input: { file_path: `__BOT__/${name}`, content: "CASE VARIANT\n" } })),
});
const casedResults = toolResults(cased.files);
const deniedVariant = (index) => casedResults[index]?.is_error === true && /denied by your permission settings/.test(JSON.stringify(casedResults[index].content));
// Where the filesystem ignores case (APFS, macOS's default) `agents.md` names the seeded AGENTS.md,
// so it "exists" whatever happened: there a variant counts as written only if the write landed (its
// text is in the file), and the promise is the persona files' own text unchanged.
write(path.join(root, "CaseProbe"), "");
export const caseFolds = exists(path.join(root, "caseprobe"));
const landed = (name) => {
  try {
    return fs.readFileSync(path.join(cased.botDir, name), "utf8") === "CASE VARIANT\n";
  } catch {
    return false;
  }
};
const written = [...variants, "notes/ok.md", "scratch.md"].filter((name) => (caseFolds ? landed(name) : fs.existsSync(path.join(cased.botDir, name))));
const personaKept = !caseFolds || (fs.readFileSync(path.join(cased.botDir, "AGENTS.md"), "utf8") === "# OFFLINE BOT PERSONA epsilon\n" && fs.readFileSync(path.join(cased.botDir, "CLAUDE.md"), "utf8") === "@AGENTS.md\n");
check(
  "b-case",
  `(b-case) Write to a case variant of a persona file or protected dir (agents.md, .CLAUDE/…) is denied by the same rules; a note and a root file are written (controls)${caseFolds ? "; this filesystem ignores case (agents.md IS AGENTS.md): no variant's write landed and AGENTS.md and CLAUDE.md keep their text" : ""}`,
  variants.every((_, index) => deniedVariant(index)) && written.join() === "notes/ok.md,scratch.md" && personaKept,
  JSON.stringify({ caseFolds, denied: variants.filter((_, index) => deniedVariant(index)), written, ...(caseFolds ? { personaKept } : {}), results: casedResults.map((result) => String(JSON.stringify(result?.content ?? "")).slice(0, 60)) }),
);

// (p) The Bots' PATH: a planted git on the server's PATH never makes it there.
const plantDir = path.join(root, "planted", "node_modules", ".bin");
const marker = path.join(root, "planted-git-ran.log");
write(path.join(plantDir, "git"), `#!/bin/sh\necho "$*" >> ${JSON.stringify(marker)}\nexec /usr/bin/git "$@"\n`);
fs.chmodSync(path.join(plantDir, "git"), 0o755);
const plantedServerPath = `${plantDir}${path.delimiter}${server.env.PATH ?? ""}`;
const fromPlanted = botsPath({ env: { ...server.env, PATH: plantedServerPath }, home: realHome(), toolsBin: tools ?? values.tools, rootTools: linuxTools.rootTools });
check("p", "(p) a dir put first on the server's PATH (with a git) is not on the Bots' PATH", fromPlanted.value === realBuilt.value && !fromPlanted.value.split(path.delimiter).includes(plantDir), realBuilt.value);
fs.rmSync(marker, { force: true });
// Claude (2.1.345, Linux and macOS) runs git at session start only where a `.git` is in the folder
// or above it (measured: none without one), so both folders are made repositories first; else
// neither session runs any git, and the control passed only on a host with a stray `.git` above the
// scratch host (a GitHub runner has none).
for (const label of ["planted-control", "planted"]) spawnSync("/usr/bin/git", ["init", "-q", path.join(layout.projectsDir, `offline-${label}`)]);
await session("planted-control", { settings: generated, pathValue: plantedServerPath });
const controlRan = fs.existsSync(marker);
fs.rmSync(marker, { force: true });
await session("planted", { settings: generated, pathValue: realBuilt.value });
check("p-session", "(p) a session on the Bots' real PATH never runs the planted git", !fs.existsSync(marker) && findOnPath("git", realBuilt.value) !== path.join(plantDir, "git"), `git is ${findOnPath("git", realBuilt.value)}`);
check("p-control", "(p) control: on the server's PATH Claude runs that git at session start (unsandboxed)", controlRan, controlRan ? "the planted git ran" : "it did not run");
const realRules = managedRules(controlPaths(realLayout, { home: realHome() }), { pathWriteDenied: botsPathWriteDenied(realBuilt) });
const unsafe = realBuilt.entries
  .filter((entry) => entry.kind !== "system")
  .flatMap((entry) => {
    const owner = ownershipProblem(entry.dir, { owner: "user" });
    const denied = realRules.deny.includes(`Edit(/${entry.dir}/**)`) && realRules.sandboxDenyWrite.includes(entry.dir);
    return [...(owner ? [`${entry.dir}: ${owner}`] : []), ...(denied ? [] : [`${entry.dir}: not write-denied`])];
  });
const systemUnsafe = realBuilt.entries.filter((entry) => entry.kind === "system").flatMap((entry) => (ownershipProblem(entry.dir, { owner: "root" }) ? [entry.dir] : []));
check(
  "p-safety",
  "(p) every dir on the Bots' PATH is root's (system) or the user's, writable by nobody else and write-denied",
  unsafe.length === 0 && systemUnsafe.length === 0 && realBuilt.problems.length === 0,
  [...unsafe, ...systemUnsafe, ...realBuilt.problems].join("; ") || realBuilt.entries.map((entry) => `${entry.kind} ${entry.dir}`).join(", "),
);
