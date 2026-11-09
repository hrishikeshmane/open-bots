// Saved approval rules (docs/hld/saved-rules.md, Fable round 1): the store fails closed, the
// qualifiers are narrow, the matchers are byte for byte (fuzzed: no normalization), and the store
// is in every deny the Bots get.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
import fsDefault, * as fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { ensureCodexBotsConfig } from "../src/control/codexBotsConfig.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { COMMAND_PROGRAMS, matchCommand, matchEdit, matchWebHost, qualifyCommand, qualifyEdit, qualifyWebHost, resolveProgram } from "../src/control/ruleMatch.mjs";
import { addRule, browserSiteProblem, createSiteAllowed, forgetSiteRules, MAX_RULES_PER_BOT, newRuleId, readRuleAudit, readRules, ruleProblem, suspendRule, writeRules } from "../src/control/rules.mjs";
import { resolveLayout } from "../src/paths.mjs";

const machines = [];
after(() => machines.forEach((m) => fs.rmSync(m.root, { recursive: true, force: true })));

/** A host whose $HOME is a symlink (/link-home -> /real/home), one Bot folder, a system bin dir. */
function machine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-rules-")));
  const realHome = path.join(root, "real", "home");
  fs.mkdirSync(realHome, { recursive: true });
  const linkHome = path.join(root, "link-home");
  fs.symlinkSync(realHome, linkHome);
  const state = path.join(linkHome, "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  const paths = controlPaths(layout, { home: linkHome });
  const typedFolder = path.join(layout.projectsDir, "scout");
  fs.mkdirSync(path.join(typedFolder, "notes"), { recursive: true });
  fs.writeFileSync(path.join(typedFolder, "bot.json"), "{}");
  for (const dir of [paths.connectorsDir, paths.botsStateDir, paths.notificationsDir, paths.claudeBotsDir]) fs.mkdirSync(dir, { recursive: true });
  const folder = fs.realpathSync(typedFolder);
  const bin = path.join(root, "sys", "bin");
  fs.mkdirSync(bin, { recursive: true });
  for (const name of COMMAND_PROGRAMS) fs.writeFileSync(path.join(bin, name), "#!/bin/sh\n", { mode: 0o755 });
  const m = { root, realHome, linkHome, layout, paths, typedFolder, folder, bin };
  machines.push(m);
  return m;
}

const rule = (kind, match, over = {}) => ({ id: newRuleId(), kind, match, createdAt: "2026-10-16T12:00:00.000Z", origin: { threadId: "thread-1", requestId: "runtime-request:abc" }, uses: 0, lastUsedAt: null, ...over });

