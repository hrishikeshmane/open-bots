// A server settings file cut mid-write is set aside as `<file>.cut-<time>` and the start goes on
// with defaults (#195). Under the always-on service that notice reaches only the log, so status and
// Settings › Diagnostics list the file until the person deletes it.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { setAsideCut } from "../src/pidFile.mjs";
import { setAsideFiles } from "../src/setAside.mjs";

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), "openbots-set-aside-"));

describe("setAsideFiles", () => {
  it("lists what setAsideCut kept, with when, oldest first, until the file is deleted", () => {
    const dir = scratch();
    try {
      const settings = path.join(dir, "userdata", "settings.json");
      fs.mkdirSync(path.dirname(settings));
      assert.deepEqual(setAsideFiles([settings]), [], "nothing set aside");
      fs.writeFileSync(settings, '{"cut');
      const first = setAsideCut(settings, { now: new Date("2026-12-14T21:00:00.123Z") });
      fs.writeFileSync(settings, '{"cut again');
      const second = setAsideCut(settings, { now: new Date("2026-12-14T21:00:00.123Z") });
      fs.writeFileSync(settings, "{}");
      fs.writeFileSync(path.join(dir, "userdata", "settings.json.tmp-1"), "{");
      fs.mkdirSync(path.join(dir, "userdata", "settings.json.cut-a-folder"));
      assert.deepEqual(setAsideFiles([settings, path.join(dir, "nowhere", "x.json")]), [
        { file: first, of: settings, at: "2026-12-14T21:00:00.123Z" },
        { file: second, of: settings, at: "2026-12-14T21:00:00.123Z" },
      ]);
      fs.rmSync(first);
      fs.rmSync(second);
      assert.deepEqual(setAsideFiles([settings]), [], "cleared once the person deletes them");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a name it can't read a time from is still listed", () => {
    const dir = scratch();
    try {
      const settings = path.join(dir, "settings.json");
      fs.writeFileSync(`${settings}.cut-by-hand`, "{");
      assert.deepEqual(setAsideFiles([settings]), [{ file: `${settings}.cut-by-hand`, of: settings, at: null }]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
