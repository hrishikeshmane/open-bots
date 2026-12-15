import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { botPath, slugOfSegment } from "../src/botPath.mjs";

test("a Bot's address: its slug, or ~ and its slug when a page has that name", () => {
  assert.equal(botPath("ana"), "/bots/ana");
  assert.equal(botPath("ana", "/chats/t-1"), "/bots/ana/chats/t-1");
  assert.equal(botPath("new"), "/bots/~new");
  assert.equal(botPath("PINNED"), "/bots/~PINNED");
  assert.equal(botPath("a/b"), "/bots/a%2Fb", "one segment, never a way out of it");
  assert.equal(slugOfSegment("~new"), "new");
  assert.equal(slugOfSegment("ana"), "ana");
});

test("no other file of the app spells a Bot's address by hand", () => {
  const src = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
  const files = fs.readdirSync(src, { recursive: true }).filter((name) => /\.(mjs|cjs|js|html)$/.test(name) && name !== "botPath.mjs");
  const offenders = files.filter((name) => /\/bots\/\$\{/.test(fs.readFileSync(path.join(src, name), "utf8")));
  assert.deepEqual(offenders, []);
});
