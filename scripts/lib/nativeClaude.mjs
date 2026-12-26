// The native Claude Code binary for offline checks (verify:mcp-pins, verify:bots-offline).
// A wrapper (a launcher script some installs put in front of `claude`) can set up its own
// routing, e.g. Bedrock, so a run through it could reach a real provider instead of a local stub:
// only a native binary (or Claude's own node entry point) is run.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { cliSearchPath, findOnPath } from "../../apps/openbots/src/control/sandbox.mjs";
import { claudeNativeNote, claudeNativeResolution } from "../../apps/openbots/src/nativeHints.mjs";
import { hostSetting } from "./hostSettings.mjs";
import { realHome, realPath } from "./ownHome.mjs";

/**
 * A wrapper: a file not named as Claude's own (`claude`, `cli.js`, the installer's `<version>`), e.g.
 * a launcher binary every tool name links to, or a script that is not a node entry point
 * (`#!/bin/sh`, `#!/usr/bin/env bash`, …).
 */
export const isWrapper = (real) => {
  if (!/^(claude(\.exe)?|cli\.m?js|\d+\.\d+\.\d+.*)$/.test(path.basename(real))) return true;
  let head = "";
  try {
    const fd = fs.openSync(real, "r");
    try {
      const buffer = Buffer.alloc(128);
      head = buffer.subarray(0, fs.readSync(fd, buffer, 0, buffer.length, 0)).toString("latin1");
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
  if (!head.startsWith("#!")) return false;
  const shebang = head.slice(2).split("\n")[0].trim();
  return !/(^|[\/\s])(node|bun)(\s|$)/.test(shebang);
};

export const realOf = (candidate) => {
  try {
    return fs.realpathSync(candidate);
  } catch {
    return null;
  }
};

const onPath = (name, pathValue = process.env.PATH ?? "") => {
  for (const dir of pathValue.split(path.delimiter).filter(Boolean)) {
    const real = realOf(path.join(dir, name));
    if (real) return real;
  }
  return null;
};

/**
 * Native binaries, in order: `$OPEN_BOTS_CLAUDE_NATIVE` (or host.env's: hostSettings.mjs), a hint:
 * stale (a version manager's update removed it), the newest sibling version, what a wrapper
 * `claude` on PATH is seen to run, Claude's installer's newest (nativeHints.mjs, said on stderr);
 * then Claude's installer's (~/.local/share/claude/versions/<v>), newest first, then the `claude`
 * on PATH unless it is a wrapper.
 */
export function nativeCandidates({ env = process.env, home = realHome(env), say = (line) => process.stderr.write(`${line}\n`) } = {}) {
  const out = [];
  const named = hostSetting("OPEN_BOTS_CLAUDE_NATIVE", env);
  if (typeof named === "string") {
    const resolution = claudeNativeResolution({ ...env, OPEN_BOTS_CLAUDE_NATIVE: named }, { home, pathValue: realPath(env) });
    // Say it: a host.env pin to a binary an update removed silently fell back to an older Claude
    // (QA 2026-10-19: 2.1.296 gone, 2.1.282 found, and verify:rooms-offline failed on it).
    const note = claudeNativeNote(resolution);
    if (note !== null) say(`[openbots] ${note}`);
    if (resolution.path !== null) out.push(resolution.path);
  }
  for (const [dir, file] of [[path.join(home, ".local", "share", "claude", "versions"), null]]) {
    let names = [];
    try {
      names = fs.readdirSync(dir).filter((name) => /^\d+\.\d+\.\d+/.test(name) && !name.endsWith(".json") && !name.endsWith(".bak"));
    } catch {
      continue;
    }
    names.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const name of names) {
      const candidate = file ? path.join(dir, name, file) : path.join(dir, name);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) out.push(candidate);
    }
  }
  const fromPath = onPath("claude", realPath(env));
  if (fromPath && !isWrapper(fromPath)) out.push(fromPath);
  return [...new Set(out)];
}

