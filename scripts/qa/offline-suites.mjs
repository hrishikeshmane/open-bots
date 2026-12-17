#!/usr/bin/env node
// The offline safety suites on a throwaway runner (docs/dev/qa.md "The offline safety suites"),
// run by the nightly workflow (.github/workflows/e2e-nightly.yml, job `safety`). Two commands:
//
//   node scripts/qa/offline-suites.mjs install --into <dir> [--only claude|codex]
//     Claude Code through the launcher's own installer (providerInstall.mjs: the stable release,
//     its manifest signed by the pinned release key, the binary's size and sha256 from it) into
//     `<dir>/claude/bin/claude`, and Codex at the version the pinned server installs, from the
//     archive and sha256 that server pins (vendor/t3code/.../CodexInstallation.ts, its size too)
//     into `<dir>/codex/bin/codex`, for this computer's platform (linux-x64, darwin-arm64, ...).
//     `--only` installs one of the two (the macOS leg needs no Codex: its suites are Linux's).
//     Nothing runs before its check passes. Prints the versions.
//
//   node scripts/qa/offline-suites.mjs run --log <file> [--summary <file>] -- <suite command…>
//     Runs one suite, its output to the terminal and to `<file>`, then reads its header (the lines
//     before the first check: the Claude, Codex, browser and sandbox tools it found) and its
//     SKIP lines. A run passes only when the suite exits 0 AND printed no SKIP line: a run with
//     skips is not a pass, whatever its exit code. Appends the header, the summary line and every
//     FAIL and SKIP line, masked (e2e-artifacts.mjs `scrub`), to `--summary` (the job's step summary).
//
// No secret and no model call: the suites use local stubs. Downloads are public and checked.
import { spawn, spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { leftovers, scrub } from "./e2e-artifacts.mjs";
import { removeState } from "./removeState.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const say = (line) => process.stdout.write(`[offline-suites] ${line}\n`);
const CHECK_LINE = /^(PASS|FAIL|INFO|SKIP|N\/A|RETRY|NOTE)\b/u;

/** The Codex the pinned server installs on this platform: `{ version, url, sha256, archiveBytes }`, or null. */
export function pinnedCodexRelease(source, key = `${process.platform}-${process.arch}`) {
  const block = new RegExp(`"${key.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}":\\s*\\{([^}]*)\\}`, "u").exec(source)?.[1];
  if (block === undefined) return null;
  const field = (name) => new RegExp(`${name}:\\s*"([^"]+)"`, "u").exec(block)?.[1] ?? null;
  const bytes = /archiveBytes:\s*(\d+)/u.exec(block)?.[1];
  const release = { version: field("version"), url: field("url"), sha256: field("sha256"), archiveBytes: bytes === undefined ? null : Number(bytes) };
  if (release.version === null || release.url === null || !/^[0-9a-f]{64}$/u.test(release.sha256 ?? "") || !release.url.startsWith("https://github.com/openai/codex/releases/download/")) return null;
  return release;
}

/**
 * What a suite's output says: its header (the lines before the first check line), its summary
 * (the last line), and its FAIL and SKIP lines. `passed` only when it exited 0 and skipped nothing.
 */
export function readSuiteOutput(text, exitCode) {
  // Some suites print every line after an `[openbots] ` prefix ("[openbots] SKIP  …"): read past it.
  const lines = text
    .split("\n")
    .map((line) => line.replace(/\s+$/u, "").replace(/^\[openbots\] /u, ""))
    .filter((line) => line !== "");
  const first = lines.findIndex((line) => CHECK_LINE.test(line));
  const header = first === -1 ? lines : lines.slice(0, first);
  const skips = lines.filter((line) => line.startsWith("SKIP"));
  const fails = lines.filter((line) => line.startsWith("FAIL") || line.startsWith("RETRY FAIL"));
  const summary = lines.filter((line) => !CHECK_LINE.test(line)).at(-1) ?? "";
  return { header, summary, skips, fails, exitCode, passed: exitCode === 0 && skips.length === 0 };
}

async function download(url, file, { sha256, bytes }) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok || response.body === null) throw new Error(`${url}: HTTP ${response.status}`);
  const hash = crypto.createHash("sha256");
  const out = fs.createWriteStream(file, { mode: 0o600 });
  let size = 0;
  for await (const chunk of response.body) {
    hash.update(chunk);
    size += chunk.length;
    if (!out.write(chunk)) await new Promise((resolve) => out.once("drain", resolve));
  }
  await new Promise((resolve, reject) => out.end((error) => (error ? reject(error) : resolve())));
  const got = hash.digest("hex");
  if (got !== sha256) throw new Error(`${url}: sha256 ${got}, pinned ${sha256}`);
  if (bytes !== null && size !== bytes) throw new Error(`${url}: ${size} bytes, pinned ${bytes}`);
}

/** Which providers `install --only <name>` installs: both without it, else that one (null: not a provider). */
export function installSet(only) {
  if (only === undefined) return ["claude", "codex"];
  return only === "claude" || only === "codex" ? [only] : null;
}