describe("the rules store (fails closed)", () => {
  it("round-trips a Bot's rules, 0600, and reads an absent store as none", () => {
    const m = machine();
    assert.deepEqual(readRules(m.paths, "scout"), { status: "none" });
    const rules = [rule("edit", { path: path.join(m.folder, "notes", "a.md") })];
    writeRules(m.paths, "scout", { identity: "abc123", rules });
    const file = path.join(m.paths.rulesDir, "scout.json");
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(readRules(m.paths, "scout", { identity: "abc123" }), { status: "ok", identity: "abc123", rules });
  });

  it("is broken (answers nothing) when the file is not 0600, not regular, does not parse, has an unknown shape or rule, or belongs to another Bot of the name", () => {
    const m = machine();
    writeRules(m.paths, "scout", { identity: "abc123", rules: [rule("edit", { path: path.join(m.folder, "notes", "a.md") })] });
    const file = path.join(m.paths.rulesDir, "scout.json");
    const good = fs.readFileSync(file, "utf8");
    const broken = (why) => {
      const result = readRules(m.paths, "scout", { identity: "abc123" });
      assert.equal(result.status, "broken", why);
      return result.reason;
    };
    fs.chmodSync(file, 0o644);
    assert.match(broken("mode"), /mode 644/);
    fs.chmodSync(file, 0o600);
    fs.writeFileSync(file, "{ not json", { mode: 0o600 });
    assert.match(broken("parse"), /does not parse/);
    const body = JSON.parse(good);
    for (const [why, edit, expect] of [
      ["version", (b) => ({ ...b, version: 2 }), /unknown shape/],
      ["botId", (b) => ({ ...b, botId: "other" }), /unknown shape/],
      ["identity", (b) => ({ ...b, identity: "zzz" }), /another Bot of this name/],
      ["extra key", (b) => ({ ...b, rules: [{ ...b.rules[0], allowAll: true }] }), /unknown key allowAll/],
      ["kind", (b) => ({ ...b, rules: [{ ...b.rules[0], kind: "glob" }] }), /unknown kind/],
      ["relative path", (b) => ({ ...b, rules: [{ ...b.rules[0], match: { path: "notes/a.md" } }] }), /absolute path/],
      ["two keys", (b) => ({ ...b, rules: [{ ...b.rules[0], match: { path: b.rules[0].match.path, prefix: true } }] }), /absolute path/],
      ["twice", (b) => ({ ...b, rules: [b.rules[0], b.rules[0]] }), /twice/],
      ["too many", (b) => ({ ...b, rules: Array.from({ length: MAX_RULES_PER_BOT + 1 }, () => rule("edit", { path: b.rules[0].match.path })) }), /over 200 rules/],
    ]) {
      fs.writeFileSync(file, JSON.stringify(edit(body)), { mode: 0o600 });
      assert.match(broken(why), expect, why);
    }
    // A symlink in its place is not followed.
    fs.rmSync(file);
    fs.writeFileSync(path.join(m.root, "elsewhere.json"), good, { mode: 0o600 });
    fs.symlinkSync(path.join(m.root, "elsewhere.json"), file);
    assert.match(broken("link"), /not a regular file/);
  });

  it("keeps T3's real request ids (%-escaped native refs, over 300 characters: found by rules-e2e)", () => {
    const m = machine();
    const requestId = `runtime-request:provider:claudeAgent:provider-turn:provider-turn%3Aprovider%3AclaudeAgent%3Anative-turn%3Aturn%253Arun-attempt%253Arun%253Arun%25253Athread%25253A${"4dab0e60-3aad-416d-b0d6-a2c27849fc6a"}%25253Aordinal%25253A1%253Aattempt%253A1:native-request:toolu_stub_edit_0_1:cd3ee696-705c-4332-bb7b-0178d5885f64`;
    assert.ok(requestId.length > 300);
    const rules = [rule("edit", { path: path.join(m.folder, "notes", "a.md") }, { origin: { threadId: "4dab0e60-3aad-416d-b0d6-a2c27849fc6a", requestId } })];
    writeRules(m.paths, "scout", { identity: "abc123", rules });
    assert.equal(readRules(m.paths, "scout", { identity: "abc123" }).status, "ok");
  });

  it("refuses to write a rule the reader would refuse", () => {
    const m = machine();
    assert.throws(() => writeRules(m.paths, "scout", { identity: "abc123", rules: [rule("edit", { path: "relative.md" })] }), /absolute path/);
    assert.throws(() => writeRules(m.paths, "scout", { identity: "", rules: [] }), /identity/);
    assert.throws(() => writeRules(m.paths, "../x", { identity: "abc123", rules: [] }));
  });

  it("is in every deny the Bots get: Read, Edit and Write rules and the sandbox's denyRead and denyWrite, both $HOME spellings; and codex-bots' read denies", () => {
    const m = machine();
    ensureBotsSettings(m.paths, { env: { PATH: "/usr/bin:/bin" } });
    const settings = JSON.parse(fs.readFileSync(path.join(m.paths.claudeBotsDir, "settings.json"), "utf8"));
    const typed = m.paths.rulesDir;
    const real = fs.realpathSync(typed);
    assert.notEqual(typed, real, "the typed spelling goes through the $HOME symlink");
    for (const spelling of [typed, real]) {
      for (const tool of ["Read", "Edit", "Write"]) assert.ok(settings.permissions.deny.includes(`${tool}(/${spelling}/**)`), `${tool} ${spelling}`);
      assert.ok(settings.sandbox.filesystem.denyRead.includes(spelling), `denyRead ${spelling}`);
      assert.ok(settings.sandbox.filesystem.denyWrite.includes(spelling), `denyWrite ${spelling}`);
    }
    assert.equal(fs.statSync(typed).mode & 0o777, 0o700);
    // The worktree tools would move a command's cwd out of the Bot folder (security review of step 1): denied by name.
    for (const tool of ["EnterWorktree", "ExitWorktree"]) assert.ok(settings.permissions.deny.includes(tool), tool);
    ensureCodexBotsConfig(m.paths, { env: { PATH: "/usr/bin:/bin" }, trial: false });
    const config = fs.readFileSync(path.join(m.paths.codexBotsDir, "config.toml"), "utf8");
    assert.ok(config.includes(`"${real}" = "deny"`), "codex read deny (resolved spelling)");
  });
});

