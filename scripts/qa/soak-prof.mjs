#!/usr/bin/env node
// A CPU profile of a soak's launcher for hours, to name each block the soak's probe sees
// (scripts/qa/soak-probe.mjs). Two modes:
//
//   node scripts/qa/soak-prof.mjs attach --pid PID --expect supervisor.mjs --out DIR --minutes 130 \
//     [--chunk-seconds 60] [--interval-us 1000] [--inspect-port 9229]
//   node scripts/qa/soak-prof.mjs read --out DIR [--over 50] [--samples SOAK_OUT/samples.jsonl]
//
// attach: opens the process's inspector (SIGUSR1, loopback only), checks the inspector's target is
// the process named, puts a profiler INSIDE it (an in-process inspector session: chunks of
// --chunk-seconds written to DIR/chunk-NNNN.cpuprofile, each chunk's own cost in DIR/chunks.jsonl),
// then closes the inspector again, so the port is held for about a second and no outside session
// stays connected. The in-process profiler stops by itself after --minutes, or with the process.
// A chunk's stop, stringify and write run on the launcher's thread between two chunks (so never
// inside a profile; its cost is in chunks.jsonl); `read` names a probe answer that fell in that gap.
//
// read: every block over --over ms in every chunk (profileBlocks in soak-lib.mjs), with its wall
// time, the functions that spent it and its stack; with --samples, each probe answer over 50 ms is
// matched to the profile block it fell in. Writes DIR/blocks.json and DIR/blocks.md.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { profileBlocks } from "./soak-lib.mjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    pid: { type: "string" },
    expect: { type: "string" },
    out: { type: "string" },
    minutes: { type: "string", default: "130" },
    "chunk-seconds": { type: "string", default: "60" },
    "interval-us": { type: "string", default: "1000" },
    "inspect-port": { type: "string", default: "9229" },
    over: { type: "string", default: "50" },
    samples: { type: "string" },
  },
});
const mode = positionals[0];
if (!values.out) throw new Error("--out DIR is required");
const out = path.resolve(values.out);

