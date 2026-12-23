// Throwaway: does a crashed window give its Web Lock up, and which windows go with it.
import { execFileSync } from "node:child_process";
import * as http from "node:http";
import { launchChrome } from "../qa/cdp.mjs";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
console.log(execFileSync(process.env.OPEN_BOTS_CHROME, ["--version"], { encoding: "utf8" }).trim());
const port = 4975;
const srv = http.createServer((q, r) => (r.setHeader("content-type", "text/html"), r.end("<title>t</title>hi"))).listen(port, "127.0.0.1");
for (const how of ["crash", "kill"]) {
  const c = await launchChrome();
  const went = new Set();
  const pages = [];
  for (let n = 1; n <= 9; n += 1) {
    const page = await c.newPage();
    await page.send("Inspector.enable", {}).catch(() => {});
    page.on((m) => { if (m.method === "Inspector.targetCrashed") went.add(n); });
    await page.goto(`http://127.0.0.1:${port}/${n}`);
    await page.evaluate(`window.got = null; (() => { const names = ["a","b","c","d"]; const ab = new AbortController(); let done = false; for (const name of names) navigator.locks.request(name, { signal: ab.signal }, () => { if (done) return; done = true; window.got = name; setTimeout(() => ab.abort(), 0); return new Promise(() => {}); }).catch(() => {}); })(), 1`);
    await sleep(100);
    pages.push(page);
  }
  const state = async () => (await Promise.all(pages.map((p, i) => (went.has(i + 1) ? "crashed" : Promise.race([p.evaluate("window.got").catch((e) => "err"), sleep(1500).then(() => "no answer")]))))).join(",");
  const cpu = async () => new Map((await c.send("SystemInfo.getProcessInfo")).processInfo.filter((p) => p.type === "renderer").map((p) => [p.id, p.cpuTime]));
  const before = await cpu();
  await pages[0].evaluate("(() => { const end = performance.now() + 600; while (performance.now() < end); return 1; })()");
  const [pid, spent] = [...await cpu()].map(([id, time]) => [id, time - (before.get(id) ?? time)]).sort((a, b) => b[1] - a[1])[0];
  console.log(how, "before", await state(), "its process spent", spent.toFixed(2), "s");
  const from = Date.now();
  if (how === "crash") void pages[0].send("Page.crash", {}).catch(() => {});
  else process.kill(pid, "SIGKILL");
  for (const at of [100, 500, 2000, 6000, 20000, 40000]) {
    await sleep(at - Math.min(at, Date.now() - from));
    let proc = "gone";
    try { proc = execFileSync("ps", ["-o", "stat=,wchan=", "-p", String(pid)], { encoding: "utf8" }).trim(); } catch {}
    console.log(how, `${Date.now() - from} ms`, await state(), "crashed", [...went].join(" ") || "none", "process", proc);
    if (at >= 2000 && went.size > 0) break;
  }
  c.close();
  await sleep(1000);
}
srv.close(); process.exit(0);
