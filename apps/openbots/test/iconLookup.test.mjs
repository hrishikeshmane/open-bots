// A name lookup can't hold the launcher's exit (boundedLookup.mjs), and the app icon fetch, the one
// lookup a page starts on its own, goes through it (executorIcons.mjs iconFetch).
//
// The exit checks run a child that stands for the launcher on a network whose DNS never answers:
// its DNS servers are a socket here that reads every query and answers none, and its system lookup
// (`dns.lookup`, getaddrinfo in the thread pool) is a thread pool job that does not end, as a
// getaddrinfo does until the resolver gives up. The child starts an icon fetch, then exits (stubDns.mjs exitHeld).
import assert from "node:assert/strict";
import * as dgram from "node:dgram";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import { boundedLookup } from "../src/boundedLookup.mjs";
import { exitHeld } from "./stubDns.mjs";

const here = path.dirname(new URL(import.meta.url).pathname);

/** A DNS server on 127.0.0.1: `answer(name, type)` returns "drop", "nxdomain" or an IPv4 address for A (AAAA: no records). */
async function dnsServer(answer) {
  const socket = dgram.createSocket("udp4");
  const asked = [];
  socket.on("message", (query, from) => {
    // The question: labels from byte 12, then type and class.
    const labels = [];
    let at = 12;
    while (query[at] !== 0) {
      labels.push(query.subarray(at + 1, at + 1 + query[at]).toString());
      at += query[at] + 1;
    }
    const type = query.readUInt16BE(at + 1) === 1 ? "A" : query.readUInt16BE(at + 1) === 28 ? "AAAA" : "other";
    const name = labels.join(".");
    asked.push(`${type} ${name}`);
    const what = answer(name, type);
    if (what === "drop") return;
    const question = query.subarray(12, at + 5);
    const header = Buffer.alloc(12);
    query.copy(header, 0, 0, 2);
    const records = what !== "nxdomain" && type === "A" ? [what] : [];
    header.writeUInt16BE(what === "nxdomain" ? 0x8183 : 0x8180, 2);
    header.writeUInt16BE(1, 4);
    header.writeUInt16BE(records.length, 6);
    const bodies = records.map((address) => Buffer.concat([Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4]), Buffer.from(address.split(".").map(Number))]));
    socket.send(Buffer.concat([header, question, ...bodies]), from.port, from.address);
  });
  await new Promise((resolve) => socket.bind(0, "127.0.0.1", resolve));
  return { server: `127.0.0.1:${socket.address().port}`, asked, close: () => new Promise((resolve) => socket.close(resolve)) };
}

/** A system lookup that must not be asked: it answers with an error the test then sees. */
const noSystemLookup = (host, options, callback) => callback(Object.assign(new Error(`the system lookup was asked for ${host}`), { code: "SYSTEM_ASKED" }));

const lookupOnce = (lookup, host, options) => new Promise((resolve) => lookup(host, options, (error, address, family) => resolve({ error, address, family })));