if (mode === "attach") {
  const pid = Number(values.pid);
  const port = Number(values["inspect-port"]);
  if (!Number.isInteger(pid) || !values.expect) throw new Error("attach needs --pid and --expect (a piece of the process's command line)");
  if ([3773, 3774].includes(port)) throw new Error("not that port");
  const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ");
  if (!cmdline.includes(values.expect)) throw new Error(`process ${pid} is \`${cmdline}\`, not one with ${values.expect}`);
  // Who listens on the port: the inspector must be this process's (an earlier attach may have left it open).
  const holder = () => {
    const line = execFileSync("ss", ["-ltnpH", `sport = :${port}`], { encoding: "utf8" }).trim();
    return line === "" ? null : Number(/pid=(\d+)/.exec(line)?.[1] ?? -1);
  };
  const before = holder();
  if (before !== null && before !== pid) throw new Error(`port ${port} is held by another process (${before}); try later`);
  fs.mkdirSync(out, { recursive: true, mode: 0o700 });
  if (before === null) process.kill(pid, "SIGUSR1");
  let target = null;
  for (let tries = 0; tries < 50 && target === null; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const now = holder();
    if (now === null) continue;
    if (now !== pid) throw new Error(`the inspector on ${port} is process ${now}'s, not ${pid}'s`);
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    if (list.length !== 1) throw new Error(`the inspector on ${port} lists ${list.length} targets`);
    target = list[0];
  }
  if (target === null) throw new Error(`no inspector came up on 127.0.0.1:${port} for ${pid}`);
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let nextId = 1;
  const pending = new Map();
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id !== undefined && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = nextId++;
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
  const config = { out, until: Date.now() + Number(values.minutes) * 60_000, chunkMs: Number(values["chunk-seconds"]) * 1000, interval: Number(values["interval-us"]) };
  const installer = `(() => {
    const inspector = process.getBuiltinModule("node:inspector");
    const fsp = process.getBuiltinModule("node:fs/promises");
    const config = ${JSON.stringify(config)};
    const session = new inspector.Session();
    session.connect();
    const post = (method, params = {}) => new Promise((resolve, reject) => session.post(method, params, (error, result) => (error ? reject(error) : resolve(result))));
    let n = 0;
    const round = async () => {
      const wallStart = Date.now();
      const monoStartUs = Number(process.hrtime.bigint() / 1000n);
      await post("Profiler.start");
      await new Promise((resolve) => setTimeout(resolve, config.chunkMs).unref());
      const t0 = performance.now();
      const wallStop = Date.now();
      const { profile } = await post("Profiler.stop");
      const t1 = performance.now();
      const text = JSON.stringify({ ...profile, wallStart, monoStartUs });
      const t2 = performance.now();
      const name = "chunk-" + String(n).padStart(4, "0") + ".cpuprofile";
      await fsp.writeFile(config.out + "/" + name, text, { mode: 0o600 });
      await fsp.appendFile(config.out + "/chunks.jsonl", JSON.stringify({ n, name, wallStart, wallStop, stopMs: t1 - t0, stringifyMs: t2 - t1, bytes: text.length }) + "\\n");
      n += 1;
      if (Date.now() < config.until) round().catch((error) => fsp.appendFile(config.out + "/chunks.jsonl", JSON.stringify({ error: String(error) }) + "\\n"));
      else session.disconnect();
    };
    post("Profiler.enable").then(() => post("Profiler.setSamplingInterval", { interval: config.interval })).then(round).catch((error) => fsp.appendFile(config.out + "/chunks.jsonl", JSON.stringify({ error: String(error) }) + "\\n"));
    return "profiling";
  })()`;
  const answer = await send("Runtime.evaluate", { expression: installer, returnByValue: true });
  if (answer.result?.result?.value !== "profiling") throw new Error(`the profiler did not start: ${JSON.stringify(answer)}`);
  // Close the inspector from inside (this session goes with it); the in-process session stays.
  socket.send(JSON.stringify({ id: nextId++, method: "Runtime.evaluate", params: { expression: 'process.getBuiltinModule("node:inspector").close(), "closed"' } }));
  await new Promise((resolve) => {
    socket.addEventListener("close", resolve, { once: true });
    setTimeout(resolve, 3000);
  });
  await new Promise((resolve) => setTimeout(resolve, 500));
  const still = new RegExp(`:${port}\\s`).test(execFileSync("ss", ["-ltn"], { encoding: "utf8" }));
  process.stdout.write(`profiling ${pid} into ${out} for ${values.minutes} min in ${values["chunk-seconds"]} s chunks; inspector port ${port} ${still ? "STILL OPEN" : "closed"}\n`);
  process.exit(still ? 1 : 0);
} else if (mode === "read") {
  const overMs = Number(values.over);
  const chunks = fs
    .readFileSync(path.join(out, "chunks.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((chunk) => chunk.name);
  const blocks = [];
  const own = [];
  for (const chunk of chunks) {
    const profile = JSON.parse(fs.readFileSync(path.join(out, chunk.name), "utf8"));
    // The profile's clock is the process's monotonic one (µs); wall time = wallStart + (t - monoStartUs).
    const offsetMs = (profile.startTime - profile.monoStartUs) / 1000;
    own.push({ n: chunk.n, at: new Date(chunk.wallStop).toISOString(), ms: Math.round((chunk.stopMs + chunk.stringifyMs) * 10) / 10, bytes: chunk.bytes });
    for (const block of profileBlocks(profile, { overMs })) {
      const at = chunk.wallStart + offsetMs + block.startMs;
      blocks.push({ at: new Date(at).toISOString(), atMs: at, chunk: chunk.n, ...block });
    }
  }
  let matched = null;
  if (values.samples) {
    const slow = fs
      .readFileSync(values.samples, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .flatMap((sample) => (sample.launcherSlow ?? []).map((entry) => ({ ...entry, load: sample.load })));
    matched = slow.map((entry) => {
      const start = Date.parse(entry.at);
      const hit = blocks.find((block) => block.atMs < start + entry.ms && block.atMs + block.ms > start);
      const gap = chunks.find((chunk, index) => start < (chunks[index + 1]?.wallStart ?? chunk.wallStop + 1000) && start + entry.ms > chunk.wallStop);
      const profiled = chunks.some((chunk) => start >= chunk.wallStart && start <= chunk.wallStop);
      return { ...entry, block: hit ? `${hit.at} ${hit.ms} ms ${hit.functions[0]?.name}` : gap ? "between two chunks (the profiler's own stop and write)" : profiled ? null : "not profiled" };
    });
  }
  const report = { overMs, chunks: chunks.length, profiledMinutes: Math.round(chunks.reduce((sum, chunk) => sum + (chunk.wallStop - chunk.wallStart), 0) / 600) / 100, ownCostMaxMs: Math.max(...own.map((entry) => entry.ms)), blocks, probeSlow: matched };
  fs.writeFileSync(path.join(out, "blocks.json"), `${JSON.stringify(report, null, 2)}\n`);
  const lines = [`# Launcher blocks over ${overMs} ms`, "", `${chunks.length} chunks, ${report.profiledMinutes} min profiled; the profiler's own stop+stringify per chunk: max ${report.ownCostMaxMs} ms.`, ""];
  for (const block of blocks) {
    lines.push(`## ${block.at} ${block.ms} ms (longest sample ${block.longestSampleMs} ms)`);
    for (const entry of block.functions) lines.push(`- ${entry.ms} ms ${entry.name}`);
    lines.push("", "```", ...block.stack, "```", "");
  }
  if (matched) {
    lines.push("## Probe answers over 50 ms", "");
    for (const entry of matched) lines.push(`- ${entry.at} ${entry.ms} ms (load ${entry.load?.toFixed?.(1)}): ${entry.block ?? "no profile block over the bound (the probe's own wait, or under the bound)"}`);
  }
  fs.writeFileSync(path.join(out, "blocks.md"), `${lines.join("\n")}\n`);
  process.stdout.write(`${blocks.length} blocks over ${overMs} ms in ${chunks.length} chunks; ${path.join(out, "blocks.md")}\n`);
} else {
  throw new Error("mode: attach or read");
}
