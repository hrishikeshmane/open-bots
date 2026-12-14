#!/usr/bin/env node
// Reads a V8 CPU profile (perf.ts --cpu-profile) of a production build: where the main thread's
// time went, by function, with each minified frame mapped back to its source through the build's
// source maps.
//
//   node scripts/qa/perf-profile.mjs <file.cpuprofile> [--dist apps/bot-web/dist] [--top 40] [--inclusive] [--callers NAME] [--under NAME]
//
// Self time is the time a function itself ran; --inclusive adds a second table of time inside a
// function and everything it called (recursion counted once per stack); --callers NAME adds the
// stacks (four frames up) that time in functions whose label starts with NAME came from; --under NAME
// adds the inclusive time of every function called (at any depth) inside a function whose label
// starts with NAME: where that function's own time went.
import * as fs from "node:fs";
import * as path from "node:path";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { dist: { type: "string", default: "apps/bot-web/dist" }, top: { type: "string", default: "40" }, inclusive: { type: "boolean", default: false }, callers: { type: "string" }, under: { type: "string" } } });
const file = positionals[0];
if (!file) throw new Error("usage: perf-profile.mjs <file.cpuprofile> [--dist DIR] [--top N] [--inclusive]");
const profile = JSON.parse(fs.readFileSync(file, "utf8"));
const top = Number(values.top);

// Base64 VLQ, as source maps write it.
const B64 = new Map([..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"].map((char, index) => [char, index]));
function decodeMappings(mappings) {
  const lines = [];
  let source = 0;
  let sourceLine = 0;
  let sourceColumn = 0;
  let name = 0;
  for (const text of mappings.split(";")) {
    const segments = [];
    let column = 0;
    for (const segment of text.split(",")) {
      if (segment === "") continue;
      const fields = [];
      let value = 0;
      let shift = 0;
      for (const char of segment) {
        const digit = B64.get(char);
        value += (digit & 31) << shift;
        if (digit & 32) shift += 5;
        else {
          fields.push(value & 1 ? -(value >>> 1) : value >>> 1);
          value = 0;
          shift = 0;
        }
      }
      column += fields[0];
      if (fields.length > 1) {
        source += fields[1];
        sourceLine += fields[2];
        sourceColumn += fields[3];
        if (fields.length > 4) name += fields[4];
        segments.push([column, source, sourceLine, sourceColumn, fields.length > 4 ? name : -1]);
      }
    }
    lines.push(segments);
  }
  return lines;
}

const maps = new Map();
function mapFor(url) {
  if (maps.has(url)) return maps.get(url);
  let map = null;
  const pathname = (() => {
    try {
      return new URL(url).pathname;
    } catch {
      return null;
    }
  })();
  const local = pathname === null ? null : path.join(values.dist, pathname);
  if (local !== null && fs.existsSync(`${local}.map`)) {
    const raw = JSON.parse(fs.readFileSync(`${local}.map`, "utf8"));
    map = { sources: raw.sources, names: raw.names ?? [], lines: decodeMappings(raw.mappings) };
  }
  maps.set(url, map);
  return map;
}

/** The source place of a generated (0-based) line and column, or null. */
function original(url, line, column) {
  const map = mapFor(url);
  const segments = map?.lines[line];
  if (!segments || segments.length === 0) return null;
  let found = null;
  for (const segment of segments) {
    if (segment[0] > column) break;
    found = segment;
  }
  if (found === null) return null;
  const source = map.sources[found[1]].replace(/^(\.\.\/)+/, "").replace(/^.*node_modules\/\.pnpm\/[^/]+\/node_modules\//, "~/");
  return `${source}:${found[2] + 1}`;
}

const byId = new Map(profile.nodes.map((node) => [node.id, node]));
const parent = new Map();
for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
const label = (node) => {
  const frame = node.callFrame;
  if (!frame.url) return frame.functionName || `(${frame.functionName || "program"})`;
  const at = original(frame.url, frame.lineNumber, frame.columnNumber);
  return `${frame.functionName || "(anonymous)"} ${at ?? `${path.basename(frame.url)}:${frame.lineNumber + 1}:${frame.columnNumber + 1}`}`;
};

// Sample durations: timeDeltas[i] is the time before sample i.
const callers = new Map();
const self = new Map();
const inclusive = new Map();
const under = new Map();
const total = profile.endTime - profile.startTime;
let idle = 0;
for (let index = 0; index < profile.samples.length; index += 1) {
  const ms = (profile.timeDeltas[index + 1] ?? 0) / 1000;
  const node = byId.get(profile.samples[index]);
  const name = label(node);
  if (node.callFrame.functionName === "(idle)") idle += ms;
  self.set(name, (self.get(name) ?? 0) + ms);
  if (values.callers !== undefined && name.startsWith(values.callers)) {
    const stack = [];
    for (let id = parent.get(node.id); id !== undefined && stack.length < 4; id = parent.get(id)) stack.push(label(byId.get(id)));
    const key = stack.join(" < ");
    callers.set(key, (callers.get(key) ?? 0) + ms);
  }
  if (values.under !== undefined) {
    const stack = [];
    for (let id = node.id; id !== undefined; id = parent.get(id)) stack.push(label(byId.get(id)));
    const at = stack.findIndex((each) => each.startsWith(values.under));
    if (at !== -1) for (const each of new Set(stack.slice(0, at + 1))) under.set(each, (under.get(each) ?? 0) + ms);
  }
  if (values.inclusive) {
    const seen = new Set();
    for (let id = node.id; id !== undefined; id = parent.get(id)) {
      const each = label(byId.get(id));
      if (seen.has(each)) continue;
      seen.add(each);
      inclusive.set(each, (inclusive.get(each) ?? 0) + ms);
    }
  }
}
const busy = total / 1000 - idle;
process.stdout.write(`${path.basename(file)}: ${(total / 1e6).toFixed(2)} s profiled, ${busy.toFixed(0)} ms not idle (${((busy / (total / 1000)) * 100).toFixed(0)}%)\n\nself ms  share  function\n`);
for (const [name, ms] of [...self].sort((a, b) => b[1] - a[1]).slice(0, top)) process.stdout.write(`${ms.toFixed(1).padStart(7)}  ${((ms / busy) * 100).toFixed(1).padStart(5)}%  ${name}\n`);
if (values.inclusive) {
  process.stdout.write("\nincl ms  share  function\n");
  for (const [name, ms] of [...inclusive].sort((a, b) => b[1] - a[1]).slice(0, top)) process.stdout.write(`${ms.toFixed(1).padStart(7)}  ${((ms / busy) * 100).toFixed(1).padStart(5)}%  ${name}\n`);
}
if (values.under !== undefined) {
  process.stdout.write(`\ninside ${values.under} (inclusive ms)\n`);
  for (const [name, ms] of [...under].sort((a, b) => b[1] - a[1]).slice(0, top)) process.stdout.write(`${ms.toFixed(1).padStart(7)}  ${name}\n`);
}
if (values.callers !== undefined) {
  process.stdout.write(`\ncallers of ${values.callers}\n`);
  for (const [stack, ms] of [...callers].sort((a, b) => b[1] - a[1]).slice(0, top)) process.stdout.write(`${ms.toFixed(1).padStart(7)}  ${stack}\n`);
}
