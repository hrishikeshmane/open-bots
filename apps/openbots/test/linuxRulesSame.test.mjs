// What the launcher writes for Bots on Linux, held byte for byte: a rule added for a Mac's sandbox
// (Seatbelt) never changes what bubblewrap gets. The digests are of the files with this computer's own
// paths, names and uid taken out. A change that is meant for Linux changes them on purpose, here.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const WANTED = Object.freeze({
  "projects/alpha": "b68b54b7ae18e4200e03bb2bab7b6ed4",
  "projects/beta": "f6db9b2da27f30e201a38cf6d69b40d7",
  "rooms/later/beta": "ce7c5c624521bb7c868e0d42c621513c",
  "rooms/room/alpha": "beec565aa6c10b4f534e78008f586307",
  "rooms/room/beta": "5a2f11976e20464270db7878a424e944",
  "the shared list of folders": "f3fb719dce03e31255062856ab0e8e96",
});

describe("the Bots' settings on Linux", { skip: process.platform !== "linux" }, () => {
  it("are what they were, for a Bot, a group chat's Bot and the sandbox's shared lists", () => {
    const root = fs.realpathSync(scratchDir("openbots-linux-same-"));
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "dev") } });
    const paths = { ...controlPaths(layout, { home: root, env: {} }), platform: "linux" };
    for (const slug of ["alpha", "beta"]) {
      fs.mkdirSync(path.join(layout.projectsDir, slug), { recursive: true });
      fs.writeFileSync(path.join(layout.projectsDir, slug, "bot.json"), "{}\n");
    }
    for (const [room, slug] of [["room", "alpha"], ["room", "beta"], ["later", "beta"]]) fs.mkdirSync(path.join(paths.roomsDir, room, slug), { recursive: true });
    ensureBotsSettings(paths, { env: { PATH: "/usr/bin:/bin" } });
    const plain = (text) => text.replaceAll(root, "<root>").replaceAll(root.replace(/[^A-Za-z0-9]/g, "-"), "<key>").replaceAll(`claude-${process.getuid()}`, "claude-<uid>");
    const digest = (text) => crypto.createHash("sha256").update(plain(text)).digest("hex").slice(0, 32);
    const found = Object.fromEntries(
      Object.keys(WANTED)
        .filter((name) => name.includes("/"))
        .map((name) => [name, digest(fs.readFileSync(path.join(root, "dev", name, ".claude", "settings.json"), "utf8"))]),
    );
    // Of the shared file only what this install's own folders make of it: the rest names this computer's programs.
    const { sandbox } = JSON.parse(fs.readFileSync(path.join(paths.claudeBotsDir, "settings.json"), "utf8"));
    const ours = (list) => (list ?? []).filter((entry) => entry.startsWith(`${root}/dev`));
    found["the shared list of folders"] = digest(JSON.stringify([ours(sandbox.filesystem.denyRead), ours(sandbox.filesystem.denyWrite), ours(sandbox.filesystem.allowRead)]));
    assert.deepEqual(found, WANTED);
  });
});
