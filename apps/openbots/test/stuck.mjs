// A system that ends no process (one stuck in the kernel stays after SIGKILL), as environments for a
// launcher or supervisor a test spawns: the signals it sends are noted and not sent.
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { scratchDir } from "./scratch.mjs";

const dir = scratchDir("openbots-stuck-");
const STUCK = path.join(dir, "stuck.mjs");
fs.writeFileSync(STUCK, `const { kill } = process; const { now } = Date; let from = null;
const keeps = Number(process.env.TEST_KEEPS_PID ?? 0);
process.kill = (pid, signal) => { if (signal === 0) return kill.call(process, pid, 0); from ??= now(); if (keeps === 0 || Math.abs(pid) === keeps) return true; try { return kill.call(process, Math.abs(pid), signal); } catch (error) { if (pid < 0) return true; throw error; } };
Date.now = () => (from === null ? now() : from + (now() - from) * 20);
`);
const preload = (file) => `--import=${JSON.stringify(pathToFileURL(file).href)}`;

/** The CLI's: nothing can be ended, its waits 20 times as fast. */
export const stuckEnv = (env) => ({ ...env, NODE_OPTIONS: preload(STUCK) });
/** The same, but only `pid` can't be ended (a group's signal reaches its leader alone). */
export const keepsEnv = (env, pid) => ({ ...stuckEnv(env), TEST_KEEPS_PID: String(pid) });

/** A module for `node --import`: the process's own children can't be ended through their handles. */
export const STUCK_CHILD = path.join(dir, "stuck-child.mjs");
fs.writeFileSync(STUCK_CHILD, `import { ChildProcess } from "node:child_process"; ChildProcess.prototype.kill = () => true;\n`);