async function install(into, only) {
  const root = path.resolve(into);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const set = installSet(only);
  if (set === null) throw new Error(`install --only ${only}: claude or codex`);
  if (set.includes("claude")) await installClaudeInto(root);
  if (set.includes("codex")) await installCodexInto(root);
}

async function installClaudeInto(root) {
  const { installClaude } = await import(path.join(REPO, "apps/openbots/src/providerInstall.mjs"));
  const claude = await installClaude({ cliDir: path.join(root, "claude") });
  say(`claude ${claude.version} at ${claude.path} (the stable release, manifest signature, size and sha256 checked)`);
}

async function installCodexInto(root) {
  const source = fs.readFileSync(path.join(REPO, "vendor/t3code/apps/server/src/provider/CodexInstallation.ts"), "utf8");
  const release = pinnedCodexRelease(source);
  if (release === null) throw new Error(`no pinned Codex release for ${process.platform}-${process.arch} in the server's CodexInstallation.ts`);
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), "offline-suites-codex-"));
  try {
    const archive = path.join(staging, "codex.tar.gz");
    await download(release.url, archive, { sha256: release.sha256, bytes: release.archiveBytes });
    const target = path.join(root, "codex");
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target, { recursive: true, mode: 0o700 });
    const untar = spawnSync("tar", ["-xzf", archive, "-C", target, "--no-same-owner"], { encoding: "utf8" });
    if (untar.status !== 0) throw new Error(`tar: ${untar.stderr.trim()}`);
    const bin = path.join(target, "bin", "codex");
    const version = spawnSync(bin, ["--version"], { encoding: "utf8", env: { PATH: process.env.PATH ?? "", HOME: staging } });
    if (version.status !== 0 || !version.stdout.includes(release.version)) throw new Error(`${bin} --version: ${(version.stdout + version.stderr).trim() || `exit ${version.status}`}`);
    say(`codex ${release.version} at ${bin} (the server's pinned archive, sha256 and size checked)`);
  } finally {
    removeState(staging);
  }
}

async function run(log, summaryFile, command) {
  if (command.length === 0) throw new Error("run: no suite command after --");
  const out = fs.createWriteStream(log);
  const child = spawn(command[0], command.slice(1), { stdio: ["ignore", "pipe", "pipe"] });
  let text = "";
  const take = (stream, to) =>
    stream.on("data", (chunk) => {
      text += chunk;
      to.write(chunk);
      out.write(chunk);
    });
  take(child.stdout, process.stdout);
  take(child.stderr, process.stderr);
  const exitCode = await new Promise((resolve) => child.on("close", (code, signal) => resolve(code ?? (signal ? 128 : 1))));
  await new Promise((resolve) => out.end(resolve));
  const result = readSuiteOutput(text, exitCode);
  const verdict = result.passed ? "PASS" : result.skips.length > 0 && exitCode === 0 ? "NOT A PASS (it skipped checks)" : `FAIL (exit ${exitCode})`;
  const report = [
    `### ${scrub(path.basename(command.find((part) => part.includes("verify-")) ?? command.join(" ")))}: ${verdict}`,
    "",
    "Header:",
    "```",
    ...result.header.map(scrub),
    "```",
    `Summary: ${scrub(result.summary)}`,
    `Exit ${exitCode}; ${result.skips.length} skipped, ${result.fails.length} failed lines`,
    ...(result.fails.length + result.skips.length > 0 ? ["```", ...[...result.fails, ...result.skips].map((line) => scrub(line.slice(0, 400))), "```"] : []),
    "",
  ].join("\n");
  say(`${verdict}: ${result.summary}`);
  // The step summary is public: masked as the nightly's uploads are, and withheld if a secret's
  // shape is still in it (the suites use decoys and stubs only, so none should be).
  const left = leftovers(report);
  if (summaryFile) fs.appendFileSync(summaryFile, left.length === 0 ? `${report}\n` : `### ${verdict}\n\nThe summary was withheld: it still held ${left.join(", ")}.\n\n`);
  return result.passed ? 0 : exitCode === 0 ? 2 : exitCode;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [sub, ...rest] = process.argv.slice(2);
  const dash = rest.indexOf("--");
  const own = dash === -1 ? rest : rest.slice(0, dash);
  const { values } = parseArgs({ args: own, options: { into: { type: "string" }, only: { type: "string" }, log: { type: "string" }, summary: { type: "string" } } });
  try {
    if (sub === "install" && values.into) await install(values.into, values.only);
    else if (sub === "run" && values.log) process.exitCode = await run(values.log, values.summary ?? null, dash === -1 ? [] : rest.slice(dash + 1));
    else {
      process.stderr.write("usage: offline-suites.mjs install --into <dir> [--only claude|codex] | run --log <file> [--summary <file>] -- <command…>\n");
      process.exitCode = 2;
    }
  } catch (error) {
    process.stderr.write(`[offline-suites] ${error?.message ?? error}\n`);
    process.exitCode = 1;
  }
}
