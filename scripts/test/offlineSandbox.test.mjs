import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";

import { botsPath, checkRootToolsDir, ROOT_TOOLS_DIR, TOOLS_MANIFEST } from "../../apps/openbots/src/control/sandbox.mjs";
import { claudeOwnReadDenies, inOrAt, listenerHosts, offlineSandboxTools, parsePortRange, portPicker, refusesNestedSkills, sandboxKind, sandboxRefusal, summaryLine } from "../lib/offlineSandbox.mjs";

// verify:bots-offline's Linux tools: the launcher's own checks, on folders this test makes (never
// this host's ROOT_TOOLS_DIR). This user stands in for root, as in the launcher's sandboxAppArmor test.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "offline-tools-"));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");
const pins = { x64: { tools: { bwrap: { sha256: sha256("bwrap stand-in\n") }, socat: { sha256: sha256("socat stand-in\n") } } } };
const folder = (name, files) => {
  const dir = path.join(scratch, name);
  fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
  for (const [binary, text] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, binary), text);
    fs.chmodSync(path.join(dir, binary), 0o755);
  }
  return dir;
};
const rootFolder = folder("root-good", { bwrap: "bwrap stand-in\n", socat: "socat stand-in\n" });
const rootTools = (dir, extra = {}) => ({ dir, owner: "user", arch: "x64", pins, ...extra });
const userTools = (() => {
  const bin = folder("state/tools/bin", { bwrap: "own bwrap\n", socat: "own socat\n" });
  fs.writeFileSync(path.join(path.dirname(bin), TOOLS_MANIFEST), JSON.stringify({ bin: { bwrap: { sha256: sha256("own bwrap\n"), version: "bubblewrap 0.13.1" }, socat: { sha256: sha256("own socat\n") } } }));
  return bin;
})();
const absent = path.join(scratch, "absent");

test("verify:bots-offline runs its sandboxed checks with the AppArmor step's folder alone (stock Ubuntu)", () => {
  const found = offlineSandboxTools(absent, { rootTools: rootTools(rootFolder) });
  assert.deepEqual({ ...found, rootTools: undefined }, { toolsBin: null, rootDir: rootFolder, available: true, problems: [], rootTools: undefined });
  // What it accepts is what the launcher's check accepts, and that folder is first on the PATH the checks run with.
  assert.equal(found.rootDir, checkRootToolsDir(rootFolder, found.rootTools).dir);
  const built = botsPath({ env: { PATH: "/nonexistent" }, toolsBin: absent, nodeBin: null, systemDirs: [], rootTools: found.rootTools, installDirs: [] });
  assert.deepEqual(built.entries[0], { dir: rootFolder, kind: "system" });
});

