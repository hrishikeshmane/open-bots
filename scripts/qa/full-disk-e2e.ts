#!/usr/bin/env node
// A REAL full disk under the server's data (PR #158: on a full disk the launcher backs off, says
// so once, and picks up by itself when there is room; limits/t3.mjs `cachedSession`), on a PRIVATE
// throwaway stack (this checkout's launcher, a scratch state dir, its own ports; the shared :4773
// and the user's 3773/3774 are never touched) with the fake agent (no model call).
//
// No sudo and no fake: the script runs itself again inside an unprivileged user and mount namespace
// (`unshare -Urm`, Linux) and mounts a 160 MB tmpfs over the scratch stack's server data folder
// (`<state>/t3home`), which only this namespace sees. Filled, that filesystem answers every write
// with the kernel's own ENOSPC and `statfs` reports 0 blocks free, exactly as a full disk does, for
// the server's SQLite, the server's CLI the launcher runs, and the launcher's free-space probe.
// Every command (start, restart, status, stop) runs inside the namespace. Exit 2 (skip) where the
// host has no unshare or refuses unprivileged user namespaces (Ubuntu's AppArmor, macOS).
//   - with room: a fake turn answers;
//   - stopped, the disk filled to its last 40 KB, then started: the server can't start (it writes a
//     database to own its folder), and `start` says the disk is full within a minute, with nothing left running;
//   - with room again, started, and the disk filled once the server answers, before the launcher (held
//     meanwhile) has asked it for anything: the launcher's new
//     server session (`auth session issue`, it ended the old one on stop) meets a full disk. Then the
//     server keeps running, and in 75 s the launcher's log says the disk is full exactly once (the words #158 gives), with no repeated
//     failure lines; `openbots status` says the disk is full;
//   - the filler removed: the log says "has room again … session is back" without a restart, and
//     a fake turn answers again.
//
//   node scripts/qa/full-disk-e2e.ts --t3-port 4751 --control-port 4752 --web-port 5151 [--keep]
import "../lib/privateHome.mjs";

import { execFileSync, spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { ownFolder, ownProcess, signalEach } from "../lib/ownProcesses.mjs";
import { hostFreeEnv } from "../lib/privateStack.mjs";
import { removeState } from "./removeState.mjs";

const here = fileURLToPath(import.meta.url);
const repo = path.resolve(path.dirname(here), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5151" },
    "t3-port": { type: "string", default: "4751" },
    "control-port": { type: "string", default: "4752" },
    keep: { type: "boolean", default: false },
    inside: { type: "string" },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Outside: make the scratch folder, run this script in the namespace, clean up after it.
if (values.inside === undefined) {
  if (process.platform !== "linux") {
    say("SKIP: a full disk is made in a Linux user and mount namespace; this is not Linux");
    process.exit(2);
  }
  const probe = spawnSync("unshare", ["-Urm", "sh", "-c", "d=$(mktemp -d) && mount -t tmpfs -o size=1m tmpfs \"$d\" && umount \"$d\"; s=$?; rmdir \"$d\"; exit $s"], { encoding: "utf8" });
  if (probe.status !== 0) {
    say(`SKIP: this host refuses a tmpfs in an unprivileged user namespace (${(probe.error?.message ?? probe.stderr ?? "").trim() || `exit ${probe.status}`})`);
    process.exit(2);
  }
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "full-disk-"));
  const child = spawnSync("unshare", ["-Urm", process.execPath, here, ...process.argv.slice(2), "--inside", scratch], { stdio: "inherit" });
  if (!values.keep) for (const dir of [scratch, `${scratch}-home`, `${scratch}-bin`]) removeState(dir);
  process.exit(child.status ?? 1);
}

