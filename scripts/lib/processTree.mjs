// The live descendants of a process, read from one `ps` snapshot (ppid links break once a parent
// exits, so one snapshot is taken before anything is signalled).
//
// One `-o` per column: procps-ng 3.3 (Amazon Linux 2, CentOS 7) reads `-o pid=,ppid=` as a single
// `pid` column headed ",ppid=", so a combined list gives every pid and no parent links at all.
// Separate `-o` flags mean the same on every procps and on BSD/macOS `ps`.
import { capture } from "./common.mjs";

/** `ps` arguments for every process's pid and parent pid, one pair per line, no header. */
export const PS_TREE_ARGS = ["-A", "-o", "pid=", "-o", "ppid="];

/** pid → its children's pids, from `ps` output of PS_TREE_ARGS. */
export function childrenByParent(table) {
  const children = new Map();
  for (const line of table.split("\n")) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(ppid)) continue;
    if (!children.has(ppid)) children.set(ppid, []);
    children.get(ppid).push(pid);
  }
  return children;
}

/** Every descendant of `root` in `table` (default: a fresh `ps` snapshot), nearest first. */
export function descendants(root, table = capture("ps", PS_TREE_ARGS, { allowFailure: true })) {
  const children = childrenByParent(table);
  const found = [];
  for (let queue = [root]; queue.length > 0; ) {
    for (const child of children.get(queue.shift()) ?? []) {
      found.push(child);
      queue.push(child);
    }
  }
  return found;
}
