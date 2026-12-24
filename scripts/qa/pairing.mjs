// One-time bot-web pairing links for QA scripts that leave no origins behind.
//
// The shared control API (:4779) answers CORS only for the bot-web origins in
// <state>/control/origins.json, and `openbots pair --web-port N` adds N there for good. A link
// needs only the bearer (`pair --no-origins`) when N is already allowed (the launcher's own
// bot-web, or another QA run's) or when the script pairs with a control-API sidecar, which
// allows its bot-web in memory (scripts/qa/control-sidecar.mjs). Otherwise `pair` adds N, and
// the origin this run added is removed again (`pair --forget-origin N`) when the process exits.
// Concurrent runs on the same web port: the first one to finish removes what it added.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { devRoot } from "../lib/ownHome.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const openbots = path.join(repo, "apps/openbots/bin/openbots.mjs");
const SHARED_CONTROL_PORT = "4779";

function allowedOrigins(stateRoot) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(stateRoot, "control", "origins.json"), "utf8"));
    return Array.isArray(parsed?.origins) ? parsed.origins : [];
  } catch {
    return [];
  }
}

/**
 * `link()` prints a fresh pairing (the `openbots pair` output, a secret: never log it) for
 * `webPort`; origins it had to add are forgotten on exit (or by `cleanup()`).
 */
export function makePairing({ webPort, env = process.env, stateRoot = path.resolve(env.OPEN_BOTS_DEV_DIR ?? devRoot()) }) {
  const port = String(webPort);
  const sidecar = (env.OPEN_BOTS_CONTROL_PORT ?? SHARED_CONTROL_PORT) !== SHARED_CONTROL_PORT;
  let added = false;
  const cleanup = () => {
    if (!added) return;
    added = false;
    try {
      execFileSync(process.execPath, [openbots, "--dev", "pair", "--forget-origin", port], { encoding: "utf8", env, stdio: ["ignore", "ignore", "inherit"] });
    } catch {
      process.stderr.write(`[qa] could not forget the bot-web origin for :${port}; run: npm run t3 -- pair --forget-origin ${port}\n`);
    }
  };
  process.once("exit", cleanup);
  return {
    link() {
      const bearerOnly = sidecar || allowedOrigins(stateRoot).includes(`http://127.0.0.1:${port}`);
      const output = execFileSync(process.execPath, [openbots, "--dev", "pair", "--web-port", port, ...(bearerOnly ? ["--no-origins"] : [])], { encoding: "utf8", env });
      if (!bearerOnly) added = true;
      return output;
    },
    cleanup,
  };
}
