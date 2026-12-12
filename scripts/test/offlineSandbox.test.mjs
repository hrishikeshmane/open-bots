import assert from "node:assert/strict";
import { test } from "node:test";

import { listenerHosts, parsePortRange, portPicker, sandboxKind, sandboxRefusal, summaryLine } from "../lib/offlineSandbox.mjs";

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
