// What scripts/qa/soak.mjs reads and computes, kept pure (or reading only /proc and a folder) so
// scripts/test/soak-lib.test.mjs can hold it: a process's numbers from /proc, the role of a
// process from its command line, a folder's bytes and files by kind, the sockets a set of
// processes holds, and the summary's slope of each number over the last half of a run.
import * as fs from "node:fs";
import * as path from "node:path";

/** The role of one of the stack's processes, from its command line (argv joined by spaces). */
export function roleOf(cmdline) {
  const line = String(cmdline);
  if (/[/\\]src[/\\]supervisor\.mjs\b/.test(line)) return "launcher";
  if (/[/\\]src[/\\]sidecar\.mjs\b/.test(line)) return "executor-sidecar";
  if (/\bt3(\.bin)?\s+serve\b/.test(line) || /[/\\]t3(\.bin)?\s+serve\b/.test(line)) return "server";
  if (/__process-launcher\b/.test(line)) return "server-process-launcher";
  if (/fake-agent[/\\]src[/\\]main\.ts\b/.test(line)) return "agent";
  if (/[/\\]executor(\.bin)?(\s|$)/.test(line) || /\bexecutor\s+serve\b/.test(line)) return "executor";
  if (/connectors-mcp/.test(line)) return "connectors-mcp";
  if (/fake-agent[/\\]src[/\\](bot-mcp|t3-mcp)\.ts\b/.test(line)) return "agent-mcp";
  if (/computer[/\\]/.test(line) && /mcp/.test(line)) return "computer-mcp";
  if (/\bbwrap\b/.test(line)) return "sandbox";
  const first = line.split(/\s+/)[0] ?? "";
  return `other:${path.basename(first) || "?"}`;
}

/** `VmRSS`, `Threads` (and the parent) from /proc/<pid>/status text: RSS in bytes. */
export function parseStatus(text) {
  const field = (name) => {
    const match = new RegExp(`^${name}:\\s*(\\d+)`, "m").exec(text);
    return match ? Number(match[1]) : null;
  };
  const rssKb = field("VmRSS");
  return { rss: rssKb === null ? 0 : rssKb * 1024, threads: field("Threads") ?? 0, ppid: field("PPid") };
}

/** utime + stime (clock ticks) and the start time from /proc/<pid>/stat text (the name may hold spaces and parentheses). */
export function parseStat(text) {
  const close = text.lastIndexOf(")");
  const rest = text.slice(close + 2).split(" ");
  // rest[0] is field 3 (state): utime is field 14, stime 15, starttime 22.
  return { ppid: Number(rest[1]), ticks: Number(rest[11]) + Number(rest[12]), startTicks: Number(rest[19]) };
}

const readText = (file) => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/** Every live pid's parent (one pass over /proc). */
export function parentMap(procRoot = "/proc") {
  const parents = new Map();
  for (const name of fs.readdirSync(procRoot)) {
    if (!/^\d+$/.test(name)) continue;
    const stat = readText(path.join(procRoot, name, "stat"));
    if (stat !== null) parents.set(Number(name), parseStat(stat).ppid);
  }
  return parents;
}

/** `roots` and every descendant of them (from a parent map), each once. */
export function descendants(roots, parents) {
  const children = new Map();
  for (const [pid, ppid] of parents) {
    if (!children.has(ppid)) children.set(ppid, []);
    children.get(ppid).push(pid);
  }
  const seen = new Set();
  const queue = roots.filter((pid) => parents.has(pid));
  while (queue.length > 0) {
    const pid = queue.shift();
    if (seen.has(pid)) continue;
    seen.add(pid);
    for (const child of children.get(pid) ?? []) queue.push(child);
  }
  return { pids: [...seen], children };
}

/** One process's numbers, or null once it is gone: RSS, open fds, socket inodes, threads, CPU ticks, its command line. */
export function processSample(pid, procRoot = "/proc") {
  const dir = path.join(procRoot, String(pid));
  const status = readText(path.join(dir, "status"));
  const stat = readText(path.join(dir, "stat"));
  const cmdline = readText(path.join(dir, "cmdline"));
  if (status === null || stat === null || cmdline === null) return null;
  let fds = 0;
  const sockets = [];
  try {
    for (const fd of fs.readdirSync(path.join(dir, "fd"))) {
      fds += 1;
      try {
        const target = fs.readlinkSync(path.join(dir, "fd", fd));
        const match = /^socket:\[(\d+)\]$/.exec(target);
        if (match) sockets.push(match[1]);
      } catch {
        // closed between the list and the read
      }
    }
  } catch {
    return null;
  }
  const parsed = parseStatus(status);
  const times = parseStat(stat);
  return { pid, cmdline: cmdline.split("\0").filter(Boolean).join(" "), rss: parsed.rss, threads: parsed.threads, fds, sockets, ticks: times.ticks, startTicks: times.startTicks };
}

const TCP_STATES = { "01": "established", "02": "syn-sent", "03": "syn-recv", "04": "fin-wait1", "05": "fin-wait2", "06": "time-wait", "07": "close", "08": "close-wait", "09": "last-ack", "0A": "listen", "0B": "closing" };

