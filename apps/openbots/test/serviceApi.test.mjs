import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { SERVICE_ROUTE_SCOPES, serviceRoutes, serviceView } from "../src/control/serviceApi.mjs";

test("GET /v1/service says whether the always-on service is installed, from install.json", () => {
  assert.deepEqual(serviceView(null), { installed: false, kind: null, installedAt: null, command: "openbots service install" });
  assert.deepEqual(serviceView({ service: null }).installed, false);
  assert.deepEqual(serviceView({ service: { kind: "launchd", name: "openbots", installedAt: "2026-12-11T08:00:00.000Z" } }), {
    installed: true,
    kind: "launchd",
    installedAt: "2026-12-11T08:00:00.000Z",
    command: "openbots service install",
  });
  assert.equal(SERVICE_ROUTE_SCOPES["GET /v1/service"], "admin");
});

test("the route reads the state dir's config/install.json each time", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "service-api-"));
  try {
    const [[method, parts, handler]] = serviceRoutes({ root });
    assert.equal(method, "GET");
    assert.deepEqual(parts, ["v1", "service"]);
    assert.equal(handler().installed, false);
    fs.mkdirSync(path.join(root, "config"), { recursive: true });
    fs.writeFileSync(path.join(root, "config", "install.json"), JSON.stringify({ service: { kind: "systemd-user", installedAt: "2026-12-11T08:00:00.000Z" } }));
    assert.equal(handler().kind, "systemd-user");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
