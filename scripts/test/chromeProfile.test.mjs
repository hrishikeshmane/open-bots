// scripts/qa/chromeProfile.mjs removeChromeProfile: a QA browser's profile and the one-instance
// folder a full Chrome made for it in the temp dir both go.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { removeChromeProfile } from "../qa/chromeProfile.mjs";

const make = (prefix) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

test("removes the profile and the Chrome singleton folder its links point into", () => {
  const singleton = make("com.google.Chrome.");
  const profile = make("open-bots-qa-");
  fs.writeFileSync(path.join(singleton, "SingletonCookie"), "1");
  fs.symlinkSync(path.join(singleton, "SingletonSocket"), path.join(profile, "SingletonSocket"));
  fs.symlinkSync(path.join(singleton, "SingletonCookie"), path.join(profile, "SingletonCookie"));
  removeChromeProfile(profile);
  assert.equal(fs.existsSync(profile), false);
  assert.equal(fs.existsSync(singleton), false, "the singleton folder was left in the temp dir");
});

test("never follows a link into a folder that is not Chrome's singleton folder", () => {
  const other = make("not-chrome-");
  const profile = make("open-bots-qa-");
  fs.writeFileSync(path.join(other, "keep"), "1");
  fs.symlinkSync(path.join(other, "keep"), path.join(profile, "SingletonSocket"));
  removeChromeProfile(profile);
  assert.equal(fs.existsSync(profile), false);
  assert.equal(fs.existsSync(path.join(other, "keep")), true);
  fs.rmSync(other, { recursive: true, force: true });
});

test("a profile with no singleton links is removed as it is", () => {
  const profile = make("open-bots-qa-");
  fs.mkdirSync(path.join(profile, "Default"));
  const removed = [];
  removeChromeProfile(profile, { remove: (dir) => (removed.push(dir), fs.rmSync(dir, { recursive: true, force: true })) });
  assert.deepEqual(removed, [profile]);
});
