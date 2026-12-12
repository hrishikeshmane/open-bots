// GET /v1/service reads the state dir's install record and the manager on every call (the switch
// itself: alwaysOn.test.mjs). A fake `run`: nothing on this computer is read or changed.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { createServiceSwitch, serviceRoutes } from "../src/control/serviceApi.mjs";
import { renderCronLines } from "../src/service.mjs";

test("the route reads config/install.json and the crontab each time", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "service-api-"));
  try {
    let crontab = "";
    const calls = [];
    const run = (command, args) => {
      calls.push(command);
      if (command === "systemctl") return { status: 1, stdout: "", stderr: "no user manager" };
      if (command === "crontab") return { status: 0, stdout: crontab, stderr: "" };
      return { status: 0, stdout: "", stderr: "" };
    };
    const service = createServiceSwitch({ root, run, home: root, platform: "linux", uid: 501, env: {} });
    const [[method, parts, handler]] = serviceRoutes({ root, readJson: async () => ({}), service });
    assert.equal(method, "GET");
    assert.deepEqual(parts, ["v1", "service"]);
    assert.deepEqual([handler().on, handler().installed, handler().available], [false, false, true]);
    fs.mkdirSync(path.join(root, "config"), { recursive: true });
    fs.writeFileSync(path.join(root, "config", "install.json"), JSON.stringify({ service: { kind: "cron", name: "openbots", installedAt: "2026-12-11T08:00:00.000Z" } }));
    assert.deepEqual([handler().kind, handler().installed, handler().on], ["cron", true, false], "a record without its lines is not on: the crontab says");
    crontab = `${renderCronLines({ name: "openbots", node: "/n", launcher: "/l", root, logPath: "/log" }).join("\n")}\n`;
    assert.equal(handler().on, true);
    assert.equal(handler().installedAt, "2026-12-11T08:00:00.000Z");
    assert.ok(calls.includes("crontab"));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