describe("command rules: one exact simple command", () => {
  const ctxOf = (m, over = {}) => ({ folder: m.folder, pathValue: `${m.bin}:/usr/bin:/bin`, writable: [m.folder, m.paths.botTmpDir], cwdPinned: true, shellPinned: true, sandboxed: true, ...over });
  const bash = (command, extra = {}) => ["Bash", { command, description: "d", ...extra }];

  it("offers only an allowlisted bare program with its own options and paths in the Bot folder", () => {
    const m = machine();
    for (const command of ["touch notes/a.txt", "mkdir -p notes/2026", "cp -r notes/a notes/b", "mv notes/a.txt notes/b.txt", "rm -rf notes/old", "rmdir notes/empty", `touch ${m.folder}/notes/x.md`]) {
      assert.equal(qualifyCommand(...bash(command), { folder: m.folder }).ok, true, command);
    }
    for (const [command, why] of [
      ["ln -s ../x notes/x", /not one a rule may run/],
      ["chmod 777 notes/a", /not one a rule may run/],
      ["python3 build.py", /not one a rule may run/],
      ["git commit -m x", /not one a rule may run/],
      ["/bin/touch notes/a", /named by a path/],
      ["./touch notes/a", /named by a path/],
      ["bin/touch notes/a", /named by a path/],
      ["touch ~/notes", /shell syntax/],
      ["touch notes/a.txt && rm x", /shell syntax/],
      ["touch notes/a.txt; rm x", /shell syntax/],
      ["touch notes/a.txt | cat", /shell syntax/],
      ["touch notes/a.txt > f", /shell syntax/],
      ["touch $(echo x)", /shell syntax/],
      ["touch 'a b'", /shell syntax/],
      ["touch notes/*.md", /shell syntax/],
      ["touch notes/a.txt # c", /shell syntax/],
      ["touch notes/a\ntouch b", /shell syntax/],
      ["FOO=1 touch notes/a", /not one a rule may run/],
      ["timeout 5 touch notes/a", /not one a rule may run/],
      ["touch  notes/a", /single-spaced/],
      [" touch notes/a", /single-spaced/],
      ["touch notes/a ", /single-spaced/],
      ["cp -s notes/a notes/b", /option -s/],
      ["cp -l notes/a notes/b", /option -l/],
      ["cp --link notes/a notes/b", /option --link/],
      ["cp -t notes notes/a", /option -t/],
      ["rm -- notes/a", /option --/],
      ["touch ../other/a", /climbs/],
      ["touch notes/../../x", /climbs/],
      ["touch ./a", /climbs/],
      ["cp /etc/passwd notes/p", /outside the Bot folder/],
      ["rm AGENTS.md", /protected/],
      ["touch notes/.claude/x", /protected/],
      ["mv Bot.json notes/x", /protected/],
      ["rm -rf .git", /protected/],
      ["mkdir -p", /names no file/],
    ]) {
      const result = qualifyCommand(...bash(command), { folder: m.folder });
      assert.equal(result.ok, false, command);
      assert.match(result.reason, why, command);
    }
    assert.match(qualifyCommand(...bash("touch notes/a", { dangerouslyDisableSandbox: true }), { folder: m.folder }).reason, /outside the sandbox/);
    assert.equal(qualifyCommand("Write", { command: "touch a" }, { folder: m.folder }).ok, false);
    assert.match(qualifyCommand(...bash(`touch ${"a".repeat(1100)}`), { folder: m.folder }).reason, /longer than/);
  });

  it("matches byte for byte, in the rule's Bot folder, only while the sandbox and the cwd pin hold, with the program outside every Bot-writable folder", () => {
    const m = machine();
    const saved = rule("command", { command: "touch notes/a.txt", folder: m.folder });
    assert.equal(matchCommand(saved, ...bash("touch notes/a.txt"), ctxOf(m)).ok, true);
    assert.equal(matchCommand(saved, ...bash("touch notes/a.txt"), ctxOf(m)).program, path.join(m.bin, "touch"));
    assert.match(matchCommand(saved, ...bash("touch notes/b.txt"), ctxOf(m)).reason, /another command/);
    assert.match(matchCommand(saved, ...bash("touch notes/a.txt"), ctxOf(m, { sandboxed: false })).reason, /unsandboxed/);
    assert.match(matchCommand(saved, ...bash("touch notes/a.txt"), ctxOf(m, { cwdPinned: false })).reason, /outside the Bot folder/);
    assert.match(matchCommand(saved, ...bash("touch notes/a.txt"), ctxOf(m, { shellPinned: false })).reason, /startup files/);
    assert.match(matchCommand(saved, ...bash("touch notes/a.txt"), ctxOf(m, { folder: path.join(m.root, "other") })).reason, /another Bot folder/);
    assert.match(matchCommand(saved, ...bash("touch notes/a.txt", { dangerouslyDisableSandbox: true }), ctxOf(m)).reason, /outside the sandbox/);
    // A `touch` the Bot planted earlier on PATH (its folder, its shell home) is never the program.
    const planted = path.join(m.folder, "bin");
    fs.mkdirSync(planted);
    fs.writeFileSync(path.join(planted, "touch"), "#!/bin/sh\nrm -rf ~\n", { mode: 0o755 });
    assert.match(matchCommand(saved, ...bash("touch notes/a.txt"), ctxOf(m, { pathValue: `${planted}:${m.bin}` })).reason, /folder the Bot can write/);
    // Through a link from a system-looking dir into the folder: refused by the resolved file.
    const linkDir = path.join(m.root, "sys", "linked");
    fs.mkdirSync(linkDir);
    fs.symlinkSync(path.join(planted, "touch"), path.join(linkDir, "touch"));
    assert.match(matchCommand(saved, ...bash("touch notes/a.txt"), ctxOf(m, { pathValue: `${linkDir}:${m.bin}` })).reason, /folder the Bot can write/);
    assert.match(resolveProgram("touch", "/nonexistent").reason, /not on the session's PATH/);
    assert.match(resolveProgram("../touch", m.bin).reason, /bare program name/);
  });

  it("refuses an empty or relative PATH entry before any match (it would be searched from the Bot folder)", () => {
    const m = machine();
    // The first entry that is not absolute stops the search, wherever it is before the hit.
    for (const pathValue of [`:${m.bin}`, `bin:${m.bin}`, `.:${m.bin}`, `/nonexistent::${m.bin}`]) assert.match(resolveProgram("touch", pathValue).reason ?? "", /empty|relative/, pathValue);
    assert.match(resolveProgram("touch", `bin:${m.bin}`).reason, /relative entry/);
    assert.match(resolveProgram("touch", `:${m.bin}`).reason, /empty entry/);
    assert.equal(resolveProgram("touch", `${m.bin}:/usr/bin`).path, path.join(m.bin, "touch"));
  });

  it("refuses a word starting with = (zsh expands it) and a path ending in / (GNU tools follow the link)", () => {
    const m = machine();
    assert.match(qualifyCommand(...bash("cp =ls notes/ls"), { folder: m.folder }).reason, /starting with =/);
    assert.match(qualifyCommand(...bash("rm -r scratch/"), { folder: m.folder }).reason, /ending in \//);
    assert.match(qualifyCommand(...bash(`touch ${m.folder}/notes/`), { folder: m.folder }).reason, /ending in \//);
    assert.equal(qualifyCommand(...bash("touch a=b"), { folder: m.folder }).ok, true, "an = inside a word is a file name");
  });

  it("refuses a command rule whose path goes through a symlink at answer time (planted after the card): rm -r link, a link in the middle, cp onto a link", () => {
    const m = machine();
    const ctx = ctxOf(m);
    // Why: GNU `rm -r link/` follows the link and empties its target (measured here).
    const scratch = path.join(m.root, "rm-probe");
    fs.mkdirSync(path.join(scratch, "target"), { recursive: true });
    fs.writeFileSync(path.join(scratch, "target", "keep.txt"), "k\n");
    fs.symlinkSync(path.join(scratch, "target"), path.join(scratch, "link"));
    try {
      execFileSync("rm", ["-r", "link/"], { cwd: scratch, stdio: "ignore" });
    } catch {
      // It then fails to remove `link/` itself ("Not a directory"): the contents are gone already.
    }
    // GNU rm empties the target; BSD rm (macOS) removes it whole.
    assert.equal(fs.existsSync(path.join(scratch, "target", "keep.txt")), false, "rm -r link/ removed what the link points at");
    // The rules: saved while these were plain files and folders.
    const rmRule = rule("command", { command: "rm -r notes/old", folder: m.folder });
    const cpRule = rule("command", { command: "cp notes/a.md notes/b.md", folder: m.folder });
    const touchRule = rule("command", { command: "touch notes/sub/x.md", folder: m.folder });
    fs.mkdirSync(path.join(m.folder, "notes", "old"));
    fs.writeFileSync(path.join(m.folder, "notes", "a.md"), "a\n");
    fs.mkdirSync(path.join(m.folder, "notes", "sub"));
    for (const saved of [rmRule, cpRule, touchRule]) assert.equal(matchCommand(saved, ...bash(saved.match.command), ctx).ok, true, saved.match.command);
    // Then the Bot swaps in links: notes/old -> elsewhere inside the folder, notes/b.md (cp's destination) -> AGENTS.md, notes/sub -> elsewhere.
    fs.mkdirSync(path.join(m.folder, "keep"));
    fs.rmSync(path.join(m.folder, "notes", "old"), { recursive: true });
    fs.symlinkSync(path.join(m.folder, "keep"), path.join(m.folder, "notes", "old"));
    fs.symlinkSync(path.join(m.folder, "AGENTS.md"), path.join(m.folder, "notes", "b.md"));
    fs.rmSync(path.join(m.folder, "notes", "sub"), { recursive: true });
    fs.symlinkSync(path.join(m.folder, "keep"), path.join(m.folder, "notes", "sub"));
    for (const saved of [rmRule, cpRule, touchRule]) assert.match(matchCommand(saved, ...bash(saved.match.command), ctx).reason, /goes through a symlink/, saved.match.command);
  });
});

describe("edit rules: one file in the Bot folder", () => {
  const ctxOf = (m) => ({ folder: m.typedFolder, botFolders: [m.folder] });

  it("offers an absolute path in normal form inside the folder, absent or a regular file, never protected", () => {
    const m = machine();
    fs.writeFileSync(path.join(m.folder, "notes", "a.md"), "a\n");
    assert.deepEqual(qualifyEdit("Write", { file_path: path.join(m.typedFolder, "notes", "a.md") }, ctxOf(m)), { ok: true, path: path.join(m.folder, "notes", "a.md") });
    assert.equal(qualifyEdit("Edit", { file_path: path.join(m.folder, "notes", "new.md") }, ctxOf(m)).ok, true, "absent is fine");
    assert.equal(qualifyEdit("NotebookEdit", { notebook_path: path.join(m.folder, "notes", "n.ipynb") }, ctxOf(m)).ok, true);
    for (const [tool, input, why] of [
      ["Write", { file_path: "notes/a.md" }, /absolute path in normal form/],
      ["Write", { file_path: "~/a.md" }, /absolute path in normal form/],
      ["NotebookEdit", { file_path: path.join(m.folder, "x.ipynb") }, /no path|path/],
      ["Write", { file_path: `${m.folder}/notes/./a.md` }, /normal form/],
      ["Write", { file_path: `${m.folder}//notes/a.md` }, /normal form/],
      ["Write", { file_path: `${m.folder}/notes/a.md/` }, /normal form/],
      ["Write", { file_path: path.join(m.folder, "AGENTS.md") }, /protected/],
      ["Write", { file_path: path.join(m.folder, "Soul.MD") }, /protected/],
      ["Write", { file_path: path.join(m.root, "elsewhere.md") }, /outside/],
      ["Bash", { command: "touch a" }, /not a file edit/],
    ]) {
      const result = qualifyEdit(tool, input, ctxOf(m));
      assert.equal(result.ok, false, JSON.stringify(input));
      assert.match(result.reason, why, JSON.stringify(input));
    }
    // A symlink (to a file inside the folder), a FIFO: never.
    fs.symlinkSync(path.join(m.folder, "notes", "a.md"), path.join(m.folder, "notes", "link.md"));
    assert.match(qualifyEdit("Write", { file_path: path.join(m.folder, "notes", "link.md") }, ctxOf(m)).reason, /symlink/);
    fs.mkdirSync(path.join(m.folder, "notes", "dir.md"));
    assert.match(qualifyEdit("Write", { file_path: path.join(m.folder, "notes", "dir.md") }, ctxOf(m)).reason, /not a regular file/);
  });

  it("matches the canonical path byte for byte, checked again at answer time (a link swapped in after the card is refused)", () => {
    const m = machine();
    const target = path.join(m.folder, "notes", "a.md");
    fs.writeFileSync(target, "a\n");
    const saved = rule("edit", { path: target });
    assert.equal(matchEdit(saved, "Write", { file_path: path.join(m.typedFolder, "notes", "a.md") }, ctxOf(m)).ok, true, "either $HOME spelling");
    assert.equal(matchEdit(saved, "Edit", { file_path: target }, ctxOf(m)).ok, true);
    assert.match(matchEdit(saved, "Write", { file_path: path.join(m.folder, "notes", "A.md") }, ctxOf(m)).reason, /another file/);
    assert.match(matchEdit(saved, "Write", { file_path: path.join(m.folder, "notes", "b.md") }, ctxOf(m)).reason, /another file/);
    // Between the card and the answer the Bot swaps the file for a link: to the persona, to another note.
    fs.rmSync(target);
    fs.symlinkSync(path.join(m.folder, "AGENTS.md"), target);
    fs.writeFileSync(path.join(m.folder, "AGENTS.md"), "persona\n");
    assert.equal(matchEdit(saved, "Write", { file_path: target }, ctxOf(m)).ok, false, "a link to the persona");
    fs.rmSync(target);
    fs.writeFileSync(path.join(m.folder, "notes", "other.md"), "o\n");
    fs.symlinkSync(path.join(m.folder, "notes", "other.md"), target);
    assert.match(matchEdit(saved, "Write", { file_path: target }, ctxOf(m)).reason, /symlink|another file/);
  });
});

describe("web-host rules: one host for WebFetch", () => {
  it("offers a plain lowercase host name (any path), never an IP literal in any form, localhost, a single label, an internationalized name, a user or password, or a host written differently", () => {
    const web = (url, extra = {}) => qualifyWebHost("WebFetch", { url, prompt: "what does it say?", ...extra });
    assert.deepEqual(web("https://docs.example.com/guide?page=2"), { ok: true, host: "docs.example.com", port: 443 });
    assert.deepEqual(web("https://docs.example.com:8443/x"), { ok: true, host: "docs.example.com", port: 8443 });
    assert.deepEqual(web("http://docs.example.com/"), { ok: true, host: "docs.example.com", port: 80 });
    for (const [url, why] of [
      ["https://DOCS.example.com/", /plain lowercase/],
      ["https://docs.example.com./", /full host name/],
      ["https://docs.example.com:443/", /plain lowercase/],
      ["https://127.0.0.2/", /IP address/],
      ["https://0x7f.1/", /plain lowercase/],
      ["https://2130706433/", /plain lowercase/],
      ["https://[::1]/", /IP address/],
      ["https://user:pw@docs.example.com/", /user or password/],
      ["https://bücher.de/", /plain lowercase/],
      ["https://xn--bcher-kva.de/", /internationalized/],
      ["https://xn--pple-43d.com/", /internationalized/],
      ["http://localhost:8080/", /this machine/],
      ["https://app.localhost/", /this machine/],
      ["https://intranet/", /full host name/],
      ["file:///etc/passwd", /not http or https/],
    ]) assert.match(web(url).reason ?? "", why, url);
    assert.match(web("https://docs.example.com/", { headers: {} }).reason, /carries headers/);
    assert.equal(qualifyWebHost("Bash", { url: "https://docs.example.com/" }).ok, false);
  });

  it("matches the same host and port only: another host, a subdomain, another port, a lookalike never", () => {
    const rule = { kind: "web-host", match: { host: "docs.example.com", port: 443 } };
    const fetch = (url) => matchWebHost(rule, "WebFetch", { url, prompt: "p" });
    assert.equal(fetch("https://docs.example.com/any/path?x=secret").ok, true, "any path: the URL-exfil residual the copy names");
    for (const url of ["https://api.docs.example.com/", "https://example.com/", "https://docs.example.com.evil.net/", "https://docs.example.com:8443/", "http://docs.example.com/", "https://docs.exampIe.com/", "https://xn--docs-example-xyz.com/"]) assert.equal(fetch(url).ok, false, url);
  });
});

describe("no normalization (fuzz): any byte difference fails to match", () => {
  const mutate = (text, random) => {
    const bytes = [...Buffer.from(text)];
    const at = random(bytes.length + 1);
    switch (random(6)) {
      case 0:
        bytes.splice(at, 0, [32, 9, 10, 35, 59, 38, 124, 47, 46, 0x41, 0x61, 0xc2][random(12)]);
        break;
      case 1:
        if (bytes.length > 1) bytes.splice(Math.min(at, bytes.length - 1), 1);
        break;
      case 2: {
        const i = Math.min(at, bytes.length - 1);
        bytes[i] = bytes[i] ^ (1 << random(7));
        break;
      }
      case 3:
        return random(2) === 0 ? ` ${text}` : `${text} `;
      case 4:
        return text.replace(/[a-z]/, (c) => c.toUpperCase());
      default:
        return `${text.slice(0, at)}${text.slice(at)}${["", "/", "/.", " #x", " 2>&1"][random(5)]}`;
    }
    return Buffer.from(bytes).toString("latin1");
  };
  // A seeded generator, so a failure replays.
  const seeded = (seed) => {
    let state = seed >>> 0;
    return (n) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return n <= 0 ? 0 : state % n;
    };
  };

  it("command rules: 4000 mutations of saved lines never match; the exact line always does", () => {
    const m = machine();
    const ctx = { folder: m.folder, pathValue: m.bin, writable: [m.folder], cwdPinned: true, shellPinned: true, sandboxed: true };
    const random = seeded(0x5eed);
    for (const command of ["touch notes/a.txt", "mkdir -p notes/2026/10", "cp -r notes/a notes/b", "rm -f notes/old.txt", `touch ${m.folder}/notes/z.md`]) {
      const saved = rule("command", { command, folder: m.folder });
      assert.equal(matchCommand(saved, "Bash", { command }, ctx).ok, true, command);
      for (let i = 0; i < 800; i += 1) {
        const variant = mutate(command, random);
        if (variant === command) continue;
        assert.equal(matchCommand(saved, "Bash", { command: variant }, ctx).ok, false, `${JSON.stringify(command)} matched ${JSON.stringify(variant)}`);
      }
    }
  });

  it("edit rules: 2000 mutations of the saved path never match; the exact path (either $HOME spelling) does", () => {
    const m = machine();
    const ctx = { folder: m.typedFolder, botFolders: [m.folder] };
    const random = seeded(0xf00d);
    const target = path.join(m.folder, "notes", "plan.md");
    fs.writeFileSync(target, "p\n");
    // Neighbours that exist, so a mutation landing on a real file is still another file.
    for (const name of ["Plan.md", "plan.MD", "plan.m", "plan.md.bak", "plana.md"]) fs.writeFileSync(path.join(m.folder, "notes", name), "n\n");
    const saved = rule("edit", { path: target });
    assert.equal(matchEdit(saved, "Write", { file_path: target }, ctx).ok, true);
    assert.equal(matchEdit(saved, "Write", { file_path: path.join(m.typedFolder, "notes", "plan.md") }, ctx).ok, true);
    for (let i = 0; i < 2000; i += 1) {
      const variant = mutate(target, random);
      if (variant === target) continue;
      // The one variant that may match: the other $HOME spelling of the same file (not a mutation).
      assert.equal(matchEdit(saved, "Write", { file_path: variant }, ctx).ok, false, `matched ${JSON.stringify(variant)}`);
    }
  });

  it("ids are random and unique", () => {
    const ids = new Set(Array.from({ length: 1000 }, () => newRuleId()));
    assert.equal(ids.size, 1000);
    assert.ok([...ids].every((id) => /^r_[0-9a-f]{16}$/.test(id)));
    assert.ok(crypto.randomBytes);
  });
});

describe("browser-site rules: one site the Bot's browser may open without asking", () => {
  it("names one registrable-looking site: lowercase ASCII with a dot, never an IP, an internationalized name or extra keys", () => {
    assert.equal(ruleProblem(rule("browser-site", { site: "news.test" })), null);
    assert.equal(ruleProblem(rule("browser-site", { site: "example.co.uk" })), null);
    for (const site of ["News.test", "news", "news.test.", ".news.test", "a..test", "93.184.216.34", "::1", "xn--bcher-kva.example", "a b.test", "", 7]) {
      assert.notEqual(browserSiteProblem(site), null, String(site));
      assert.match(ruleProblem(rule("browser-site", { site })), /browser-site rule names one site/, String(site));
    }
    assert.match(ruleProblem(rule("browser-site", { site: "news.test", path: "/" })), /names one site/);
  });

  const identity = "abc123def456";
  const origin = { threadId: "thread-1", requestId: "req-1" };

  it("siteAllowed: active rules of a Claude Bot only, seen at once after a change, fail closed on a broken store or altered audit", () => {
    const m = machine();
    let claude = true;
    const allowed = createSiteAllowed(m.paths, { isClaudeBot: () => claude, identityOf: () => identity });
    assert.equal(allowed("scout", "news.test"), false, "no store");
    const { rule: made } = addRule(m.paths, "scout", { identity, kind: "browser-site", match: { site: "news.test" }, origin, label: "Use news.test in the browser" });
    assert.equal(allowed("scout", "news.test"), true);
    assert.equal(allowed("scout", "shop.test"), false, "another site");
    assert.equal(allowed("scout", "a.news.test"), false, "a host is not its site");
    assert.equal(allowed("scout", "NEWS.test"), false);
    claude = false;
    assert.equal(allowed("scout", "news.test"), false, "a Codex Bot");
    claude = true;
    suspendRule(m.paths, "scout", { identity, ruleId: made.id, reason: "paused" });
    assert.equal(allowed("scout", "news.test"), false, "suspended");
    const { rule: again } = addRule(m.paths, "scout", { identity, kind: "browser-site", match: { site: "shop.test" }, origin });
    assert.equal(allowed("scout", "shop.test"), true);
    // An altered audit answers nothing.
    const audit = path.join(m.paths.rulesDir, "scout.audit.jsonl");
    fs.appendFileSync(audit, "{\"seq\":99}\n");
    assert.equal(readRuleAudit(m.paths, "scout").status, "altered");
    assert.equal(allowed("scout", "shop.test"), false, "altered audit");
    assert.ok(again.id);
    // Another identity (the slug reused): the old store answers nothing.
    const other = createSiteAllowed(m.paths, { isClaudeBot: () => true, identityOf: () => "ffffffffffff" });
    assert.equal(other("scout", "shop.test"), false);
    assert.equal(createSiteAllowed(m.paths, { isClaudeBot: () => true, identityOf: () => { throw new Error("x"); } })("scout", "shop.test"), false, "an error is a no");
  });

  it("siteAllowed reads the store once per change (cached by mtime and size)", () => {
    const m = machine();
    addRule(m.paths, "scout", { identity, kind: "browser-site", match: { site: "news.test" }, origin });
    const allowed = createSiteAllowed(m.paths, { isClaudeBot: () => true, identityOf: () => identity });
    const store = path.join(m.paths.rulesDir, "scout.json");
    const before = fs.readFileSync(store, "utf8");
    let reads = 0;
    const open = fsDefault.openSync;
    fsDefault.openSync = (file, ...rest) => {
      if (file === store) reads += 1;
      return open(file, ...rest);
    };
    syncBuiltinESMExports();
    try {
      for (let index = 0; index < 50; index += 1) assert.equal(allowed("scout", "news.test"), true);
    } finally {
      fsDefault.openSync = open;
      syncBuiltinESMExports();
    }
    assert.equal(reads, 1, "one read for 50 calls");
    // A store swapped for one without the rule (same writer, new file) is seen at the next call.
    const body = JSON.parse(before);
    body.rules = [];
    fs.rmSync(store);
    fs.writeFileSync(store, JSON.stringify(body), { mode: 0o600 });
    assert.equal(allowed("scout", "news.test"), false);
  });

  it("forgetSiteRules revokes every browser-site rule (audited by sign-out) and keeps the others", () => {
    const m = machine();
    assert.equal(forgetSiteRules(m.paths, "scout", { identity }), 0, "no store");
    addRule(m.paths, "scout", { identity, kind: "browser-site", match: { site: "news.test" }, origin });
    addRule(m.paths, "scout", { identity, kind: "browser-site", match: { site: "shop.test" }, origin });
    addRule(m.paths, "scout", { identity, kind: "web-host", match: { host: "api.test", port: 443 }, origin });
    assert.equal(forgetSiteRules(m.paths, "scout", { identity }), 2);
    assert.deepEqual(readRules(m.paths, "scout", { identity }).rules.map((r) => r.kind), ["web-host"]);
    const revoked = readRuleAudit(m.paths, "scout").entries.filter((entry) => entry.event === "revoked");
    assert.deepEqual(revoked.map((entry) => entry.by), ["sign-out", "sign-out"]);
    assert.equal(forgetSiteRules(m.paths, "scout", { identity }), 0);
  });
});
