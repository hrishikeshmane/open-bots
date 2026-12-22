import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { EDIT_GRANT_PROTECTED, editGrantCheck, linkedPlace } from "../src/control/editGrant.mjs";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-edit-grant-")));
after(() => fs.rmSync(root, { recursive: true, force: true }));
// A home that is a symlink (/home/u -> /local/home/u), the Bot folders under it, and somewhere else.
const realHome = path.join(root, "real", "home");
const linkHome = path.join(root, "link-home");
fs.mkdirSync(path.join(realHome, "projects", "scout", "notes"), { recursive: true });
fs.mkdirSync(path.join(realHome, "projects", "other"), { recursive: true });
fs.mkdirSync(path.join(root, "elsewhere"), { recursive: true });
fs.symlinkSync(realHome, linkHome);
const typedFolder = path.join(linkHome, "projects", "scout");
const realFolder = path.join(realHome, "projects", "scout");
const botFolders = [realFolder, path.join(realHome, "projects", "other")];
const check = (files, folder = typedFolder) => editGrantCheck({ folder, files }, { botFolders });

describe("editGrantCheck (RC3-08: what a Claude session's edit grant may allow)", () => {
  it("allows files that resolve inside the thread's Bot folder, in either spelling", () => {
    for (const files of [[path.join(typedFolder, "notes", "a.md")], [path.join(realFolder, "notes", "a.md")], [path.join(typedFolder, "notes", "b.md")], [path.join(typedFolder, "new.txt")]]) {
      const result = check(files);
      assert.equal(result.allowed, true, JSON.stringify(files));
      assert.ok(result.paths.every((file) => file.startsWith(`${realFolder}/`)), "resolved");
    }
    assert.equal(check([path.join(realFolder, "x.txt")], realFolder).allowed, true, "the folder in its resolved spelling too");
  });

  it("refuses a file outside the folder: another Bot's, elsewhere, climbing out, or through a link in the folder", () => {
    assert.match(check([path.join(realHome, "projects", "other", "x.txt")]).reason, /outside the Bot folder/);
    assert.match(check([path.join(root, "elsewhere", "x.txt")]).reason, /outside/);
    assert.match(check([path.join(typedFolder, "..", "other", "x.txt")]).reason, /outside/);
    fs.symlinkSync(path.join(root, "elsewhere"), path.join(realFolder, "out"));
    assert.match(check([path.join(typedFolder, "out", "x.txt")]).reason, /outside the Bot folder/, "a link inside the folder is followed");
    fs.unlinkSync(path.join(realFolder, "out"));
    assert.match(check([typedFolder]).reason, /outside/, "the folder itself is no file in it");
  });

  it("refuses every persona and protected path, at any depth, as typed or through a link", () => {
    // In any letter case too: on a case-insensitive filesystem `Bot.json` is bot.json.
    for (const name of ["bot.json", "AGENTS.md", "SOUL.md", "IDENTITY.md", "CLAUDE.md", "CLAUDE.local.md", ".mcp.json", ".claude/settings.json", ".openbots/audit.jsonl", ".git/config", ".gitignore", ".gitattributes", ".gitmodules", "notes/.claude/skills/x/SKILL.md", "notes/AGENTS.md", "Bot.json", "agents.md", "Soul.MD", ".CLAUDE/settings.json", ".MCP.json", ".OpenBots/x", "sub/.Git/config"]) {
      const result = check([path.join(typedFolder, name)]);
      assert.equal(result.allowed, false, name);
      assert.match(result.reason, /protected path/, name);
    }
    for (const name of ["bot.json", "AGENTS.md", "SOUL.md", "IDENTITY.md", "CLAUDE.md", "CLAUDE.local.md", ".claude", ".mcp.json", ".openbots", ".git"]) assert.ok(EDIT_GRANT_PROTECTED.includes(name), name);
    // A link in the folder that gives a protected file another name.
    fs.symlinkSync(path.join(realFolder, ".claude"), path.join(realFolder, "harmless"));
    // Dangling (no .claude yet): refused, it cannot be resolved.
    assert.match(check([path.join(typedFolder, "harmless", "settings.json")]).reason, /link that leads nowhere/);
    fs.mkdirSync(path.join(realFolder, ".claude"));
    assert.match(check([path.join(typedFolder, "harmless", "settings.json")]).reason, /protected path \(\.claude\)/);
    fs.unlinkSync(path.join(realFolder, "harmless"));
    fs.rmdirSync(path.join(realFolder, ".claude"));
    // One bad file refuses the whole edit.
    assert.equal(check([path.join(typedFolder, "ok.md"), path.join(typedFolder, "AGENTS.md")]).allowed, false);
  });

  it("fails closed: no folder, a folder that is no Bot folder, no files, too many, not paths", () => {
    assert.equal(editGrantCheck({ folder: null, files: ["a"] }, { botFolders }).allowed, false);
    assert.match(editGrantCheck({ folder: path.join(root, "elsewhere"), files: ["a"] }, { botFolders }).reason, /not a Bot folder/);
    assert.equal(check([]).allowed, false);
    assert.equal(check(null).allowed, false);
    assert.match(check(Array.from({ length: 65 }, (_, index) => path.join(typedFolder, `f${index}.md`))).reason, /too many/);
    assert.equal(check([42]).allowed, false);
    assert.equal(check(["a\0b"]).allowed, false);
  });

  it("refuses every name that is not an absolute path (security review: it might not be the file Claude writes)", () => {
    // `~/x` is no path to the folder's `~` dir but the user's home to a shell; T3 labels a
    // NotebookEdit (its path is in notebook_path) "NotebookEdit result"; a bare name could be anywhere.
    for (const name of ["~/x", "~/.config/git/config", "NotebookEdit result", "notes.md", "./notes.md", "notes/a.md"]) {
      const result = check([name]);
      assert.equal(result.allowed, false, name);
      assert.match(result.reason, /not an absolute path/, name);
    }
    // One relative name refuses the whole edit.
    assert.equal(check([path.join(typedFolder, "ok.md"), "notes.md"]).allowed, false);
  });
});

