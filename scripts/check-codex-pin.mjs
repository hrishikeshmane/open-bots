#!/usr/bin/env node
// `npm run codex:check [-- --strict]`: is the installed Codex the binary `npm run
// verify:codex-bots-offline` last passed on (codexVerify.mjs)? While it isn't, Codex Bots' command
// cards offer Allow once only. `npm run check` runs this as a notice after every check; --strict
// exits 1 on a mismatch (CI, or before a release). No model, no Codex run: a stat, and a hash of
// the binary only when the stat changed.
import { resolveLayout } from "../apps/openbots/src/paths.mjs";
import { controlPaths } from "../apps/openbots/src/control/config.mjs";
import { codexEnvironment, resolveCodex } from "../apps/openbots/src/control/codexBotsConfig.mjs";
import { codexVerifyStatus } from "../apps/openbots/src/control/codexVerify.mjs";

const strict = process.argv.includes("--strict");
if (resolveCodex(process.env.PATH ?? "") === null) {
  console.log("[openbots] codex: not installed (Codex Bots need it; nothing to pin)");
  process.exit(0);
}
let worst = "verified";
for (const dev of [true, false]) {
  const layout = resolveLayout({ dev });
  const paths = controlPaths(layout);
  // With the `$HOME` the instance runs with (the dedicated one), as the launcher resolves it.
  const codex = resolveCodex(process.env.PATH ?? "", { home: paths.serverHome });
  const status = codexVerifyStatus(paths.controlDir, codex, { environment: codexEnvironment(paths, { pastStop: true }) });
  if (status.stamp === null && status.state === "unverified" && dev === false) continue; // no prod install here
  const where = dev ? "dev" : "prod";
  if (status.state === "verified") console.log(`[openbots] codex (${where}): ${status.binary} passed the offline suite (${status.stamp?.codexVersion ?? "?"}, ${status.stamp?.passedAt ?? "?"})`);
  else {
    worst = status.state;
    console.log(`[openbots] codex (${where}): ${status.reason}. Codex Bots offer Allow once only until \`npm run verify:codex-bots-offline\` passes.`);
  }
}
process.exit(strict && worst !== "verified" ? 1 : 0);
