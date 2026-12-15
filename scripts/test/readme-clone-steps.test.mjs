// The clone steps in the README and the install guide get `openbots` onto this terminal's PATH between
// `npm run install-cli` and `openbots setup` (mac-2: a Mac's PATH has no ~/.local/bin, so the next
// command was "command not found").
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..", "..");

describe("the clone steps put ~/.local/bin on PATH before `openbots setup`", () => {
  for (const file of ["README.md", "docs/guide/install.md"]) {
    it(file, () => {
      const blocks = [...fs.readFileSync(path.join(ROOT, file), "utf8").matchAll(/```sh\n([\s\S]*?)```/g)].map((match) => match[1].split("\n"));
      const steps = blocks.find((lines) => lines.some((line) => line.startsWith("npm run install-cli")));
      assert.ok(steps, `${file} has the clone steps`);
      const install = steps.findIndex((line) => line.startsWith("npm run install-cli"));
      const setup = steps.findIndex((line) => line.startsWith("openbots setup"));
      const pathLine = steps.findIndex((line) => line.startsWith('export PATH="$HOME/.local/bin:$PATH"'));
      assert.ok(install < pathLine && pathLine < setup, `${file}: the PATH line comes after install-cli and before openbots setup`);
    });
  }
});