/** `{ path, version }` of the native binary (`flag` or the newest candidate), or `{ error }`. */
export function findNativeClaude(flag) {
  const claude = flag ?? nativeCandidates()[0];
  if (!claude) return { error: "no native Claude Code binary found (the `claude` on PATH is a wrapper); pass --claude <path to the native binary>" };
  const resolved = realOf(claude) ?? onPath(claude);
  if (resolved === null) return { error: `no Claude Code at ${claude} (pass --claude <path>)` };
  if (isWrapper(resolved)) return { error: `${claude} resolves to a wrapper (${resolved}), which may route to a real provider; pass --claude <the native binary>` };
  // Never with the person's own home: only the version is asked.
  const version = spawnSync(resolved, ["--version"], { encoding: "utf8", env: { PATH: [path.dirname(process.execPath), "/usr/bin", "/bin"].join(path.delimiter), HOME: "/nonexistent", CLAUDE_CONFIG_DIR: "/nonexistent" } });
  if (version.status !== 0) return { error: `no Claude Code at ${resolved} (pass --claude <path>)` };
  return { path: resolved, version: version.stdout.trim() };
}

/**
 * Where an offline suite makes its scratch host: the temp folder, unless that is inside the login
 * user's real home (a TMPDIR set there). Claude reads memory and rules from every folder above its
 * working folder, so a scratch host inside the home puts the person's own ~/.claude and ~/CLAUDE.md
 * above every session, and a control run without the exclusions would read them (seen on macOS
 * with TMPDIR in the home: the person's rules loaded and their skills listed). Then /tmp (its real
 * path), or null when that is in the home too and the suite must refuse.
 */
export function scratchBaseOutsideHome({ tmpdir = os.tmpdir(), home = realHome(), real = realOf } = {}) {
  const homeReal = real(home) ?? path.resolve(home);
  const inHome = (dir) => {
    const relative = path.relative(homeReal, dir);
    return !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`);
  };
  for (const base of [tmpdir, "/tmp"]) {
    const dir = real(base);
    if (dir !== null && !inHome(dir)) return dir;
  }
  return null;
}

/** The header line a suite prints for where it made its scratch host (a run's page shows it was outside the home). */
export const scratchHeader = (base, { home = realHome(), real = realOf } = {}) => `scratch host under ${base}, outside the home (${real(home) ?? home})`;

/**
 * A fresh environment for an offline session (nothing inherited): the first-party API at a local
 * stub, Bedrock and Vertex off, so no model request can leave the host.
 */
export function offlineEnv({ pathValue, home, configDir, apiUrl, extra = {} }) {
  return {
    PATH: pathValue,
    HOME: home,
    SHELL: "/bin/bash",
    LANG: "C.UTF-8",
    CLAUDE_CONFIG_DIR: configDir,
    ANTHROPIC_API_KEY: "sk-ant-offline-check-not-a-key",
    ANTHROPIC_BASE_URL: apiUrl,
    CLAUDE_CODE_USE_BEDROCK: "0",
    CLAUDE_CODE_USE_VERTEX: "0",
    CLAUDE_CODE_MAX_RETRIES: "0",
    DISABLE_TELEMETRY: "1",
    DISABLE_AUTOUPDATER: "1",
    DISABLE_ERROR_REPORTING: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    ...extra,
  };
}

/**
 * A directory to put first on PATH so that `claude` IS the native binary. The installer names its
 * binary by version (`…/versions/2.1.282`), so the binary's own folder on PATH gives no `claude` at
 * all and the next one on PATH wins: a wrapper that routes to a real provider (a run on this
 * machine found a vendor wrapper on PATH that routes to a hosted model). Makes `<dir>/claude` a link to the
 * native binary and checks that `claude` resolves to it on `pathValue`; throws otherwise.
 */
export function nativeClaudeBin(nativePath, dir, pathValue) {
  fs.mkdirSync(dir, { recursive: true });
  const link = path.join(dir, "claude");
  fs.rmSync(link, { force: true });
  fs.symlinkSync(nativePath, link);
  const found = spawnSync("sh", ["-c", "command -v claude"], { encoding: "utf8", env: { PATH: `${dir}${path.delimiter}${pathValue}` } }).stdout.trim();
  if (realOf(found) !== realOf(nativePath)) throw new Error(`\`claude\` on PATH is ${found || "missing"}, not the native ${nativePath}: refusing (a wrapper may reach a real provider)`);
  return dir;
}

