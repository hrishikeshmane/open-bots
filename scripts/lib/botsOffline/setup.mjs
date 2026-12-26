// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): the caller's proxy, the arguments, the say/SKIP counter, the Mac and Claude preconditions.
// Runs once when the suite imports it, before the check groups. Only the suite and its parts import it.
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";
import { MAC_DEV_TOOLS_MISSING, macDeveloperTools } from "../../../apps/openbots/src/macDevTools.mjs";
import { resolveLayout } from "../../../apps/openbots/src/paths.mjs";
import { fail, log } from "../common.mjs";
import { findNativeClaude } from "../nativeClaude.mjs";
import { realHome } from "../ownHome.mjs";
import { parsePortRange, portPicker } from "../offlineSandbox.mjs";
import { rerunWithoutCallerProxy } from "../callerProxy.mjs";

// The caller's proxy settings are not this suite's (it reaches listeners on this machine only): when
// any is set it says so first, in its header, and runs again without them (scripts/lib/callerProxy.mjs).
{
  const rerun = rerunWithoutCallerProxy({ say: (line) => (process.argv.includes("--json") ? process.stderr.write(`[openbots] ${line}\n`) : console.log(`[openbots] ${line}`)) });
  if (rerun !== null) process.exit(rerun);
}
/** The dev root of the person whose computer this is, also when the run has a home of its own. */
export const realLayout = resolveLayout({ dev: true, home: realHome() });
const devTools = path.join(realLayout.toolsDir, "bin");
export const { values } = parseArgs({
  options: {
    claude: { type: "string", default: process.env.CLAUDE_BIN },
    tools: { type: "string", default: devTools },
    json: { type: "boolean", default: false },
    // Debugging: keep the scratch host (its path is printed) and a Claude debug log per session in it.
    keep: { type: "boolean", default: false },
    // `--ports <from>-<to>`: this run's own listeners take ports from that range, in order (else any free port).
    ports: { type: "string" },
  },
});
export const nextPort = portPicker(parsePortRange(values.ports));
/** This Mac's first LAN (non-internal IPv4) address, or null: (n)'s stand-in for "another host" that stays on this machine. */
export const macLanAddress = () => Object.values(os.networkInterfaces()).flat().find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address ?? null;
// --json: progress on stderr, `{ ok, checks: [{ id, name, ok, detail }] }` on stdout (verify:bots-permissions reads it).
const sayLine = values.json ? (message) => process.stderr.write(`[openbots] ${message}\n`) : log;
/** Checks not run for a missing prerequisite (each printed as SKIP with its reason; the summary counts them). */
export let skipped = 0;
export const say = (message) => {
  if (message.startsWith("SKIP")) skipped += 1;
  sayLine(message);
};
// A Mac without Apple's command line tools: /usr/bin/git, which the checks run in a Bot's shell, is a
// stand-in that offers to install them and fails (and /usr/bin/python3 too, unless another python3
// is on PATH; macDevTools.mjs). Known from the developer dir, never from whether python3 ran. Not
// applicable here, and not a pass.
if (process.platform === "darwin" && macDeveloperTools().state === "missing") {
  fail(`N/A on this Mac, not a pass: the checks run python3 and git in a Bot's shell, and ${MAC_DEV_TOOLS_MISSING}, then run this again`, 2);
}
export const native = findNativeClaude(values.claude);
if (native.error) fail(native.error, 2);
say(`Claude Code ${native.version} (${native.path})`);
