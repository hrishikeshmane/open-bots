#!/usr/bin/env node
// `npm run install-cli [-- --dir DIR] [--force] [--uninstall]`: puts `openbots` on your PATH for
// good (fresh-install QA FI-08). Writes DIR/openbots (default ~/.local/bin, on PATH on most
// distros): a small sh shim that runs THIS checkout's launcher with the `node` on your PATH. Move
// the checkout and run it again. It never replaces a file it did not write (--force does), and
// `--uninstall` removes only its own shim.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { fail, log, repoRoot } from "./lib/common.mjs";

export const SHIM_MARKER = "# openbots shim, written by `npm run install-cli`";

/** A word for sh, single-quoted (a path with $, ` or quotes stays literal). */
const shQuote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;

/** The shim's text for a launcher at `launcher`. */
export function shimText(launcher) {
  return [
    "#!/bin/sh",
    SHIM_MARKER,
    `# runs ${launcher}; remove with \`npm run install-cli -- --uninstall\``,
    'command -v node >/dev/null 2>&1 || { echo "openbots: node is not on PATH (OpenBots needs Node 24)" >&2; exit 127; }',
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
    if (!fs.existsSync(file)) log(`nothing to remove: ${file} does not exist`);
    else if (!isOurs(file)) fail(`${file} was not written by install-cli; left alone`);
    else {
      fs.rmSync(file);
      log(`removed ${file}`);
    }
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
  else log(`${dir} is not on your PATH: add \`export PATH="${dir}:$PATH"\` to your shell's rc file (~/.bashrc, ~/.zshrc), then open a new shell`);
}