/**
 * `env` (the server's) as it is while the launcher finds a `claude` with it; else with a folder that
 * holds the native one this run already found last on its PATH, so the Bots' PATH built from it is
 * the one a host with Claude Code has. `added`: that folder (`dir`, made then), or null.
 */
export function serverWithClaude(env, nativePath, dir, { home = realHome(env) } = {}) {
  if (findOnPath("claude", cliSearchPath(env.PATH ?? "", home)) !== null) return { env, added: null };
  nativeClaudeBin(nativePath, dir, "/usr/bin:/bin");
  fs.chmodSync(dir, 0o755);
  return { env: { ...env, PATH: [env.PATH, dir].filter(Boolean).join(path.delimiter) }, added: dir };
}

/**
 * `pathValue`, the launcher's own PATH for the Bots, as it is: throws unless the `claude` it finds is the
 * native binary. Register claude-bots with this PATH and no other: the launcher's look
 * (control/providerPickup.mjs, 5 s after its start and every 30 s) puts its own back, and T3 ends every
 * turn of an instance it rewrites ("The provider event stream closed unexpectedly").
 */
export function launcherClaudePath(nativePath, pathValue) {
  const found = spawnSync("/bin/sh", ["-c", "command -v claude"], { encoding: "utf8", env: { PATH: pathValue } }).stdout.trim();
  if (found === "" || realOf(found) !== realOf(nativePath)) throw new Error(`\`claude\` on the launcher's PATH for the Bots is ${found || "missing"}, not the native ${nativePath}: refusing (a wrapper may reach a real provider)`);
  return pathValue;
}

/** The line that opens Claude Code's list of deferred tools, and the one that takes some back. */
const DEFERRED_LIST = /^The following deferred tools are (now available|no longer available)\b[^\n]*:$/;
const TOOL_NAME = /^[A-Za-z0-9_.:-]+$/;

/**
 * The tools one request of a Claude Code session offers the model, by name: the request's `tools`,
 * plus the tools its text names as deferred, less those a later text says are no longer available.
 * Claude Code 2.1.335 and later send MCP tools that way: by name in a "The following deferred tools
 * are now available via ToolSearch" text, their schemas loaded on demand, so `tools` alone holds
 * none of them. Reads the system prompt and each message's own text, in order, never a tool result.
 */
export function offeredTools(body) {
  const offered = new Set();
  for (const tool of Array.isArray(body?.tools) ? body.tools : []) if (typeof tool?.name === "string") offered.add(tool.name);
  const texts = [];
  const take = (content) => {
    if (typeof content === "string") texts.push(content);
    else if (Array.isArray(content)) for (const block of content) if (block?.type === "text" && typeof block.text === "string") texts.push(block.text);
  };
  take(body?.system);
  for (const message of Array.isArray(body?.messages) ? body.messages : []) take(message?.content);
  for (const text of texts) {
    let mode = null;
    for (const line of text.split("\n")) {
      const opens = DEFERRED_LIST.exec(line.trim());
      if (opens) mode = opens[1] === "now available" ? "add" : "remove";
      else if (mode !== null && TOOL_NAME.test(line.trim())) mode === "add" ? offered.add(line.trim()) : offered.delete(line.trim());
      else mode = null;
    }
  }
  return [...offered];
}
