// The pnpm arguments `node scripts/ws.mjs <script> [package…] [-- args…]` runs.
//
// pnpm passes everything after the script's name to the script, a `--` included: with one in
// front, `node scripts/ws.mjs test @open-bots/bot-web -- src/a.test.tsx` ran
// `vp test run --passWithNoTests -- src/a.test.tsx`, and vitest ignores what follows `--`, so the
// whole suite ran instead of the one file. The args after our `--` go on as they are.

/**
 * @param {ReadonlyArray<string>} argv the command line after `node scripts/ws.mjs`
 * @param {ReadonlyArray<{ readonly name: string }>} skipped opt-in packages that aren't installed (used only when no package is named)
 */
export function wsPnpmArgs(argv, skipped = []) {
  const [script, ...rest] = argv;
  if (!script) return null;
  const separator = rest.indexOf("--");
  const packages = separator === -1 ? rest : rest.slice(0, separator);
  const extra = separator === -1 ? [] : rest.slice(separator + 1);
  const skip = packages.length > 0 ? [] : skipped;
  const filters = [...(packages.length > 0 ? packages : ["@open-bots/*"]).map((name) => `--filter=${name}`), ...skip.map(({ name }) => `--filter=!${name}`)];
  return { skipped: skip, args: [...filters, "--workspace-concurrency=1", "--reporter-hide-prefix", "run", "--if-present", script, ...extra] };
}

/**
 * Sorts the packages `ws.mjs` was given. The launcher and the desktop app are installed with npm
 * in their own folders (`"openBots": { "overlay": false }`), so pnpm's filter never finds them, and
 * with `--if-present` a filter that matches nothing ran nothing and exited 0: a command that
 * silently tests nothing. A named package is ours inside the workspace, one of those outside it,
 * or a mistake that stops the run by name. A filter pattern (`*`, `!`, `{`, a path) is pnpm's.
 *
 * @param {ReadonlyArray<string>} argv the command line after `node scripts/ws.mjs`
 * @param {{ readonly inside: ReadonlyArray<string>, readonly outside: ReadonlyArray<{ readonly dir: string, readonly names: ReadonlyArray<string> }> }} known
 */
export function sortWsPackages(argv, known) {
  const [, ...rest] = argv;
  const separator = rest.indexOf("--");
  const named = separator === -1 ? rest : rest.slice(0, separator);
  const extra = separator === -1 ? [] : rest.slice(separator + 1);
  const pattern = (name) => /[*!{}]/.test(name) || name.startsWith(".") || name.startsWith("/");
  const inside = [];
  const outside = [];
  const unknown = [];
  for (const name of named) {
    const out = known.outside.find((entry) => entry.names.includes(name));
    if (out) outside.push(out);
    else if (pattern(name) || known.inside.includes(name)) inside.push(name);
    else unknown.push(name);
  }
  return { inside, outside, unknown, extra };
}

/**
 * The node arguments that run an outside package's tests, as `npm run check` runs them: every file
 * under its test/, or the files given after `--` (paths under the package).
 *
 * @param {"apps/openbots" | "apps/desktop"} dir
 * @param {ReadonlyArray<string>} files
 * @param {ReadonlyArray<string>} listed the package's test/*.test.mjs, sorted
 */
export function outsideTestArgs(dir, files, listed) {
  const tests = files.length > 0 ? [...files] : listed.map((name) => `test/${name}`);
  // The launcher's tests run as on a stranger's host (a scratch HOME, stand-ins, the live ports refused).
  return dir === "apps/openbots" ? ["--import", "./test/standInPath.mjs", "--test", ...tests] : ["--test", ...tests];
}