/** Rows of /proc/net/tcp or tcp6 text: local address and port, state, inode. */
export function parseNetTcp(text) {
  const rows = [];
  for (const line of String(text).split("\n").slice(1)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 10) continue;
    const [address, port] = cols[1].split(":");
    rows.push({ address, port: parseInt(port, 16), state: TCP_STATES[cols[3]] ?? cols[3], inode: cols[9] });
  }
  return rows;
}

/** Rows of /proc/net/unix text: inode and whether it listens (flag __SO_ACCEPTCON). */
export function parseNetUnix(text) {
  const rows = [];
  for (const line of String(text).split("\n").slice(1)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 7) continue;
    rows.push({ inode: cols[6], listening: (parseInt(cols[3], 16) & 0x10000) !== 0, path: cols[7] ?? null });
  }
  return rows;
}

/** The sockets these inodes are: TCP by state, the TCP ports listened on, unix sockets and unix listeners. */
export function socketSummary(inodes, { tcp = [], unix = [] } = {}) {
  const want = new Set(inodes);
  const byState = {};
  const listening = new Set();
  for (const row of tcp) {
    if (!want.has(row.inode)) continue;
    byState[row.state] = (byState[row.state] ?? 0) + 1;
    if (row.state === "listen") listening.add(`${row.address === "0100007F" || row.address === "00000000000000000000000001000000" ? "loopback" : row.address}:${row.port}`);
  }
  let unixCount = 0;
  let unixListening = 0;
  for (const row of unix) {
    if (!want.has(row.inode)) continue;
    unixCount += 1;
    if (row.listening) unixListening += 1;
  }
  return { tcp: Object.values(byState).reduce((sum, n) => sum + n, 0), tcpByState: byState, listeners: [...listening].sort(), unix: unixCount, unixListening };
}

/** What kind of file a name is, for the disk summary. */
export function fileKind(name) {
  if (/-(wal|shm|journal)$/.test(name)) return "wal";
  if (/\.(sqlite|sqlite3|db)$/.test(name)) return "db";
  if (/\.log(\.\d+)?(\.gz)?$/.test(name) || /\.jsonl(\.\d+)?$/.test(name)) return "log";
  if (/\.(tmp|part)$|^\.tmp|\.tmp-/.test(name)) return "tmp";
  if (/\.(bak|old|orig)$|\.aside|set-aside|\.broken-|\.corrupt/.test(name)) return "set-aside";
  return "other";
}

/**
 * Bytes and files under `root`: per first-level folder, per second-level folder for `deeper`
 * first-level names, and by kind; never follows a link; a folder that vanishes mid-walk is skipped.
 * Async and in turns, so a walk of a big state folder never holds the soak's own thread long.
 */
export async function diskSummary(root, { deeper = [], skip = [] } = {}) {
  const top = {};
  const second = {};
  const kinds = {};
  let total = 0;
  let files = 0;
  const add = (bucket, key, bytes) => {
    const entry = (bucket[key] ??= { bytes: 0, files: 0 });
    entry.bytes += bytes;
    entry.files += 1;
  };
  let steps = 0;
  const walk = async (dir, first, secondKey) => {
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if ((steps += 1) % 200 === 0) await new Promise((resolve) => setImmediate(resolve));
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        const nextFirst = first ?? entry.name;
        if (first === null && skip.includes(entry.name)) continue;
        const nextSecond = secondKey ?? (first !== null && deeper.includes(first) ? `${first}/${entry.name}` : null);
        await walk(full, nextFirst, nextSecond);
        continue;
      }
      let bytes = 0;
      try {
        bytes = (await fs.promises.lstat(full)).size;
      } catch {
        continue;
      }
      total += bytes;
      files += 1;
      add(top, first ?? "(top)", bytes);
      if (secondKey !== null) add(second, secondKey, bytes);
      else if (first !== null && deeper.includes(first)) add(second, `${first}/${entry.name}`, bytes);
      add(kinds, fileKind(entry.name), bytes);
    }
  };
  await walk(root, null, null);
  return { bytes: total, files, top, second, kinds };
}

/** Least-squares slope of `points` ([x, y]): y per unit of x; null for fewer than two distinct x. */
export function slope(points) {
  const n = points.length;
  if (n < 2) return null;
  let sx = 0;
  let sy = 0;
  for (const [x, y] of points) {
    sx += x;
    sy += y;
  }
  const mx = sx / n;
  const my = sy / n;
  let num = 0;
  let den = 0;
  for (const [x, y] of points) {
    num += (x - mx) * (y - my);
    den += (x - mx) ** 2;
  }
  return den === 0 ? null : num / den;
}

