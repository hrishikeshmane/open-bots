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
