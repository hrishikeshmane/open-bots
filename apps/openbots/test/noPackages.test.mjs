// A clone whose packages aren't installed (a new one, or its node_modules were removed while OpenBots
// runs): the commands a person needs there still work. The launcher has no npm dependencies; the kits
// that have some load where they are used (kit.mjs requireKit), never as the CLI itself loads.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import { kitFile, PACKAGED } from "../src/kit.mjs";
import { scratchDir } from "./scratch.mjs";
import { baseEnv } from "./standInServer.mjs";

const BIN = path.resolve(import.meta.dirname, "..", "bin", "openbots.mjs");

describe("without installed packages", { skip: PACKAGED }, () => {
  const base = fs.realpathSync(scratchDir("openbots-no-packages-"));
  // Every package's name fails to resolve, as with no node_modules anywhere.
  const hook = path.join(base, "noPackages.mjs");
  fs.writeFileSync(
    hook,
    `import { isBuiltin, registerHooks } from "node:module";
registerHooks({
  resolve(name, context, next) {
    if (isBuiltin(name) || /^(?:[./#]|[a-z]+:)/.test(name)) return next(name, context);
    throw Object.assign(new Error("Cannot find package '" + name + "'"), { code: "ERR_MODULE_NOT_FOUND" });
  },
});
`,
  );
  const env = { ...baseEnv(), OPEN_BOTS_HOME: path.join(base, "state"), OPEN_BOTS_DEV_DIR: path.join(base, "dev") };
  const node = (...args) => spawnSync(process.execPath, ["--import", hook, ...args], { env, encoding: "utf8", timeout: 60_000 });

  it("(witness) a kit that needs one can't load", () => {
    const loaded = node("--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(kitFile("t3-adapter/providerEnv")).href)})`);
    assert.notEqual(loaded.status, 0);
    assert.match(loaded.stderr, /Cannot find package '@t3tools\/shared/);
  });

  for (const [args, says] of [
    [["--help"], /Usage: openbots <command>/],
    [["--version"], /^openbots \d/],
    [["stop"], /not running/],
    [["status"], /isn't set up on this computer yet/],
  ]) {
    it(`\`openbots ${args.join(" ")}\` works`, () => {
      const ran = node(BIN, ...args);
      assert.match(ran.stdout + ran.stderr, says);
      assert.doesNotMatch(ran.stderr, /Cannot find package/);
    });
  }
});
