// scripts/qa/calm-shots-artifacts.mjs: CI's calm audit uploads the failing shots only, and no secret.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { collect, failingShots } from "../qa/calm-shots-artifacts.mjs";

const run = () => {
  const from = fs.mkdtempSync(path.join(os.tmpdir(), "calm-art-"));
  for (const name of ["home-390-dark", "home-390-light", "settings-844x390-dark", "settings-844x390-light", "chat-1440-dark"]) fs.writeFileSync(path.join(from, `${name}.png`), "png");
  fs.writeFileSync(path.join(from, "rules.json"), JSON.stringify([{ shot: "settings-844x390-dark", rule: "phone targets", what: "Title only: hits 30x18 (box 30x18)" }, { shot: "../escape", rule: "x", what: "y" }]));
  fs.writeFileSync(path.join(from, "manifest.json"), JSON.stringify({ shots: [{ file: "home-390-dark.png", status: "ok" }, { file: "home-390-light.png", status: "degraded" }, { file: "chat-1440-dark.png", status: "ok" }] }));
  return from;
};

describe("calm-shots artifacts", () => {
  it("names only the shots that broke a rule or were not ok, and nothing outside the run", () => {
    assert.deepEqual(failingShots(run()), ["home-390-light.png", "settings-844x390-dark.png"]);
  });

  it("copies the rules, the manifest, the masked log and those pictures only", () => {
    const from = run();
    const log = path.join(from, "run.txt");
    fs.writeFileSync(log, "open http://127.0.0.1:4773/pair#token=abc123secret\n");
    const to = fs.mkdtempSync(path.join(os.tmpdir(), "calm-up-"));
    assert.deepEqual(collect(from, to, log), []);
    assert.deepEqual(fs.readdirSync(to).toSorted(), ["home-390-light.png", "manifest.json", "rules.json", "run.log", "settings-844x390-dark.png"]);
    assert.ok(!fs.readFileSync(path.join(to, "run.log"), "utf8").includes("abc123secret"));
  });

  it("uploads nothing but the rules and manifest when every shot passed", () => {
    const from = fs.mkdtempSync(path.join(os.tmpdir(), "calm-art-"));
    fs.writeFileSync(path.join(from, "ok-390-dark.png"), "png");
    fs.writeFileSync(path.join(from, "rules.json"), "[]");
    fs.writeFileSync(path.join(from, "manifest.json"), JSON.stringify({ shots: [{ file: "ok-390-dark.png", status: "ok" }] }));
    const to = fs.mkdtempSync(path.join(os.tmpdir(), "calm-up-"));
    collect(from, to);
    assert.deepEqual(fs.readdirSync(to).toSorted(), ["manifest.json", "rules.json"]);
  });
});
