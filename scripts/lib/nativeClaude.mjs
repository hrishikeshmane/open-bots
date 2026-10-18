// The native Claude Code binary for offline checks (verify:mcp-pins, verify:bots-offline).
// A wrapper (a launcher script some installs put in front of `claude`) can set up its own
// routing, e.g. Bedrock, so a run through it could reach a real provider instead of a local stub:
// only a native binary (or Claude's own node entry point) is run.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { nativeBinaryProblem } from "../../apps/openbots/src/paths.mjs";
import { hostSetting } from "./hostSettings.mjs";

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

const onPath = (name) => {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
    const real = realOf(path.join(dir, name));
    if (real) return real;
  }
  return null;
};

/**
 * Native binaries, newest first: `$OPEN_BOTS_CLAUDE_NATIVE` (or host.env's: hostSettings.mjs), then Claude's installer's
 * (~/.local/share/claude/versions/<v>), then the `claude` on PATH unless it is a wrapper.
 */
export function nativeCandidates() {
  const home = os.homedir();
  const out = [];
  const named = hostSetting("OPEN_BOTS_CLAUDE_NATIVE");
  if (typeof named === "string" && nativeBinaryProblem(named) === null) out.push(named);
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
  const fromPath = onPath("claude");
  if (fromPath && !isWrapper(fromPath)) out.push(fromPath);
  return out;
}

/** `{ path, version }` of the native binary (`flag` or the newest candidate), or `{ error }`. */
export function findNativeClaude(flag) {
  const claude = flag ?? nativeCandidates()[0];
  if (!claude) return { error: "no native Claude Code binary found (the `claude` on PATH is a wrapper); pass --claude <path to the native binary>" };
  const resolved = realOf(claude) ?? onPath(claude);
  if (resolved === null) return { error: `no Claude Code at ${claude} (pass --claude <path>)` };
  if (isWrapper(resolved)) return { error: `${claude} resolves to a wrapper (${resolved}), which may route to a real provider; pass --claude <the native binary>` };
  const version = spawnSync(resolved, ["--version"], { encoding: "utf8" });
  if (version.status !== 0) return { error: `no Claude Code at ${resolved} (pass --claude <path>)` };
  return { path: resolved, version: version.stdout.trim() };
}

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
