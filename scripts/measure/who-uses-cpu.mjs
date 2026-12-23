// Throwaway: CPU seconds by who used them, between two moments. Children that already exited are in their
// parent's time (macOS: ps -S; Linux: cutime), so short ones such as netstat and ps are counted too.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";

const seconds = (text) => { const [days, rest] = text.includes("-") ? text.split("-") : ["0", text]; return Number(days) * 86_400 + rest.split(":").reduce((sum, one) => sum * 60 + Number(one), 0); };
function processes() {
  const all = new Map();
  if (process.platform === "darwin") {
    for (const [field, flag] of [["own", "-axo"], ["with", "-axSo"]]) {
      for (const line of execFileSync("/bin/ps", [flag, "pid=,ppid=,time=,comm="], { encoding: "utf8", maxBuffer: 1 << 24 }).split("\n")) {
        const [, pid, ppid, time, name] = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line) ?? [];
        if (pid !== undefined) all.set(Number(pid), { with: 0, own: 0, ...all.get(Number(pid)), ppid: Number(ppid), name, [field]: seconds(time) });
      }
    }
  } else {
    for (const pid of fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
      try {
        const text = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
        const f = text.slice(text.lastIndexOf(")") + 2).split(" ");
        all.set(Number(pid), { ppid: Number(f[1]), name: text.slice(text.indexOf("(") + 1, text.lastIndexOf(")")), own: (Number(f[11]) + Number(f[12])) / 100, with: (Number(f[11]) + Number(f[12]) + Number(f[13]) + Number(f[14])) / 100 });
      } catch {}
    }
  }
  return all;
}
const busy = () => os.cpus().reduce((sum, { times }) => sum + times.user + times.sys + times.nice, 0) / 1000;

/** `marks()`: the pids that name a group, `{ launcher, server }`, read when asked (they start later). */
export function startCpuCount(marks) {
  let last = processes();
  let total = busy();
  let at = Date.now();
  const spent = new Map();
  const add = (group, name, amount) => { if (amount > 0) { const names = spent.get(group) ?? new Map(); spent.set(group, names); names.set(name, (names.get(name) ?? 0) + amount); } };
  const short = (name) => String(name).split("/").pop().trim();
  function groupOf(pid, all) {
    const { launcher, server } = marks();
    const name = all.get(pid)?.name ?? "";
    if (/Safari|WebKit|WebDriver|webdriver|chrome|firefox/i.test(name)) return "the browser and its driver";
    if (pid === launcher) return "launcher itself";
    if (pid === server) return "server itself";
    for (let up = pid, steps = 0; up > 1 && steps < 40; up = all.get(up)?.ppid ?? 0, steps += 1) {
      if (up === server) return "the server's children";
      if (up === launcher) return "the launcher's children";
      if (up === process.pid) return up === pid ? "this script (the second client)" : "this script's children";
    }
    return /Runner\.|provisioner|hosted-compute/i.test(name) || short(name) === "bash" ? "GitHub's runner" : "the system's own";
  }
  function sample() {
    const now = processes();
    const gone = new Map();
    for (const [pid, before] of last) if (!now.has(pid)) gone.set(before.ppid, (gone.get(before.ppid) ?? 0) + before.with);
    for (const [pid, one] of now) {
      const before = last.get(pid) ?? { own: 0, with: 0 };
      const group = groupOf(pid, now);
      add(group, short(one.name), one.own - before.own);
      const ended = one.with - one.own - (before.with - before.own) - (gone.get(pid) ?? 0);
      if (ended > 0.005) add(group === "launcher itself" ? "the launcher's children" : group === "server itself" ? "the server's children" : group, `ended children of ${short(one.name)}`, ended);
    }
    last = now;
  }
  const timer = setInterval(sample, 4_000);
  return {
    report(name, say) {
      sample();
      const wall = (Date.now() - at) / 1000;
      const all = busy() - total;
      const known = [...spent.values()].reduce((sum, names) => sum + [...names.values()].reduce((a, b) => a + b, 0), 0);
      say(`CPU, ${name}: ${wall.toFixed(0)} s, ${all.toFixed(1)} s of ${(wall * os.cpus().length).toFixed(0)} used (${os.cpus().length} cores), load ${os.loadavg().map((one) => one.toFixed(0)).join(" ")}; not placed ${(all - known).toFixed(1)}`);
      for (const [group, names] of [...spent].map(([group, names]) => [group, [...names].sort((a, b) => b[1] - a[1])]).sort((a, b) => b[1].reduce((x, y) => x + y[1], 0) - a[1].reduce((x, y) => x + y[1], 0))) {
        say(`   ${names.reduce((sum, [, one]) => sum + one, 0).toFixed(1).padStart(6)}  ${group}: ${names.slice(0, group === "the system's own" ? 8 : 5).map(([what, one]) => `${what} ${one.toFixed(1)}`).join(", ")}`);
      }
      spent.clear();
      total = busy();
      at = Date.now();
    },
    end: () => clearInterval(timer),
  };
}