// In the folder made outside, which goes with it: one of this process's own, so its launcher can be known by it.
const scratch = ownFolder(path.join(values.inside, "s-"));
const t3Home = path.join(scratch, "t3home");
fs.mkdirSync(t3Home, { recursive: true, mode: 0o700 });
execFileSync("mount", ["-t", "tmpfs", "-o", "size=160m,mode=0700", "tmpfs", t3Home]);
const isolated = hostFreeEnv(scratch);
const env: Record<string, string | undefined> = { ...isolated.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]!, OPEN_BOTS_WEB_PORT: values["web-port"]! };
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_(T3_HOME|SERVER_HOME)$|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)/.test(key)) delete env[key];
const launcher = [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev"];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [...launcher, ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
/** A launcher command that may fail: its exit and output. */
const tryOpenbots = (...args: Array<string>) => {
  const result = spawnSync(process.execPath, [...launcher, ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
  return { status: result.status, text: `${result.stdout}${result.stderr}` };
};
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const FAKE = { instanceId: "fake", model: "default" };
const SLUG = "desk";
const logFile = path.join(scratch, "logs", "supervisor.log");
const logText = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : "");
const free = () => {
  const stats = fs.statfsSync(t3Home);
  return stats.bavail * stats.bsize;
};
const FULL_LINE = "the disk holding the server's data is full";
const BACK_LINE = "the disk holding the server's data has room again";

let running = false;
let exitCode = 0;
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  running = true;
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const workspaceRoot = path.join(listing.value.root, SLUG);
  await control.createBotFolder(SLUG);
  const spec = { specVersion: 1, id: SLUG, version: "1.0.0", name: "Desk", description: "Full disk QA.", avatar: { shape: "squircle", color: "#2f9e72" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa full disk" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const admin = t3();
  const projectId = await withT3Script(admin, (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
  await withT3Script(admin, (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  const threadId = await withT3Script(admin, (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
  const state = { ...(botStateJson(adoptBotState({ slug: SLUG, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
  const saved = await control.putBotState(SLUG, state as never, { create: true });
  if (!saved.ok) throw new Error(`BotState: ${saved.error}`);
  /** Sends one message and waits for its reply: the run's status. */
  const turn = async (text: string, count: number) => {
    const token = t3();
    await withT3Script(token, (client) => client.send(threadId, text));
    for (const started = Date.now(); Date.now() - started < 120_000; await sleep(500)) {
      const view = await withT3Script(token, (client) => client.thread(threadId));
      if (!view.running && view.messages.filter((message) => message.role === "user").length >= count) return view.runStatus;
    }
    return "still running after 2 min";
  };
  check("with room: a fake turn answers", (await turn("hello", 1)) === "completed");
  say(`server data folder: a ${Math.round(fs.statfsSync(t3Home).blocks * fs.statfsSync(t3Home).bsize / 1024 / 1024)} MB tmpfs, ${Math.round(free() / 1024 / 1024)} MB free`);

  // Stopped, filled, started again: refused as a full disk, and soon.
  openbots("stop");
  running = false;
  const filler = path.join(t3Home, "filler.bin");
  const chunk = Buffer.alloc(1024 * 1024, 7);
  /** Fills the disk to its last `leave` bytes. */
  const fill = (leave: number) => {
    const fd = fs.openSync(filler, "a");
    try {
      for (let room = free() - leave; room > 0; room = free() - leave) fs.writeSync(fd, room < chunk.length ? chunk.subarray(0, room) : chunk);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOSPC") throw error; // the server took the last of it meanwhile
    } finally {
      fs.closeSync(fd);
    }
  };
  const startArgs = ["start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!];
  const answers = () => fetch(`${t3Url}/.well-known/t3/environment`).then((response) => response.ok, () => false);
  fill(40 * 1024);
  const refusedAt = Date.now();
  const refused = tryOpenbots(...startArgs);
  const refusedIn = Math.round((Date.now() - refusedAt) / 1000);
  say(`start on the full disk: exit ${refused.status} after ${refusedIn} s: ${refused.text.trim().split("\n").slice(-2).join(" | ")}`);
  check("a start on a full disk says so, within a minute, never that the server is unhealthy", refused.status !== 0 && refusedIn < 60 && /the disk holding .* is full .*, so OpenBots couldn't start; everything this start began is stopped\. Your chats are kept/.test(refused.text) && refused.text.includes("(DISK_FULL)") && !refused.text.includes("healthy"), refused.text.slice(-600));
  check("and leaves nothing running", !(await answers()) && /not running/.test(tryOpenbots("status").text));

  // Room again, started, and full once the server answers. The launcher is held from the server's start until then:
  // left running, a fast computer's has its session before the disk is full.
  fs.rmSync(filler);
  const logBefore = logText().length;
  const starting = spawn(process.execPath, [...launcher, ...startArgs], { env, stdio: ["ignore", "pipe", "pipe"] });
  running = true;
  const started = { status: null as number | null, text: "" };
  for (const stream of [starting.stdout, starting.stderr]) stream.on("data", (data) => (started.text += String(data)));
  const ended = new Promise<number | null>((resolve) => starting.once("close", resolve));
  const supervisor = await (async () => {
    for (const from = Date.now(); Date.now() - from < 120_000; await sleep(20)) {
      try {
        const now = JSON.parse(fs.readFileSync(path.join(scratch, "run", "state.json"), "utf8")) as { supervisorPid?: number; t3Pid?: number | null };
        const seen = now.t3Pid ? ownProcess(scratch, now.supervisorPid) : null;
        if (seen !== null) return seen;
      } catch {
        // not written yet
      }
    }
    throw new Error("the second start began no server in 2 minutes");
  })();
  let early = true;
  try {
    if (signalEach([supervisor], "SIGSTOP").length === 0) throw new Error("the launcher was gone before it could be held");
    early = await answers();
    for (const from = Date.now(); !(await answers()) && Date.now() - from < 120_000; ) await sleep(20);
    fill(0);
  } finally {
    signalEach([supervisor], "SIGCONT");
  }
  check("the launcher is held before the server answers", !early);
  started.status = await ended;
  say(`filled as the server answered; its start: exit ${started.status}; ${started.text.trim().split("\n").filter((line) => /disk|full|DISK/.test(line)).slice(-2).join(" | ")}; ${Math.round(free() / 1024)} KB left`);
  let errno = "";
  try {
    fs.writeFileSync(path.join(t3Home, "probe"), Buffer.alloc(64 * 1024, 7));
  } catch (error) {
    errno = (error as NodeJS.ErrnoException).code ?? String(error);
  }
  fs.rmSync(path.join(t3Home, "probe"), { force: true });
  check("the server's data folder is full (a 64 KB write gets ENOSPC)", errno === "ENOSPC", { errno, free: free() });
  const watchMs = 75_000;
  await sleep(watchMs);
  const window = logText().slice(logBefore);
  const lines = window.split("\n").filter(Boolean);
  const fullLines = lines.filter((line) => line.includes(FULL_LINE));
  const failureLines = lines.filter((line) => /failed|could not|its disk is full|SQLITE_FULL|ENOSPC/i.test(line) && !line.includes(FULL_LINE));
  say(`log in the ${watchMs / 1000} s after the disk filled: ${lines.length} lines, ${fullLines.length} "disk is full", ${failureLines.length} other failure lines`);
  fs.writeFileSync(path.join(scratch, "full-window.log"), window);
  check("the launcher's log says the disk is full exactly once, in #158's words", fullLines.length === 1 && fullLines[0]!.includes("Free some space on that disk."), fullLines);
  // Each worker may say once what it could not do; none says it again (before #158: 31 lines in a minute).
  const byWorker = new Map<string, number>();
  for (const line of failureLines) {
    const worker = /supervisor: ([a-z ]+?):/.exec(line)?.[1] ?? line;
    byWorker.set(worker, (byWorker.get(worker) ?? 0) + 1);
  }
  check("no repeated failure lines while the disk is full (each worker says it at most once)", [...byWorker.values()].every((count) => count === 1) && failureLines.length <= 4, failureLines.slice(0, 8));
  const status = tryOpenbots("status");
  const diskLine = status.text.split("\n").find((line) => line.includes("! ") && /can't be saved until you free up some space/.test(line)) ?? null;
  say(`status: ${diskLine ?? status.text.trim().split("\n").slice(0, 3).join(" | ")}`);
  check("`openbots status` says the disk is full", diskLine !== null, status.text.slice(-600));
  const health = await fetch(`${t3Url}/.well-known/t3/environment`).then((response) => response.ok, () => false);
  check("the server kept running on the full disk", health);

  // Room again: no restart, the launcher picks up by itself.
  fs.rmSync(filler);
  const freedAt = Date.now();
  say(`filler removed: ${Math.round(free() / 1024 / 1024)} MB free`);
  let back = "";
  for (; Date.now() - freedAt < 150_000; await sleep(500)) {
    back = logText().slice(logBefore).split("\n").find((line) => line.includes(BACK_LINE)) ?? "";
    if (back !== "") break;
  }
  say(back === "" ? "no room-again line in 150 s" : `room again after ${Math.round((Date.now() - freedAt) / 1000)} s: ${back.trim()}`);
  check("with room again the log says the session is back, without a restart (#158)", back.includes("the launcher's server session is back"), back);
  check("and a fake turn answers again", (await turn("hello again", 2)) === "completed");
} catch (error) {
  exitCode = 1;
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  if (running) {
    const stopped = tryOpenbots("stop");
    if (stopped.status !== 0) say(`stop: exit ${stopped.status}: ${stopped.text.slice(-400)}`);
  }
  if (values.keep) say(`kept ${scratch} (the tmpfs goes with the namespace; its log window is in full-window.log)`);
}
const failedCount = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed: failedCount }));
process.exit(failedCount > 0 || exitCode !== 0 ? 1 : 0);
