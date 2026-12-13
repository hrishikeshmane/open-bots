import assert from "node:assert/strict";
import { test } from "node:test";

import { claudeOwnReadDenies, inOrAt, listenerHosts, parsePortRange, portPicker, refusesNestedSkills, sandboxKind, sandboxRefusal, summaryLine } from "../lib/offlineSandbox.mjs";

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
