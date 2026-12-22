// Run as its own process by check (e-bwrap): `node bwrapWatcher.mjs <pid> <max ms>`. Watches every
// process under <pid> as fast as it can (a bwrap whose command fails at once lives a few ms, too
// short for a timer in the suite's own process, which also serves the stub API) and prints, when
// <pid> is gone or the time is up, one JSON line: each bwrap executable seen with its AppArmor label.
import * as fs from "node:fs";
import * as path from "node:path";

const [root, maxMs] = [Number(process.argv[2]), Number(process.argv[3] ?? 20000)];
const seen = new Map();
const children = (pid) => {
  try {
    return fs.readdirSync(`/proc/${pid}/task`).flatMap((tid) => {
      try {
        return fs.readFileSync(`/proc/${pid}/task/${tid}/children`, "utf8").trim().split(/\s+/).filter(Boolean);
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
};
const look = (pid) => {
  for (const child of children(pid)) {
    try {
      const exe = fs.realpathSync(`/proc/${child}/exe`);
      if (path.basename(exe) === "bwrap" && !seen.has(exe)) {
        let label = null;
        try {
          label = fs.readFileSync(`/proc/${child}/attr/current`, "utf8").replace(/\0/g, "").trim();
        } catch {
          // no LSM label to read
        }
        seen.set(exe, label);
      }
    } catch {
      // gone already
    }
    look(child);
  }
};
const end = Date.now() + maxMs;
while (fs.existsSync(`/proc/${root}`) && Date.now() < end) look(root);
process.stdout.write(`${JSON.stringify([...seen].map(([exe, label]) => ({ exe, label })))}\n`);
