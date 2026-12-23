// Throwaway: what one look at a port costs, as the launcher makes it.
import { execFileSync, spawnSync } from "node:child_process";
import * as net from "node:net";
import { createServerGuard } from "../../apps/openbots/src/serverGuard.mjs";
const server = net.createServer(() => {}).listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const middle = (all) => [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)].toFixed(1);
for (const [name, pids] of [["yes", [process.pid]], ["taken", [1]]]) {
  const guard = createServerGuard({ port: server.address().port, pids: () => pids });
  for (const way of ["checkAway", "check"]) {
    if (guard[way] === undefined) continue;
    const times = [];
    const from = process.cpuUsage();
    for (let n = 0; n < 20; n += 1) { const at = performance.now(); await guard[way]({ names: false }); times.push(performance.now() - at); }
    const used = process.cpuUsage(from);
    console.log(`one look, ${name}, ${way}: median ${middle(times)} ms, most ${Math.max(...times).toFixed(0)}; the launcher's own CPU ${((used.user + used.system) / 20_000).toFixed(1)} ms each`);
  }
}
if (process.platform === "darwin") for (const [command, ...args] of [["/usr/sbin/netstat", "-anv", "-p", "tcp"], ["/bin/ps", "-o", "pid=,uid=", "-p", String(process.pid)]]) {
  const out = spawnSync("/usr/bin/time", ["-p", "/bin/sh", "-c", `for i in 1 2 3 4 5 6 7 8 9 10; do ${[command, ...args].join(" ")} >/dev/null; done`], { encoding: "utf8" });
  console.log(`ten ${command.split("/").pop()}: ${out.stderr.trim().replace(/\s+/g, " ")}`);
}
if (process.platform === "darwin") console.log(`socket rows: ${execFileSync("/usr/sbin/netstat", ["-an", "-p", "tcp"], { encoding: "utf8" }).split("\n").length}`);
server.close();
