#!/usr/bin/env node
// Checks that QA browser runs leave no dbus-daemon behind (see dbus-reaper.mjs):
//
//   1. the reaper, on simulated leaks: a dbus-daemon started with a launch's environment is
//      stopped; one without the marker, or older than the launch, is left alone;
//   2. three real `browser.mjs` runs (headless Chrome, open and close): afterwards no new
//      dbus-daemon of ours carries a QA browser marker.
//
//   node scripts/qa/browser-dbus-check.mjs
//
// Only touches daemons it started itself or that carry a QA browser marker. Exit 1 on a leak.
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { chromeEnv, dbusDaemons, MARKER_VAR, reapLaunchDaemons } from "./dbus-reaper.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const failures = [];
const check = (name, ok, detail = "") => {
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}\n`);
  if (!ok) failures.push(name);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

if (process.platform !== "linux") {
  process.stdout.write("skipped: dbus-daemon leaks are a Linux concern\n");
  process.exit(0);
}

// ---- 1. the reaper on simulated leaks --------------------------------------------------------

/** Starts a session dbus-daemon the way dbus-launch does (it forks and prints its pid). */
function startDaemon(env) {
  const result = spawnSync("dbus-daemon", ["--session", "--fork", "--print-pid", "1", "--nopidfile"], { env, encoding: "utf8" });
  const pid = Number(result.stdout.trim().split("\n")[0]);
  return result.status === 0 && Number.isInteger(pid) && pid > 0 ? pid : null;
}

const hasDaemon = spawnSync("dbus-daemon", ["--version"], { encoding: "utf8" }).status === 0;
if (!hasDaemon) {
  process.stdout.write("skip the reaper self-test: no dbus-daemon binary\n");
} else {
  const marker = randomUUID();
  const launchedAt = Date.now();
  const leaked = startDaemon(chromeEnv(marker));
  const unrelated = startDaemon({ ...process.env, [MARKER_VAR]: "" });
  await sleep(200);
  check("a simulated leak is found with its launch's marker", leaked !== null && dbusDaemons().some((daemon) => daemon.pid === leaked && daemon.marker === marker));
  check("a launch that started after the daemon leaves it alone", reapLaunchDaemons(marker, Date.now() + 60_000).length === 0 && leaked !== null && alive(leaked));
  const reaped = reapLaunchDaemons(marker, launchedAt);
  await sleep(300);
  check("the reaper stops it", leaked !== null && reaped.includes(leaked) && !alive(leaked), `reaped ${reaped.join(", ") || "none"}`);
  check("and leaves a daemon without the marker alone", unrelated !== null && !reaped.includes(unrelated) && alive(unrelated));
  for (const pid of [leaked, unrelated]) if (pid !== null && alive(pid)) process.kill(pid, "SIGTERM");
}

// ---- 2. three real browser runs ----------------------------------------------------------------

const before = new Set(dbusDaemons().map((daemon) => daemon.pid));
for (let run = 1; run <= 3; run += 1) {
  const report = JSON.parse(
    execFileSync(process.execPath, [path.join(here, "browser.mjs"), "--url", "about:blank", "--eval", "navigator.userAgent.includes('Headless')"], {
      encoding: "utf8",
      timeout: 60_000,
    }),
  );
  check(`headless Chrome run ${run} opened and closed`, report.error === undefined && report.evals[0] === true, report.error ?? "");
}
await sleep(500);
const fresh = dbusDaemons().filter((daemon) => !before.has(daemon.pid));
const ours = fresh.filter((daemon) => daemon.marker !== null);
check("no dbus-daemon from those runs remains", ours.length === 0, ours.map((daemon) => daemon.pid).join(", "));
if (fresh.length > ours.length) process.stdout.write(`note: ${fresh.length - ours.length} other new dbus-daemon(s) of this user, not from QA browsers (left alone)\n`);

process.stdout.write(failures.length === 0 ? "browser dbus check: ok\n" : `browser dbus check: ${failures.length} failed\n`);
process.exit(failures.length === 0 ? 0 : 1);