test("verify:bots-offline refuses a root folder the launcher refuses, and says why", () => {
  // Each is one of checkRootToolsDir's comparisons: the run takes nothing the launcher would not put on the Bots' PATH.
  const cases = [
    ["another release's bwrap", folder("root-old", { bwrap: "an older bwrap\n", socat: "socat stand-in\n" }), {}, /is not this release's pinned bwrap/],
    ["no socat", folder("root-half", { bwrap: "bwrap stand-in\n" }), {}, /no socat in/],
    ["no pins for this computer", rootFolder, { arch: "riscv64" }, /no pinned sandbox tools for riscv64/],
    ["not root's (the real rule)", rootFolder, { owner: "root" }, process.getuid?.() === 0 ? null : /not root|owned by/],
  ];
  const open = folder("root-open", { bwrap: "bwrap stand-in\n", socat: "socat stand-in\n" });
  fs.chmodSync(open, 0o775);
  cases.push(["a folder others can write", open, {}, /writable by group or others/]);
  for (const [why, dir, extra, words] of cases) {
    if (words === null) continue;
    const found = offlineSandboxTools(absent, { rootTools: rootTools(dir, extra) });
    assert.equal(found.available, false, why);
    assert.equal(found.rootDir, null, why);
    assert.match(found.problems.join("; "), words, why);
  }
});

test("verify:bots-offline still takes the launcher's tools dir, and only by the launcher's check", () => {
  assert.deepEqual({ ...offlineSandboxTools(userTools, { rootTools: rootTools(absent) }), rootTools: undefined }, { toolsBin: userTools, rootDir: null, available: true, problems: [], rootTools: undefined });
  const swapped = folder("swapped/tools/bin", { bwrap: "a swapped bwrap\n" });
  fs.writeFileSync(path.join(path.dirname(swapped), TOOLS_MANIFEST), JSON.stringify({ bin: { bwrap: { sha256: sha256("own bwrap\n"), version: "bubblewrap 0.13.1" } } }));
  const refused = offlineSandboxTools(swapped, { rootTools: rootTools(absent) });
  assert.equal(refused.available, false);
  assert.match(refused.problems.join(), /bwrap sha256 .* is not /);
  // Both: both kept (botsPath puts the root folder first).
  const both = offlineSandboxTools(userTools, { rootTools: rootTools(rootFolder) });
  assert.deepEqual([both.rootDir, both.toolsBin, both.available], [rootFolder, userTools, true]);
  // Neither: no sandbox, nothing to say about folders that are not there.
  assert.deepEqual({ ...offlineSandboxTools(absent, { rootTools: rootTools(absent) }), rootTools: undefined }, { toolsBin: null, rootDir: null, available: false, problems: [], rootTools: undefined });
  assert.equal(offlineSandboxTools(absent, { rootTools: null }).rootDir, null, "rootTools null: the folder is not looked at");
  // By default the folder the AppArmor step makes, the same one botsPath reads.
  assert.equal(offlineSandboxTools(absent).rootTools.dir, ROOT_TOOLS_DIR);
});

test("Linux keeps what verify:bots-offline used before it knew about macOS", () => {
  assert.equal(sandboxKind("linux"), "bwrap");
  // (w)'s python writes: bubblewrap's words only (the same regex as before).
  assert.equal(String(sandboxRefusal("linux")), String(/Read-only file system|Permission denied/));
  assert.equal(sandboxRefusal("linux").test("PermissionError: [Errno 1] Operation not permitted: 'AGENTS.md'"), false);
  // (n)'s listener: loopback only, plus 127.0.0.2 for the proxy check's control. Never every address ("::", "0.0.0.0"): that is an
  // open port on the network for as long as a run lasts.
  assert.deepEqual(listenerHosts("linux"), ["127.0.0.1", "::1", "127.0.0.2"]);
  assert.equal(listenerHosts("linux").every((host) => host === "::1" || host.startsWith("127.")), true);
  // No --ports: every listener on a port of the system's choice.
  const next = portPicker(parsePortRange(undefined));
  assert.equal(next(), 0);
  assert.equal(next(), 0);
});

test("macOS: Seatbelt's refusal, loopback-only listener", () => {
  assert.equal(sandboxKind("darwin"), "seatbelt");
  const refused = sandboxRefusal("darwin");
  assert.equal(refused.test("PermissionError: [Errno 1] Operation not permitted: 'AGENTS.md'"), true);
  assert.equal(refused.test("OSError: [Errno 30] Read-only file system"), true);
  assert.equal(refused.test("wrote 2 bytes"), false);
  assert.deepEqual(listenerHosts("darwin"), ["127.0.0.1", "::1"]);
  assert.equal(listenerHosts("darwin").some((host) => host === "::" || host === "0.0.0.0"), false);
  assert.equal(sandboxKind("win32"), null);
});

test("--ports hands out its range in order and refuses past its end", () => {
  const next = portPicker(parsePortRange("5940-5942"));
  assert.deepEqual([next(), next(), next()], [5940, 5941, 5942]);
  assert.throws(() => next(), /no port left/);
  for (const bad of ["5940", "5942-5940", "80-90", "5940-70000", "a-b"]) assert.throws(() => parsePortRange(bad), /--ports takes/);
});

test("the summary counts ran, passed, failed, not applicable and skipped, and starts as before", () => {
  const line = summaryLine({ ran: 90, failed: 3, notApplicable: 4, skipped: 1, calls: 202 });
  assert.match(line, /^87\/90 checks passed /);
  assert.match(line, /ran 90: 87 passed, 3 failed; not applicable 4; skipped 1/);
  assert.match(line, /only the local stub API was called \(202 requests, no model\)$/);
});

test("Claude's own refusal of skills below its start folder is read from its debug log, and nothing else is", () => {
  // As Claude 2.1.335 and 2.1.346 write it (verify:bots-offline --keep, debug-nested-control.log).
  const line =
    "2026-12-13T21:19:07.176Z [DEBUG] [skills] Skills in .claude/skills folders below the folder Claude Code started in or was moved to with /cd will not load until Claude Code restarts, even if the Bash sandbox is turned off, because sandboxed commands can write to those folders. To use such a skill, start Claude Code in its folder or /cd there.";
  assert.equal(refusesNestedSkills(`a\n${line}\nb`), true);
  assert.equal(refusesNestedSkills("2026-12-13T21:19:06.826Z [DEBUG] Sending 12 skills via attachment (initial)"), false);
  // Without the [skills] tag, or saying they DO load, it is not that refusal.
  assert.equal(refusesNestedSkills(line.replace("[skills] ", "")), false);
  assert.equal(refusesNestedSkills(line.replace("will not load", "will load")), false);
  assert.equal(refusesNestedSkills(""), false);
  assert.equal(refusesNestedSkills(undefined), false);
});

test("the sandbox's own read denies: the paths its debug names that the session's settings do not deny", () => {
  // Excerpts of SRT_DEBUG output from Claude 2.1.346 (verify:bots-offline (r) control), one line per message.
  const output = [
    "[SandboxDebug] [Sandbox Linux] Skipping read deny already hidden by a denyRead tmpfs: /s/real/home/state/home/.azure",
    "[SandboxDebug] [Sandbox Linux] Skipping read deny already hidden by a denyRead tmpfs: /s/real/home/state/home/.config/gcloud/",
    "[SandboxDebug] [Sandbox Linux] Read deny path mounts nothing this wrap can place (absent, or uninspectable, or a link to '/' with nothing but '/' holding it): /s/link-home/.executor",
    "[SandboxDebug] [Sandbox Linux] Skipping read deny already hidden by a denyRead tmpfs: /s/real/home/state/claude-bots",
    "[SandboxDebug] [Sandbox Linux] Mounted /dev/null at /s/real/home/state/projects/x/AGENTS.md",
    "[SandboxDebug] [Sandbox Linux] Processing write path: /s/real/home/state/projects/x",
  ].join(" ");
  const settings = { sandbox: { filesystem: { denyRead: ["/s/real/home/state/claude-bots/", "/s/link-home/.executor"] } } };
  assert.deepEqual(claudeOwnReadDenies(output, settings), ["/s/real/home/state/home/.azure", "/s/real/home/state/home/.config/gcloud"]);
  // With those two in the settings too, nothing is the sandbox's own.
  const all = { sandbox: { filesystem: { denyRead: [...settings.sandbox.filesystem.denyRead, "/s/real/home/state/home/.azure", "/s/real/home/state/home/.config/gcloud"] } } };
  assert.deepEqual(claudeOwnReadDenies(output, all), []);
  // A mount or write line is no read deny; no debug output, none.
  assert.deepEqual(claudeOwnReadDenies("", settings), []);
  assert.deepEqual(claudeOwnReadDenies("[SandboxDebug] [Sandbox Linux] Mounted /dev/null at /s/a", {}), []);
  assert.equal(inOrAt("/s/real/home/state/home/.azure/msal_token_cache.json", "/s/real/home/state/home/.azure"), true);
  assert.equal(inOrAt("/s/real/home/state/home/.azure", "/s/real/home/state/home/.azure"), true);
  assert.equal(inOrAt("/s/real/home/state/home/.azurex/f", "/s/real/home/state/home/.azure"), false);
});
