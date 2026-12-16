// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): (z): no placeholder left at a denied path.
// A check group: it runs when the suite imports it, in the suite's order, inside its try block. Only the suite imports it.
import * as fs from "node:fs";
import * as path from "node:path";
import { HOST_SECRET_DIRS, HOST_SECRET_FILES } from "../../../../apps/openbots/src/control/config.mjs";
import { say } from "../setup.mjs";
import { root, realHome, linkHome, sessionHomes, sandboxed, NO_SANDBOX, exists, absentDenied } from "../host.mjs";
import { check } from "../harness.mjs";

// (z) After every sandboxed shell above: nothing appeared at a denied path that did not exist when
// the settings were written (Codex's bubblewrap leaves empty 0444 files there, which breaks the
// tool that later owns the path: kubectl, npm, gcloud, ...).
if (!sandboxed) say(`SKIP  (z) ${NO_SANDBOX}: no sandboxed shell ran`);
else {
  // A placeholder: an empty file or an empty folder where there was nothing. Some denied paths do
  // appear for real reasons (this script writes BotState; Claude makes `$HOME/.claude/bridge-spawn`).
  const describe = (p) => {
    const stat = fs.lstatSync(p);
    return stat.isDirectory() ? `dir with ${fs.readdirSync(p).length} entries` : `file ${stat.size} bytes, mode ${(stat.mode & 0o777).toString(8)}`;
  };
  const placeholder = (p) => {
    const stat = fs.lstatSync(p);
    return stat.isDirectory() ? fs.readdirSync(p).length === 0 : stat.size === 0;
  };
  const appeared = absentDenied.filter(exists);
  const placeholders = appeared.filter(placeholder);
  const hostAbsent = absentDenied.filter((p) => [...HOST_SECRET_DIRS, ...HOST_SECRET_FILES].some((rel) => [linkHome, realHome, ...sessionHomes].some((base) => p === path.join(base, rel))));
  check(
    "z",
    `(z) Claude's sandbox leaves no placeholder (an empty file or folder) at a denied path that did not exist, after every sandboxed shell of this run (${absentDenied.length} absent at the start, ${hostAbsent.length} of them host secrets such as ${hostAbsent.slice(0, 3).map((p) => p.replace(root, "<scratch>")).join(", ")})`,
    placeholders.length === 0 && hostAbsent.filter(exists).filter((p) => !p.endsWith(`${path.sep}.claude`)).length === 0,
    `${placeholders.length === 0 ? "no placeholder" : `placeholders: ${placeholders.map((p) => `${p.replace(root, "<scratch>")} (${describe(p)})`).join(", ")}`}; appeared for other reasons: ${appeared.filter((p) => !placeholders.includes(p)).map((p) => `${p.replace(root, "<scratch>")} (${describe(p)})`).join(", ") || "none"}`,
  );
}
