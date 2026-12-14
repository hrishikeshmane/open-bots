#!/usr/bin/env node
// What a person's proxy sees of OpenBots (by hand, not in CI; docs/dev/qa.md "Behind a proxy").
// A CONNECT proxy on 127.0.0.1 (scripts/lib/recordingProxy.mjs) that forwards to the real hosts and
// writes one JSON line per connection to `--log`: the CONNECT target, whether it carried a
// Proxy-Authorization, and the bytes each way; a plain (non-CONNECT) request is refused and logged
// too, with whether it carried an Authorization header. It never logs a header's value.
//
//   node scripts/qa/proxy-record.mjs --port 6860 --log /tmp/proxy.jsonl     # runs until stopped (kill <pid>)
//   node scripts/qa/proxy-record.mjs --summary /tmp/proxy.jsonl             # what it saw, and the checks
//
// Then run OpenBots with HTTPS_PROXY=http://127.0.0.1:<port> (setup with an empty
// OPEN_BOTS_CACHE_DIR, a start on a fresh state dir, a pairing link, a tools install) and read the
// summary: only download hosts, never this computer (127.0.0.1, localhost, ::1), no plain request.
import * as fs from "node:fs";
import { parseArgs } from "node:util";

import { startRecordingProxy } from "../lib/recordingProxy.mjs";

const { values } = parseArgs({ options: { port: { type: "string" }, log: { type: "string" }, summary: { type: "string" } } });

const LOOPBACK = /^(127\.|localhost|\[?::1\]?|\[?::ffff:127\.|\[?::ffff:7f)/i;

if (values.summary) {
  const entries = fs
    .readFileSync(values.summary, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line));
  const byTarget = new Map();
  for (const entry of entries) {
    const key = `${entry.kind} ${entry.target}`;
    const sum = byTarget.get(key) ?? { connections: 0, up: 0, down: 0, auth: 0, refused: 0, errors: new Set() };
    sum.connections += 1;
    sum.up += entry.up ?? 0;
    sum.down += entry.down ?? 0;
    if (entry.auth) sum.auth += 1;
    if (entry.refused) sum.refused += 1;
    if (entry.error) sum.errors.add(entry.error);
    byTarget.set(key, sum);
  }
  console.log(`${entries.length} connections, ${byTarget.size} targets`);
  for (const [key, sum] of [...byTarget].sort((a, b) => b[1].down - a[1].down)) {
    console.log(`  ${key}  x${sum.connections}  up ${sum.up} B  down ${sum.down} B${sum.auth ? `  with proxy sign-in x${sum.auth}` : ""}${sum.refused ? `  refused x${sum.refused}` : ""}${sum.errors.size ? `  errors ${[...sum.errors].join(",")}` : ""}`);
  }
  const loopback = entries.filter((entry) => LOOPBACK.test(String(entry.target).replace(/^https?:\/\//, "")) || LOOPBACK.test(String(entry.host ?? "")));
  const plain = entries.filter((entry) => entry.kind !== "connect");
  console.log(`checks: to this computer ${loopback.length} (want 0), plain requests ${plain.length} (want 0), with an Authorization header ${plain.filter((entry) => entry.authorization).length} (want 0)`);
  process.exit(loopback.length === 0 && plain.length === 0 ? 0 : 1);
}

if (!values.port || !values.log) {
  console.error("usage: proxy-record.mjs --port <port> --log <file.jsonl> | --summary <file.jsonl>");
  process.exit(2);
}
const log = fs.openSync(values.log, "a", 0o600);
const proxy = await startRecordingProxy({
  port: Number(values.port),
  onRecord: (entry) => fs.writeSync(log, `${JSON.stringify({ ...entry, auth: entry.auth ? true : false })}\n`),
});
console.log(`recording proxy on ${proxy.url} (pid ${process.pid}), log ${values.log}`);
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => proxy.close().then(() => process.exit(0)));
