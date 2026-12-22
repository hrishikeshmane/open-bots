// scripts/lib/startAndEnd.mjs: a long page error keeps its end, where a browser says why.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { PAGE_ERROR_CHARS, startAndEnd } from "../lib/startAndEnd.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const topics = Array.from({ length: 12 }, (_, index) => `topic=%2Fv1%2Fbots%2Fexample%2Fthing-${index}`).join("&");
const WHY = "Response to preflight request doesn't pass access control check: No 'Access-Control-Allow-Origin' header is present on the requested resource.";
const refused = `Access to fetch at 'http://127.0.0.1:6325/v1/stream?${topics}' from origin 'http://127.0.0.1:6326' has been blocked by CORS policy: ${WHY}`;

describe("startAndEnd", () => {
  it("keeps the reason of a refusal whose URL alone fills the room, and what was refused", () => {
    assert.ok(refused.indexOf(WHY) > 300, "the reason is past the first 300 characters");
    const kept = startAndEnd(refused);
    assert.ok(kept.endsWith(WHY), kept);
    assert.ok(kept.startsWith("Access to fetch at 'http://127.0.0.1:6325/v1/stream?"), kept);
    assert.ok(kept.length <= PAGE_ERROR_CHARS + 30, String(kept.length));
  });

  it("leaves a short error as it is", () => {
    assert.equal(startAndEnd("TypeError: x is undefined"), "TypeError: x is undefined");
    assert.equal(startAndEnd(undefined), "");
  });

  it("takes an exception's end from its message, never from its stack", () => {
    const stack = Array.from({ length: 40 }, (_, line) => `\n    at frame${line} (http://127.0.0.1:1/a.js:1:${4040 + line})`).join("");
    assert.equal(startAndEnd(`TypeError: short${stack}`), `TypeError: short${stack}`.slice(0, PAGE_ERROR_CHARS));
    const kept = startAndEnd(`${refused}${stack}`);
    assert.ok(kept.endsWith(WHY) && !kept.includes("frame0"), kept);
  });

  it("no QA script keeps only the start of a page error", () => {
    const cut = /exceptionDetails.*\.slice\(0|(?:consoleErrors|pageErrors)\.push\(.*(?:description|text|join).*\.slice\(0, [345]00\)/;
    const dir = path.join(ROOT, "scripts", "qa");
    const found = fs
      .readdirSync(dir)
      .filter((name) => /\.(ts|mjs)$/.test(name))
      .flatMap((name) => fs.readFileSync(path.join(dir, name), "utf8").split("\n").filter((line) => cut.test(line)).map((line) => `${name}: ${line.trim().slice(0, 120)}`));
    assert.deepEqual(found, []);
  });
});
