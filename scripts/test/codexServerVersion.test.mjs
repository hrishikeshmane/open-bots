// scripts/lib/codexOffline.mjs: the Codex floor the e2e scripts skip below is the pinned server's own,
// and a failure is called this host's only when an older Codex refused codex-bots' config.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { CODEX_BOTS_MIN_VERSION } from "../../apps/openbots/src/control/codexFloor.mjs";
import { codexOlderThan, oldCodexGap, SERVER_CODEX_VERSION } from "../lib/codexOffline.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const installation = path.join(repo, "vendor/t3code/apps/server/src/provider/CodexInstallation.ts");

test("SERVER_CODEX_VERSION is the Codex the pinned server installs", { skip: fs.existsSync(installation) ? false : "no vendor/t3code checkout (npm run setup)" }, () => {
  const versions = new Set([...fs.readFileSync(installation, "utf8").matchAll(/version:\s*"(\d+\.\d+\.\d+)"/gu)].map((match) => match[1]));
  assert.deepEqual([...versions], [SERVER_CODEX_VERSION]);
});

test("the floor has one copy: the launcher's, which scripts re-export and nothing else spells out", () => {
  assert.equal(SERVER_CODEX_VERSION, CODEX_BOTS_MIN_VERSION);
  const own = path.join(repo, "apps/openbots/src/control/codexFloor.mjs");
  const literal = new RegExp(`["'\`]${CODEX_BOTS_MIN_VERSION.replaceAll(".", "\\.")}["'\`]`, "u");
  const copies = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.(m?js|tsx?)$/u.test(entry.name) && !/\.test\.|\/test\//u.test(file) && file !== own && literal.test(fs.readFileSync(file, "utf8"))) copies.push(path.relative(repo, file));
    }
  };
  for (const dir of ["apps/openbots/src", "apps/openbots/bin", "packages/bot-kit/src", "apps/bot-web/src", "scripts/lib", "scripts/qa"]) if (fs.existsSync(path.join(repo, dir))) walk(path.join(repo, dir));
  assert.deepEqual(copies, []);
});

test("compares by the first three numbers", () => {
  assert.equal(codexOlderThan("0.144.3", "0.166.0"), true);
  assert.equal(codexOlderThan("0.166.0", "0.166.0"), false);
  assert.equal(codexOlderThan("0.175.0", "0.166.0"), false);
  assert.equal(codexOlderThan("1.0.0", "0.166.0"), false);
});

test("a host gap only for an older Codex that refused the config", () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), "codex-gap-"));
  fs.mkdirSync(path.join(state, "logs"));
  const refusal = "Error: Codex App Server process exited with code 1: Error: /x/codex-bots/config.toml:386:27: unknown configuration field `shell_environment_policy`\n";
  fs.writeFileSync(path.join(state, "logs", "server.log"), refusal);
  const old = { bin: "/opt/codex-old/codex", version: "0.144.3" };
  assert.match(oldCodexGap(old, state) ?? "", /Codex 0\.144\.3 .* older than the server's own .*unknown field `shell_environment_policy`/u);
  // A current Codex refusing it is OpenBots' failure, never a skip.
  assert.equal(oldCodexGap({ bin: "/opt/codex/codex", version: SERVER_CODEX_VERSION }, state), null);
  // An old Codex whose run failed for another reason is a failure too.
  fs.writeFileSync(path.join(state, "logs", "server.log"), "Error: something else\n");
  assert.equal(oldCodexGap(old, state), null);
  assert.equal(oldCodexGap(null, state), null);
});

test("the refusal may come from what the server said elsewhere (a provider's probe message), with no server log", () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), "codex-gap-"));
  const message = "Codex app-server provider probe failed: Codex App Server process exited with code 1: Error: /x/config.toml:385:27: unknown configuration field `shell_environment_policy.filters`.";
  assert.match(oldCodexGap({ bin: "/opt/codex-old/codex", version: "0.144.3" }, state, message) ?? "", /unknown field `shell_environment_policy\.filters`/u);
  assert.equal(oldCodexGap({ bin: "/opt/codex/codex", version: "0.175.0" }, state, message), null);
  assert.equal(oldCodexGap({ bin: "/opt/codex-old/codex", version: "0.144.3" }, state, null), null);
});
