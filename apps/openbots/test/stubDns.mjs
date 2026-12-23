// Stand-ins for a name lookup, so no test reads this host's network, DNS or hosts file:
//   - `dnsServer(answers)`: a DNS server on 127.0.0.1 (UDP) answering A records from `answers`
//     ({ name: address }, read at each query, so a test may change it), NXDOMAIN for other names,
//     no AAAA; with `drop`, it never answers (a network whose DNS packets are dropped);
//   - `systemStyle(answers)`: the shape of `dns.promises.lookup(host, { all: true })` over the same map;
//   - `exitHeld(...)`: runs a child that starts a lookup, calls process.exit once it is under way, and says whether
//     the exit was held (the child still there 2.5 s after it said it was exiting).
import { spawn, spawnSync } from "node:child_process";
import * as dgram from "node:dgram";
import * as fs from "node:fs";
import * as path from "node:path";

import { until } from "./until.mjs";

export async function dnsServer(answers = {}, { drop = false } = {}) {
  const socket = dgram.createSocket("udp4");
  const asked = [];
  socket.on("message", (query, from) => {
    const labels = [];
    let at = 12;
    while (query[at] !== 0) {
      labels.push(query.subarray(at + 1, at + 1 + query[at]).toString());
      at += query[at] + 1;
    }
    const type = query.readUInt16BE(at + 1) === 1 ? "A" : "other";
    const name = labels.join(".").toLowerCase();
    asked.push(`${type} ${name}`);
    if (drop) return;
    const address = Object.hasOwn(answers, name) ? answers[name] : null;
    const records = address !== null && type === "A" ? [address] : [];
    const header = Buffer.alloc(12);
    query.copy(header, 0, 0, 2);
    header.writeUInt16BE(address === null ? 0x8183 : 0x8180, 2);
    header.writeUInt16BE(1, 4);
    header.writeUInt16BE(records.length, 6);
    const bodies = records.map((one) => Buffer.concat([Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4]), Buffer.from(one.split(".").map(Number))]));
    socket.send(Buffer.concat([header, query.subarray(12, at + 5), ...bodies]), from.port, from.address);
  });
  await new Promise((resolve) => socket.bind(0, "127.0.0.1", resolve));
  return { server: `127.0.0.1:${socket.address().port}`, asked, close: () => new Promise((resolve) => socket.close(resolve)) };
}

export const systemStyle = (answers) => async (host) => {
  const name = host.toLowerCase();
  if (!Object.hasOwn(answers, name)) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" });
  return [{ address: answers[name], family: 4 }];
};

/** A system lookup that must not be asked (a bounded lookup whose DNS answered). */
export const noSystemLookup = (host, _options, callback) => callback(Object.assign(new Error(`the system lookup was asked for ${host}`), { code: "SYSTEM_ASKED" }));

/**
 * A child on a network whose DNS never answers (`dnsServerAddress`: a server that drops every
 * query) and whose system lookup never ends (dns.lookup and dns.promises.lookup open a fifo nobody
 * writes: a thread pool job, as getaddrinfo is). The child runs `start` (module code; `systemLookup`
 * is the old default's shape, `dnsPromises.lookup(host, { all: true, verbatim: true })`) and calls
 * process.exit once its lookup is under way, not after a fixed wait a busy machine outruns: `asked()`
 * says one left the process (the DNS server saw the query, a lookup child started), and the child
 * itself says when the system's took a thread. Neither within 10 s, or a child that ends first,
 * throws. `held`: still there 2.5 s after its process.exit; it is then let go by writing the fifo.
 * `env`: extra variables for the child (a NODE_OPTIONS preload reaches its own children).
 */
export async function exitHeld(root, name, { dnsServerAddress, start, asked, env = {} }) {
  const fifo = path.join(root, `${name}.fifo`);
  if (spawnSync("mkfifo", [fifo]).status !== 0) throw new Error(`mkfifo ${fifo} failed`);
  const script = path.join(root, `${name}.mjs`);
  fs.writeFileSync(
    script,
    `import { createRequire, syncBuiltinESMExports } from "node:module";
import * as http from "node:http";
import * as path from "node:path";
const require = createRequire(import.meta.url);
const dns = require("node:dns");
const dnsPromises = require("node:dns/promises");
const fs = require("node:fs");
dns.setServers([${JSON.stringify(dnsServerAddress)}]);
// The pool takes its jobs in order: the second one done, the first (the lookup) has its thread.
const { open, stat } = fs;
const hang = () => {
  open(${JSON.stringify(fifo)}, "r", () => {});
  stat(${JSON.stringify(root)}, () => process.stdout.write("looking\\n"));
};
dns.lookup = hang;
dnsPromises.lookup = () => new Promise(() => hang());
dns.promises.lookup = dnsPromises.lookup;
syncBuiltinESMExports();
const systemLookup = (host) => dnsPromises.lookup(host, { all: true, verbatim: true });
process.stdin.once("data", () => { process.stdout.write("exiting\\n"); process.exit(0); });
${start}
`,
  );
  const child = spawn(process.execPath, [script], { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, ...env } });
  let said = "";
  let ended = null;
  const exited = new Promise((resolve) => child.once("exit", () => resolve((ended = Date.now()))));
  const exiting = new Promise((resolve) => child.stdout.setEncoding("utf8").on("data", (chunk) => (said += chunk).includes("exiting") && resolve(Date.now())));
  try {
    await until("the child's lookup starts", () => {
      if (ended !== null) throw new Error("the child ended before it looked anything up");
      return said.includes("looking") || asked();
    });
  } catch (error) {
    child.kill("SIGKILL");
    throw error;
  }
  child.stdin.write("exit\n");
  const saidAt = await Promise.race([exiting, exited]);
  const first = await Promise.race([exited, new Promise((resolve) => setTimeout(() => resolve(null), 2500))]);
  if (first === null) fs.closeSync(fs.openSync(fifo, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK));
  const at = await exited;
  return { exitMs: at - saidAt, held: first === null };
}
