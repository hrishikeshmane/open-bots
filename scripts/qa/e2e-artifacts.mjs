#!/usr/bin/env node
// What a run of e2e-all.mjs leaves for upload (.github/workflows/e2e-nightly.yml; uploaded artifacts
// are public): results.md and results.json, and for each script that failed or timed out its logs and
// its screenshots folder. Text is copied with every pairing secret and credential masked (a pairing
// link's `#token=`/`controlTicket=`, a Bearer header, bot-kit `secrets`' shapes); then every copied
// text file is read again and the run refuses (exit 1, naming the file) if one still holds any.
// Images are copied as they are: they show the app on the CI runner, never a link or a token.
//
//   node scripts/qa/e2e-artifacts.mjs --from DIR --to UPLOAD
import * as fs from "node:fs";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { findSecretKinds, redactBearer, redactSecrets } from "../../packages/bot-kit/src/secrets/index.ts";

/** A pairing link's secrets (scripts/qa/walk.mjs hides the first the same way). */
// …and the typed pairing code `openbots pair` prints beside the link ("pairing code (one-time, valid
// 5 minutes): <code>", "or type its pairing code: <code> on the app's Connect page").
const PAIRING = [/([#&?]token=)[^\s"'&)\\]+/gu, /([#&?]controlTicket=)[^\s"'&)\\]+/gu, /(pairing code[^:\n]{0,40}:\s*)[^\s"'…]+/giu];
const TEXT = /\.(?:log|md|json|txt|html)$/u;

/** `text` with every pairing secret and credential masked. */
export function scrub(text) {
  let out = text;
  for (const pattern of PAIRING) out = out.replace(pattern, "$1…");
  return redactSecrets(redactBearer(out));
}

/** What `text` still holds that must never be uploaded (an empty list: nothing). */
export function leftovers(text) {
  const found = [...findSecretKinds(text)];
  for (const pattern of PAIRING) for (const match of text.matchAll(new RegExp(pattern.source, "gu"))) if (!match[0].endsWith("…")) found.push("pairing link");
  // bot-kit's own mask changes the text only where a bearer is still in it.
  if (redactBearer(text) !== text) found.push("bearer");
  return found;
}

function copy(from, to, written) {
  const stat = fs.statSync(from);
  if (stat.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) copy(path.join(from, name), path.join(to, name), written);
    return;
  }
  if (!stat.isFile()) return;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  if (TEXT.test(from)) {
    fs.writeFileSync(to, scrub(fs.readFileSync(from, "utf8")));
    written.push(to);
  } else fs.copyFileSync(from, to);
}

/** Copies a run's results and its failing scripts' logs and screenshots from `from` to `to`; returns the files left with a secret (none: safe to upload). */
export function collect(from, to) {
  fs.mkdirSync(to, { recursive: true });
  const written = [];
  for (const name of ["results.md", "results.json"]) if (fs.existsSync(path.join(from, name))) copy(path.join(from, name), path.join(to, name), written);
  const results = fs.existsSync(path.join(from, "results.json")) ? JSON.parse(fs.readFileSync(path.join(from, "results.json"), "utf8")) : [];
  const rows = Array.isArray(results) ? results : (results.results ?? []);
  for (const row of rows) {
    if (row.status !== "fail" && row.status !== "timeout" && row.status !== "quarantined") continue;
    const base = String(row.script).replace(/\.(?:ts|mjs)$/u, "");
    for (const name of fs.readdirSync(from)) {
      if (name === base || name.startsWith(`${base}.`)) copy(path.join(from, name), path.join(to, name), written);
    }
  }
  return written.flatMap((file) => {
    const kinds = leftovers(fs.readFileSync(file, "utf8"));
    return kinds.length === 0 ? [] : [`${path.relative(to, file)}: ${[...new Set(kinds)].join(", ")}`];
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = parseArgs({ options: { from: { type: "string" }, to: { type: "string" } } });
  if (!values.from || !values.to) {
    process.stderr.write("usage: node scripts/qa/e2e-artifacts.mjs --from DIR --to UPLOAD\n");
    process.exit(2);
  }
  const left = collect(path.resolve(values.from), path.resolve(values.to));
  if (left.length > 0) {
    process.stderr.write(`refusing to upload: still holds a secret after masking:\n${left.map((line) => `  ${line}`).join("\n")}\n`);
    fs.rmSync(path.resolve(values.to), { recursive: true, force: true });
    process.exit(1);
  }
  process.stdout.write(`ready to upload: ${path.resolve(values.to)}\n`);
}