describe("boundedLookup: a lookup on the event loop, with one deadline", () => {
  let dns;
  before(async () => {
    dns = await dnsServer((name) => (name === "icons.test" ? "127.0.0.9" : name === "gone.test" ? "nxdomain" : "drop"));
  });
  after(() => dns.close());

  it("answers from the DNS servers as dns.lookup does (one address, or all)", { timeout: 20_000 }, async () => {
    const lookup = boundedLookup({ servers: [dns.server], systemLookup: noSystemLookup });
    assert.deepEqual(await lookupOnce(lookup, "icons.test", {}), { error: null, address: "127.0.0.9", family: 4 });
    const all = await new Promise((resolve) => lookup("icons.test", { all: true }, (error, list) => resolve({ error, list })));
    assert.deepEqual(all, { error: null, list: [{ address: "127.0.0.9", family: 4 }] });
    assert.deepEqual(await lookupOnce(lookup, "10.1.2.3", 0), { error: null, address: "10.1.2.3", family: 4 }, "an address is never looked up");
    assert.ok(!dns.asked.some((line) => line.endsWith("10.1.2.3")));
  });

  it("gives up at its deadline when DNS never answers, and never asks the system's lookup then", { timeout: 20_000 }, async () => {
    const lookup = boundedLookup({ servers: [dns.server], timeoutMs: 300, systemLookup: noSystemLookup });
    const started = Date.now();
    const { error } = await lookupOnce(lookup, "catalog.executor.sh", {});
    assert.equal(error?.code, "ETIMEOUT", "a timeout is no answer to ask the system's lookup again");
    // c-ares' own first timeout is 2 s or more: well past the deadline.
    assert.ok(Date.now() - started < 1500, `gave up after ${Date.now() - started} ms`);
    assert.ok(dns.asked.includes("A catalog.executor.sh"), "it asked the DNS server it was given");
  });

  it("asks the system's lookup (a hosts file entry) when DNS says the name does not exist", { timeout: 20_000 }, async () => {
    const calls = [];
    const lookup = boundedLookup({ servers: [dns.server], systemLookup: (host, options, callback) => (calls.push(host), callback(null, "127.0.0.5", 4)) });
    assert.deepEqual(await lookupOnce(lookup, "gone.test", {}), { error: null, address: "127.0.0.5", family: 4 });
    assert.deepEqual(calls, ["gone.test"]);
  });

  it("asks the system's lookup when no DNS server listens or none is set (it may reach one another way)", { timeout: 20_000 }, async () => {
    const closed = await new Promise((resolve) => {
      const socket = dgram.createSocket("udp4");
      socket.bind(0, "127.0.0.1", () => {
        const { port } = socket.address();
        socket.close(() => resolve(`127.0.0.1:${port}`));
      });
    });
    for (const servers of [[closed], []]) {
      const calls = [];
      const lookup = boundedLookup({ servers, systemLookup: (host, options, callback) => (calls.push(host), callback(null, "127.0.0.6", 4)) });
      assert.deepEqual(await lookupOnce(lookup, "elsewhere.test", {}), { error: null, address: "127.0.0.6", family: 4 }, JSON.stringify(servers));
      assert.deepEqual(calls, ["elsewhere.test"]);
    }
  });
});

describe("the app icon fetch can't hold the launcher's exit", () => {
  let dns;
  let root;
  before(async () => {
    dns = await dnsServer(() => "drop");
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-iconexit-")));
  });
  after(async () => {
    await dns.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  /** Runs readIcon with `fetchImpl` (null: its own) in a child that exits once it asks for the name (stubDns.mjs). */
  const exitAfterIconFetch = (name, fetchImpl) => {
    const state = path.join(root, name);
    fs.mkdirSync(state);
    const src = (file) => JSON.stringify(pathToFileURL(path.join(here, "../src", file)).href);
    return exitHeld(root, name, {
      dnsServerAddress: dns.server,
      asked: () => dns.asked.includes("A catalog.executor.sh"),
      env: { OPEN_BOTS_DEV_APP_ICONS_URL: undefined },
      start: `const { readIcon } = await import(${src("control/executorIcons.mjs")});
const { controlPaths } = await import(${src("control/config.mjs")});
const { resolveLayout } = await import(${src("paths.mjs")});
const paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: ${JSON.stringify(state)} } }), { home: ${JSON.stringify(root)} });
readIcon(paths, "4a255e631f5e08a0.svg"${fetchImpl === null ? "" : `, { fetchImpl: ${fetchImpl} }`}).catch(() => {});`,
    });
  };

  it("control: the same fetch with the system's lookup (the global fetch) holds the exit", { timeout: 20_000 }, async () => {
    const run = await exitAfterIconFetch("global-fetch", "globalThis.fetch");
    assert.equal(run.held, true, `the child exited ${run.exitMs} ms after process.exit: this check can't see a held exit`);
  });

  it("readIcon's own fetch: the child exits as soon as it asks", { timeout: 20_000 }, async () => {
    const run = await exitAfterIconFetch("icon-fetch", null);
    assert.equal(run.held, false, "process.exit waited for a lookup in the thread pool");
    assert.ok(dns.asked.includes("A catalog.executor.sh"), "the icon's name went to the DNS servers, not the system's lookup");
  });
});
