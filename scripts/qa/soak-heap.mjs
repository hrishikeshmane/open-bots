#!/usr/bin/env node
// Reads the page's heap snapshots a soak wrote (scripts/qa/soak.mjs --heap-snapshot-minutes):
//
//   node scripts/qa/soak-heap.mjs detached FILE [--top 30]
//       the detached DOM nodes by their opening tag (Chrome names a detached node `<div class=…>`)
//   node scripts/qa/soak-heap.mjs diff A B [--top 30]
//       what B holds more of than A, by type and name: count and self size
//   node scripts/qa/soak-heap.mjs holders FILE REGEX [--paths 3] [--skip REGEX]
//       the shortest strong path from the GC roots to detached nodes whose name matches REGEX
//       (one per distinct holder); --skip leaves out nodes on the way (e.g. 'Inspector|DevToolsSession');
//       --all looks at every node, not only detached ones
//
// A snapshot is read whole (about 100 MB for a 40 MB heap): give Node room, `--max-old-space-size=6000`.
import * as fs from "node:fs";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { top: { type: "string", default: "30" }, paths: { type: "string", default: "3" }, skip: { type: "string" }, all: { type: "boolean", default: false } } });
const [command, ...rest] = positionals;

/** The snapshot's nodes and edges with the field offsets this Chrome wrote. */
export function readSnapshot(file) {
  const snap = JSON.parse(fs.readFileSync(file, "utf8"));
  const meta = snap.snapshot.meta;
  const nf = meta.node_fields;
  const ef = meta.edge_fields;
  const at = {
    NF: nf.length,
    EF: ef.length,
    type: nf.indexOf("type"),
    name: nf.indexOf("name"),
    size: nf.indexOf("self_size"),
    edges: nf.indexOf("edge_count"),
    detached: nf.indexOf("detachedness"),
    edgeType: ef.indexOf("type"),
    edgeName: ef.indexOf("name_or_index"),
    edgeTo: ef.indexOf("to_node"),
  };
  return { snap, at, nodeTypes: meta.node_types[0], edgeTypes: meta.edge_types[0], count: snap.nodes.length / at.NF };
}

const isDetached = ({ snap, at }, index) => at.detached >= 0 && snap.nodes[index * at.NF + at.detached] === 2;
const nameOf = ({ snap, at }, index) => snap.strings[snap.nodes[index * at.NF + at.name]];

function byName(heap, keep = () => true) {
  const out = new Map();
  for (let index = 0; index < heap.count; index += 1) {
    if (!keep(index)) continue;
    const type = heap.nodeTypes[heap.snap.nodes[index * heap.at.NF + heap.at.type]];
    let name = nameOf(heap, index);
    if (/string/.test(type)) name = "(string)";
    const key = `${isDetached(heap, index) ? "DETACHED " : ""}${type} ${String(name).slice(0, 100)}`;
    const entry = out.get(key) ?? { count: 0, size: 0 };
    entry.count += 1;
    entry.size += heap.snap.nodes[index * heap.at.NF + heap.at.size];
    out.set(key, entry);
  }
  return out;
}

function holders(heap, pattern, paths, skip) {
  const { snap, at, edgeTypes } = heap;
  const first = new Uint32Array(heap.count + 1);
  for (let index = 0, edge = 0; index < heap.count; index += 1) {
    first[index] = edge;
    edge += snap.nodes[index * at.NF + at.edges] * at.EF;
    first[index + 1] = edge;
  }
  const parent = new Int32Array(heap.count).fill(-1);
  const via = new Int32Array(heap.count).fill(-1);
  parent[0] = 0;
  const queue = [0];
  for (let q = 0; q < queue.length; q += 1) {
    const from = queue[q];
    for (let edge = first[from]; edge < first[from + 1]; edge += at.EF) {
      const type = edgeTypes[snap.edges[edge + at.edgeType]];
      if (type === "weak" || type === "shortcut") continue;
      const to = snap.edges[edge + at.edgeTo] / at.NF;
      if (parent[to] !== -1 || (skip && skip.test(nameOf(heap, to)))) continue;
      parent[to] = from;
      via[to] = edge;
      queue.push(to);
    }
  }
  const seen = new Set();
  const out = [];
  for (let index = 0; index < heap.count && out.length < paths; index += 1) {
    if ((!values.all && !isDetached(heap, index)) || !pattern.test(nameOf(heap, index)) || parent[index] === -1) continue;
    const chain = [];
    for (let node = index; node !== 0; node = parent[node]) {
      const edge = via[node];
      const type = edgeTypes[snap.edges[edge + at.edgeType]];
      const label = type === "element" || type === "hidden" ? `[${snap.edges[edge + at.edgeName]}]` : snap.strings[snap.edges[edge + at.edgeName]];
      chain.push(`${heap.nodeTypes[snap.nodes[node * at.NF + at.type]]} ${nameOf(heap, node).slice(0, 90)}  <-${type}:${String(label).slice(0, 40)}`);
    }
    const top = chain.slice(-6).join("|");
    if (seen.has(top)) continue;
    seen.add(top);
    out.push({ node: nameOf(heap, index), chain: chain.reverse() });
  }
  return out;
}

const top = Number(values.top);
const table = (rows) => rows.slice(0, top).map(([key, entry]) => `${String(entry.size).padStart(10)} ${String(entry.count).padStart(7)}  ${key}`).join("\n");
if (command === "detached") {
  const heap = readSnapshot(rest[0]);
  const rows = [...byName(heap, (index) => isDetached(heap, index))].sort((a, b) => b[1].count - a[1].count);
  console.log(`detached nodes: ${rows.reduce((sum, [, entry]) => sum + entry.count, 0)}\n${table(rows)}`);
} else if (command === "diff") {
  const [a, b] = [byName(readSnapshot(rest[0])), byName(readSnapshot(rest[1]))];
  const rows = [...b].map(([key, entry]) => [key, { count: entry.count - (a.get(key)?.count ?? 0), size: entry.size - (a.get(key)?.size ?? 0) }]);
  console.log(`by size added:\n${table(rows.sort((x, y) => y[1].size - x[1].size))}\n\nby count added:\n${table(rows.sort((x, y) => y[1].count - x[1].count))}`);
} else if (command === "holders") {
  const found = holders(readSnapshot(rest[0]), new RegExp(rest[1]), Number(values.paths), values.skip ? new RegExp(values.skip) : null);
  for (const { node, chain } of found) console.log(`\n=== ${node.slice(0, 100)}\n  ${chain.join("\n  ")}`);
  if (found.length === 0) console.log("no detached node matches");
} else {
  console.error("usage: soak-heap.mjs detached FILE | diff A B | holders FILE REGEX [--paths N] [--skip REGEX]");
  process.exit(2);
}
