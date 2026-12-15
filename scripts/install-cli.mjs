#!/usr/bin/env node
// `npm run install-cli [-- --dir DIR] [--force] [--uninstall]`: puts `openbots` on your PATH for
// good (fresh-install QA FI-08). Writes DIR/openbots (default ~/.local/bin, on PATH on most
// distros): a small sh shim that runs THIS checkout's launcher with the `node` on your PATH. Move
// the checkout and run it again. It never replaces a file it did not write (--force does), and
// `--uninstall` removes only its own shim.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { fail, log, repoRoot } from "./lib/common.mjs";

export const SHIM_MARKER = "# openbots shim, written by `npm run install-cli`";

/** A word for sh, single-quoted (a path with $, ` or quotes stays literal). */
const shQuote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;

/**
 * The Node a checkout needs, in words, from the one place that names it: the root package.json's
 * `engines` (`.nvmrc` names the same version; a test keeps them equal).
 */
export function nodeNeeded(root = repoRoot) {
  const range = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).engines?.node ?? "";
  const version = /\d+(?:\.\d+){0,2}/.exec(range)?.[0];
  return version === undefined ? "a newer Node" : `Node ${version} or newer`;
}

/** The shim's text for a launcher at `launcher`. */
export function shimText(launcher, need = nodeNeeded()) {
  return [
    "#!/bin/sh",
    SHIM_MARKER,
    `# runs ${launcher}; remove with \`npm run install-cli -- --uninstall\``,
    `command -v node >/dev/null 2>&1 || { echo "openbots: node is not on PATH (OpenBots needs ${need})" >&2; exit 127; }`,
    `exec node ${shQuote(launcher)} "$@"`,
    "",
  ].join("\n");
}

const isOurs = (file) => {
  try {
    return fs.readFileSync(file, "utf8").includes(SHIM_MARKER);
  } catch {
    return false;
  }
};

/**
 * `--uninstall`: removes only its own shim, and never while this checkout's OpenBots still runs or
 * its service would start it again at boot (the command that stops it would be gone: beta install
 * log). Then says what stays: the state dir and the download cache. `status()` is the launcher's
 * `status --json` (null when it can't be read).
 */
export function uninstallShim({ file, ours, exists, status, remove, cacheDir = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "openbots") }) {
  if (!exists) return { ok: true, lines: [`nothing to remove: ${file} does not exist`] };
  if (!ours) return { ok: false, lines: [], why: `${file} was not written by install-cli; left alone` };
  const now = status();
  if (now?.running === true) return { ok: false, lines: [], why: `OpenBots is still running (supervisor pid ${now.supervisorPid ?? "?"}): run \`openbots stop\` first, then this again` };
  if (now?.service?.installed === true) return { ok: false, lines: [], why: `OpenBots' ${now.service.kind} service (${now.service.name}) would start it again at boot: run \`openbots service uninstall\` first, then this again` };
  remove();
  const lines = [`removed ${file}`];
  if (now === null) lines.push("couldn't read `openbots status`, so whether OpenBots still runs is unknown: `ps -ef | grep supervisor.mjs` shows it");
  if (typeof now?.root === "string") {
    lines.push(`your Bots, chats and sign-ins stay in ${now.root}${fs.existsSync(cacheDir) ? `, downloads in ${cacheDir}` : ""}`);
    lines.push(`to remove them: chmod -R u+w ${shQuote(now.root)} && rm -rf ${shQuote(now.root)}${fs.existsSync(cacheDir) ? ` ${shQuote(cacheDir)}` : ""}`);
  }
  return { ok: true, lines };
}

/**
 * What to do when `dir` is not on PATH, for the person's own shell (`$SHELL`): the file it reads at a
 * new terminal (mac-2: a Mac's zsh was named after ~/.bashrc). Bash on a Mac reads ~/.bash_profile,
 * since Terminal starts a login shell. Another shell, or none: both usual files.
 */
export function pathAdvice(dir, { shell = process.env.SHELL ?? "", platform = process.platform } = {}) {
  const line = `export PATH="${dir}:$PATH"`;
  const name = path.basename(shell);
  if (name === "zsh") return `${dir} is not on your PATH: add \`${line}\` to ~/.zshrc, then open a new terminal`;
  if (name === "bash") return `${dir} is not on your PATH: add \`${line}\` to ${platform === "darwin" ? "~/.bash_profile" : "~/.bashrc"}, then open a new terminal`;
  if (name === "fish") return `${dir} is not on your PATH: add \`fish_add_path ${dir}\` to ~/.config/fish/config.fish, then open a new terminal`;
  return `${dir} is not on your PATH: add \`${line}\` to your shell's rc file (~/.bashrc, ~/.zshrc), then open a new shell`;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  let values;
  try {
    ({ values } = parseArgs({ options: { dir: { type: "string" }, force: { type: "boolean", default: false }, uninstall: { type: "boolean", default: false } } }));
  } catch (error) {
    fail(`${error.message}\nusage: npm run install-cli [-- --dir DIR] [--force] [--uninstall]`);
  }
  const dir = path.resolve(values.dir ?? path.join(os.homedir(), ".local", "bin"));
  const file = path.join(dir, "openbots");
  const launcher = path.join(repoRoot, "apps", "openbots", "bin", "openbots.mjs");
  if (values.uninstall) {
    const status = () => {
      const result = spawnSync(process.execPath, [launcher, "status", "--json"], { encoding: "utf8", timeout: 30_000 });
      try {
        return JSON.parse(result.stdout);
      } catch {
        return null;
      }
    };
    const said = uninstallShim({ file, ours: isOurs(file), exists: fs.existsSync(file), status, remove: () => fs.rmSync(file) });
    for (const line of said.lines) log(line);
    if (!said.ok) fail(said.why);
    process.exit(0);
  }
  if (!fs.existsSync(launcher)) fail(`no launcher at ${launcher}`);
  if (fs.existsSync(file) && !isOurs(file) && !values.force) fail(`${file} exists and was not written by install-cli; pass --force to replace it`);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, shimText(launcher), { mode: 0o755 });
  fs.renameSync(tmp, file);
  log(`wrote ${file} (runs ${launcher})`);
  const onPath = (process.env.PATH ?? "").split(path.delimiter).some((entry) => entry !== "" && path.resolve(entry) === dir);
  if (onPath) log("`openbots --help` lists the commands");
  else log(pathAdvice(dir));
}