describe("linkedPlace (what an edit card says when a link leads its path elsewhere)", () => {
  const place = (file) => linkedPlace(file, typedFolder, { home: linkHome });
  const link = (target, name) => fs.symlinkSync(target, path.join(realFolder, name));
  const elsewhere = path.join(root, "elsewhere");

  it("says where the file really is: through a linked folder, a linked file, a chain, a link to nothing yet", () => {
    link(elsewhere, "out");
    link(path.join(elsewhere, "not-there-yet.md"), "plan.md");
    link("out", "again");
    try {
      assert.equal(place(path.join(typedFolder, "out", "x.md")), path.join(elsewhere, "x.md"));
      assert.equal(place(path.join(realFolder, "out", "new", "x.md")), path.join(elsewhere, "new", "x.md"));
      assert.equal(place("out/x.md"), path.join(elsewhere, "x.md"), "a relative path is the folder's");
      assert.equal(place(path.join(typedFolder, "plan.md")), path.join(elsewhere, "not-there-yet.md"));
      assert.equal(place(path.join(typedFolder, "again", "x.md")), path.join(elsewhere, "x.md"));
    } finally {
      for (const name of ["out", "plan.md", "again"]) fs.unlinkSync(path.join(realFolder, name));
    }
  });

  it("says nothing of a path that reads as it is, the folder's own or the home's link included", () => {
    for (const file of [path.join(typedFolder, "notes", "a.md"), path.join(realFolder, "notes", "a.md"), "notes/a.md", path.join(elsewhere, "x.md"), path.join(linkHome, "taxes.txt"), "~/x.md", "", null]) assert.equal(place(file), null, String(file));
  });

  it("a path longer than any file's is refused, and looked at no further", () => {
    const long = path.join(typedFolder, "a/".repeat(30_000), "x.md");
    const from = performance.now();
    assert.equal(place(long), null);
    assert.equal(check([long]).reason, "a file name is longer than any path");
    assert.ok(performance.now() - from < 1_000);
  });
});
