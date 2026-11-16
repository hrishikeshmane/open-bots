// Loaded with `node --import ./test/standInPath.mjs --test …` (the package.json test script, check.mjs,
// package-e2e's suite): stand-in `claude` and `codex` go first on PATH, so no test reaches the host's
// own (QA MVP: a control server's codex-bots ensure ran the PATH `codex sandbox … -- true` 18 times a
// run). They answer `--version` and fail anything else; a test that needs a CLI writes its own.
// Once per run: the test files' processes inherit the PATH.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

if (!process.env.OPEN_BOTS_TEST_STAND_INS) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-test-stand-ins-"));
  for (const [name, version] of [["claude", "2.1.296 (Claude Code)"], ["codex", "codex-cli 0.200.0"]]) {
    fs.writeFileSync(path.join(dir, name), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "${version}"; exit 0; fi\necho "stand-in ${name}: no provider in the launcher's tests" >&2\nexit 97\n`, { mode: 0o755 });
  }
  process.env.OPEN_BOTS_TEST_STAND_INS = dir;
  // No launcher a test starts reads the owner's own Claude Code settings (sandbox.mjs ownerProviderEnvironment).
  process.env.OPEN_BOTS_CLAUDE_SETTINGS = path.join(dir, "no-claude-settings.json");
  process.env.PATH = `${dir}${path.delimiter}${process.env.PATH ?? ""}`;
  process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
}

// macOS: a test's state root under the temp dir is too long for Claude, so its Bots temp root goes
// to a short folder of its own (paths.mjs botTmpRoot): here, one for the whole run, removed after it.
if (process.platform === "darwin" && !process.env.OPEN_BOTS_SHORT_TMP_DIR) {
  const dir = fs.mkdtempSync("/private/tmp/o");
  process.env.OPEN_BOTS_SHORT_TMP_DIR = dir;
  process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
}
