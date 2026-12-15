#!/usr/bin/env node
// What a CI run of calm-shots.ts leaves for upload (e2e-nightly.yml's `calm-audit` job; uploaded artifacts are
// public): rules.json, manifest.json and the run's log, masked as e2e-artifacts.mjs masks them, and
// the pictures of the failing shots only: every shot that broke a taste rule, in each look it was
// shot in, and none that passed. The pictures show the run's own seed data (six template Bots, the
// owner Alex, the computer `openbots-demo`, alex@example.com); every copied text file is read again
// and the run refuses (exit 1, naming the file) if one still holds a secret.
//
//   node scripts/qa/calm-shots-artifacts.mjs --from DIR [--log FILE] --to UPLOAD
import * as fs from "node:fs";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { leftovers, scrub } from "./e2e-artifacts.mjs";

/** The shot files (`<surface>-<size>-<look>.png`) that broke a rule or were not shot "ok". */
export function failingShots(from) {
  const read = (name) => (fs.existsSync(path.join(from, name)) ? JSON.parse(fs.readFileSync(path.join(from, name), "utf8")) : null);
  const files = new Set();
  // A rule names the shot by its counts key, which is the file name without `.png`.
  for (const entry of read("rules.json") ?? []) files.add(`${entry.shot}.png`);
  for (const shot of read("manifest.json")?.shots ?? []) if (shot.status !== "ok") files.add(shot.file);
  return [...files].filter((file) => /^[\w.-]+\.png$/u.test(file) && fs.existsSync(path.join(from, file))).toSorted();
}

/** Copies rules.json, manifest.json, the log and the failing shots' pictures; returns the text files left with a secret (none: safe to upload). */
export function collect(from, to, log = null) {
  fs.mkdirSync(to, { recursive: true });
  const written = [];
  const texts = [
    ["rules.json", path.join(from, "rules.json")],
    ["manifest.json", path.join(from, "manifest.json")],
    ...(log ? [["run.log", log]] : []),
  ];
  for (const [name, file] of texts) {
    if (!fs.existsSync(file)) continue;
    fs.writeFileSync(path.join(to, name), scrub(fs.readFileSync(file, "utf8")));
    written.push(path.join(to, name));
  }
  for (const file of failingShots(from)) fs.copyFileSync(path.join(from, file), path.join(to, file));
  return written.flatMap((file) => {
    const kinds = leftovers(fs.readFileSync(file, "utf8"));
    return kinds.length === 0 ? [] : [`${path.relative(to, file)}: ${[...new Set(kinds)].join(", ")}`];
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = parseArgs({ options: { from: { type: "string" }, to: { type: "string" }, log: { type: "string" } } });
  if (!values.from || !values.to) {
    process.stderr.write("usage: node scripts/qa/calm-shots-artifacts.mjs --from DIR [--log FILE] --to UPLOAD\n");
    process.exit(2);
  }
  const left = collect(path.resolve(values.from), path.resolve(values.to), values.log ? path.resolve(values.log) : null);
  if (left.length > 0) {
    process.stderr.write(`refusing to upload: still holds a secret after masking:\n${left.map((line) => `  ${line}`).join("\n")}\n`);
    fs.rmSync(path.resolve(values.to), { recursive: true, force: true });
    process.exit(1);
  }
  process.stdout.write(`ready to upload: ${path.resolve(values.to)} (${failingShots(path.resolve(values.from)).length} failing shots)\n`);
}
