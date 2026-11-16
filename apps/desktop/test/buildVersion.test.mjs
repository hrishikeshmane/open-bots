import assert from "node:assert/strict";
import { test } from "node:test";

import { isReleaseVersion, newerVersion } from "../../openbots/src/install.mjs";
import { buildVersion } from "../scripts/buildVersion.mjs";
import { setupPlan } from "../src/firstRun.mjs";

const at = (iso) => new Date(iso);

test("a build to try is newer than the installed copy of its version and older than the next release", () => {
  const first = buildVersion("0.6.0-alpha.13", { now: at("2026-11-15T13:45:10Z") });
  const second = buildVersion("0.6.0-alpha.13", { now: at("2026-11-15T13:46:00Z") });
  assert.equal(first, "0.6.0-alpha.13.202611151345");
  assert.ok(isReleaseVersion(first), "it names a version dir");
  assert.ok(newerVersion(first, "0.6.0-alpha.13") && newerVersion(second, first));
  assert.ok(newerVersion("0.6.0-alpha.14", second) && newerVersion("0.6.0", second));
  const plan = (installed, bundled) => setupPlan({ packaged: true, installed, bundled, newer: newerVersion });
  assert.equal(plan("0.6.0-alpha.13", first), "upgrade", "the app replaces the launcher an earlier build installed");
  assert.equal(plan(second, first), null, "an older build never replaces a newer one");
});

test("a release keeps its version, and so does a final version (nothing newer stays below the next release)", () => {
  assert.equal(buildVersion("0.6.0-alpha.13", { release: true }), "0.6.0-alpha.13");
  assert.equal(buildVersion("0.6.0", { now: at("2026-11-15T13:45:00Z") }), "0.6.0");
});