/** Every number in a nested object as `a.b.c` → value (arrays and non-numbers left out). */
export function flatten(value, prefix = "", into = {}) {
  if (typeof value === "number" && Number.isFinite(value)) {
    into[prefix] = value;
    return into;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return into;
  for (const [key, inner] of Object.entries(value)) flatten(inner, prefix === "" ? key : `${prefix}.${key}`, into);
  return into;
}

/**
 * The run's summary from its samples (each with `elapsedS` and nested numbers): for every number,
 * first, last, min, max, and the slope per hour over the samples of the last half of the run (by
 * time). A number missing from a sample is left out of that sample's point.
 */
export function summarize(samples) {
  if (samples.length === 0) return { samples: 0, durationS: 0, metrics: {} };
  const flat = samples.map((sample) => ({ t: sample.elapsedS, values: flatten(sample.metrics ?? {}) }));
  const end = flat.at(-1).t;
  const half = end / 2;
  const keys = new Set(flat.flatMap((sample) => Object.keys(sample.values)));
  const metrics = {};
  for (const key of [...keys].sort()) {
    const all = flat.filter((sample) => key in sample.values).map((sample) => [sample.t, sample.values[key]]);
    const late = all.filter(([t]) => t >= half);
    const perSecond = slope(late);
    const ys = all.map(([, y]) => y);
    metrics[key] = { first: ys[0], last: ys.at(-1), min: Math.min(...ys), max: Math.max(...ys), lateSlopePerHour: perSecond === null ? null : perSecond * 3600, latePoints: late.length };
  }
  return { samples: samples.length, durationS: end, metrics };
}

/**
 * Whether a number grows: its late-half slope would add more than `share` of its last value (and
 * more than `floor`) over `hours`. Counters that only ever go up (layout count, CPU ticks) are the
 * caller's to leave out.
 */
/** For each minute, the first sample taken at or after it (`elapsedS`), or null when the run ended before it. */
export function atMinutes(samples, minutes) {
  return minutes.map((minute) => ({ minute, sample: samples.find((sample) => sample.elapsedS >= minute * 60) ?? null }));
}

export function grows(metric, { hours = 24, share = 0.1, floor = 0 } = {}) {
  if (metric.lateSlopePerHour === null || metric.latePoints < 4) return false;
  const added = metric.lateSlopePerHour * hours;
  return added > floor && added > Math.abs(metric.last) * share;
}

/** Event-loop probe numbers for one window of latencies (ms): count, max, p50, p99. */
export function latencyStats(values) {
  if (values.length === 0) return { count: 0, maxMs: null, p50Ms: null, p99Ms: null };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return { count: sorted.length, maxMs: sorted.at(-1), p50Ms: at(0.5), p99Ms: at(0.99) };
}

/**
 * The thread's blocks in a V8 CPU profile (Profiler.stop's `profile`): every run of samples that are
 * not "(idle)", longer than `overMs` in all, with when it began (ms after the profile's start), how
 * long it held the thread, the functions that spent it (self time, top 6) and its heaviest stack
 * (leaf first). A sample's time is the gap before it (`timeDeltas`), so a thread stuck in a system
 * call (an fsync) shows as one late sample in the function that called it.
 */
export function profileBlocks(profile, { overMs = 50, topFunctions = 6, stackDepth = 14 } = {}) {
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const parentOf = new Map();
  for (const node of profile.nodes) for (const child of node.children ?? []) parentOf.set(child, node.id);
  const frameName = (node) => {
    const { functionName, url, lineNumber } = node.callFrame;
    const file = url ? url.replace(/^file:\/\//, "").replace(/^.*\/(apps|packages|scripts|vendor|node_modules)\//, "$1/") : "";
    return `${functionName || "(anonymous)"}${file ? ` ${file}:${lineNumber + 1}` : ""}`;
  };
  const stackOf = (id) => {
    const frames = [];
    for (let at = id; at !== undefined && frames.length < stackDepth; at = parentOf.get(at)) {
      const node = byId.get(at);
      if (node.callFrame.functionName === "(root)") break;
      frames.push(frameName(node));
    }
    return frames;
  };
  const idle = (id) => byId.get(id)?.callFrame.functionName === "(idle)";
  const blocks = [];
  let t = 0;
  let run = null;
  const close = () => {
    if (run !== null && run.ms > overMs) {
      const self = [...run.self].sort((a, b) => b[1] - a[1]);
      const heaviest = self[0][0];
      blocks.push({
        startMs: Math.round(run.startMs * 10) / 10,
        ms: Math.round(run.ms * 10) / 10,
        longestSampleMs: Math.round(run.longest * 10) / 10,
        functions: self.slice(0, topFunctions).map(([id, ms]) => ({ name: frameName(byId.get(id)), ms: Math.round(ms * 10) / 10 })),
        stack: stackOf(heaviest),
      });
    }
    run = null;
  };
  for (let index = 0; index < profile.samples.length; index += 1) {
    const id = profile.samples[index];
    const ms = (profile.timeDeltas[index] ?? 0) / 1000;
    if (idle(id)) {
      close();
      t += ms;
      continue;
    }
    if (run === null) run = { startMs: t, ms: 0, longest: 0, self: new Map() };
    run.ms += ms;
    run.longest = Math.max(run.longest, ms);
    run.self.set(id, (run.self.get(id) ?? 0) + ms);
    t += ms;
  }
  close();
  return blocks;
}
