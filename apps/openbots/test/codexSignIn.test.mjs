// The Codex Bots' sign-in is the person's own, through a link (src/control/codexSignIn.mjs). Every
// credential here is made up, in a scratch home; nothing runs Codex.
import assert from "node:assert/strict";
import fsModule, * as fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { codexBotsInfo, ensureCodexBotsConfig } from "../src/control/codexBotsConfig.mjs";
import { codexLogin, codexSignInMark, shareCodexSignIn } from "../src/control/codexSignIn.mjs";
import { codexSignInDir, controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";

const roots = [];
after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

/** A home (and a link to it, like /home/u -> /local/home/u) with a signed-in Codex, and an install in it. */
function machine({ codexHome = null, signedIn = true } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-signin-")));
  roots.push(root);
  const real = path.join(root, "real");
  const home = path.join(root, "home");
  fs.mkdirSync(real);
  fs.symlinkSync(real, home);
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(home, "state") } });
  const own = codexHome === null ? path.join(home, ".codex") : path.join(home, codexHome);
  const paths = controlPaths(layout, { home, env: codexHome === null ? {} : { CODEX_HOME: own } });
  const m = { root, home, real, own, paths, owners: path.join(own, "auth.json"), bots: path.join(paths.codexBotsDir, "auth.json") };
  fs.mkdirSync(own, { recursive: true });
  if (signedIn) signIn(m);
  return m;
}
const signIn = (m, text = "MADE-UP-LOGIN\n") => fs.writeFileSync(m.owners, text, { mode: 0o600 });
const ensure = (m) => ensureCodexBotsConfig(m.paths, { env: { PATH: "/usr/bin:/bin" }, trial: false });
const at = (file) => {
  try {
    return fs.lstatSync(file).isSymbolicLink() ? fs.readlinkSync(file) : "file";
  } catch {
    return "none";
  }
};
const deniesOf = (m) => fs.readFileSync(path.join(m.paths.codexBotsDir, "config.toml"), "utf8").split("\n").filter((line) => line.endsWith('= "deny"')).map((line) => JSON.parse(line.split(" = ")[0]));

describe("the Codex Bots' sign-in", () => {
  it("is a link to the person's own, never a copy, with the folder and the link's own both denied to every command", () => {
    const m = machine();
    const before = fs.statSync(m.owners);
    const info = ensure(m);
    assert.equal(at(m.bots), m.owners);
    assert.deepEqual([info.sharedSignIn, info.authFilePresent, info.signInUnshareable, info.loginCommand], [true, true, false, "codex login"]);
    const denies = deniesOf(m);
    for (const dir of [path.join(m.real, ".codex"), fs.realpathSync(m.paths.codexBotsDir)]) assert.ok(denies.includes(dir), dir);
    const now = fs.statSync(m.owners);
    assert.deepEqual([now.ino, now.mtimeMs, now.mode, fs.readFileSync(m.owners, "utf8")], [before.ino, before.mtimeMs, before.mode, "MADE-UP-LOGIN\n"]);
    assert.deepEqual(fs.readdirSync(m.own), ["auth.json"], "nothing else is made in the person's folder");
  });

  it("is linked only once the config that denies it is written", (t) => {
    const m = machine();
    const link = fsModule.symlinkSync;
    let denied = null;
    fsModule.symlinkSync = (...args) => ((denied = deniesOf(m).includes(path.join(m.real, ".codex"))), link(...args));
    syncBuiltinESMExports();
    t.after(() => {
      fsModule.symlinkSync = link;
      syncBuiltinESMExports();
    });
    ensure(m);
    assert.equal(denied, true);
  });

  it("shares only the sign-in: nothing else of the person's Codex is linked or copied", () => {
    const m = machine();
    for (const name of ["config.toml", "AGENTS.md"]) fs.writeFileSync(path.join(m.own, name), "PERSONS-OWN\n");
    for (const name of ["skills", "sessions", "rules", "prompts"]) fs.mkdirSync(path.join(m.own, name));
    ensure(m);
    const made = fs.readdirSync(m.paths.codexBotsDir);
    assert.deepEqual(made.filter((name) => at(path.join(m.paths.codexBotsDir, name)) !== "file"), ["auth.json"]);
    for (const name of made.filter((each) => each !== "auth.json")) assert.doesNotMatch(fs.readFileSync(path.join(m.paths.codexBotsDir, name), "utf8"), /PERSONS-OWN/);
  });

  it("is the one in $CODEX_HOME when the person set it, denied there, and its command names it", () => {
    const m = machine({ codexHome: "elsewhere" });
    const info = ensure(m);
    assert.equal(at(m.bots), m.owners);
    assert.equal(info.loginCommand, `CODEX_HOME=${m.own} codex login`);
    assert.ok(deniesOf(m).includes(path.join(m.real, "elsewhere")));
  });

  it("never comes from a $CODEX_HOME that can't be denied, that is OpenBots' own, or a live install's", () => {
    const m = machine();
    const dirOf = (value) => codexSignInDir({ CODEX_HOME: value }, { home: m.home, root: m.paths.root, projectsDir: m.paths.projectsDir, liveDirs: [path.join(m.home, ".live")] });
    for (const value of [m.home, m.paths.codexBotsDir, path.join(m.home, ".live", "codex"), "relative"]) assert.equal(dirOf(value), null, value);
    assert.equal(dirOf(""), path.join(m.home, ".codex"));
  });

  it("made earlier with the Bots' own command stays: never replaced, never removed", () => {
    const m = machine();
    fs.mkdirSync(m.paths.codexBotsDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(m.bots, "MADE-UP-BOTS-OWN\n", { mode: 0o600 });
    for (let pass = 0; pass < 2; pass += 1) {
      const info = ensure(m);
      assert.equal(fs.readFileSync(m.bots, "utf8"), "MADE-UP-BOTS-OWN\n");
      assert.deepEqual([at(m.bots), info.sharedSignIn, info.authFilePresent, info.loginCommand], ["file", false, true, `CODEX_HOME=${m.paths.codexBotsDir} codex login`]);
      assert.equal(info.signInUnshareable, false, "nothing is wrong: it is the one in use");
      fs.rmSync(m.owners, { force: true });
    }
  });

  it("a link somebody else made there stays too", () => {
    const m = machine();
    fs.mkdirSync(m.paths.codexBotsDir, { recursive: true, mode: 0o700 });
    fs.symlinkSync(path.join(m.real, "another.json"), m.bots);
    assert.equal(ensure(m).sharedSignIn, false);
    assert.equal(at(m.bots), path.join(m.real, "another.json"));
  });

  it("goes when the person signs out (so the Bots' own command writes the Bots' own), and is back when they sign in", () => {
    const m = machine();
    ensure(m);
    fs.rmSync(m.owners);
    assert.equal(codexBotsInfo(m.paths).sharedSignIn, false, "at once, before the link goes");
    const out = ensure(m);
    assert.deepEqual([at(m.bots), out.authFilePresent, out.loginCommand], ["none", false, `CODEX_HOME=${m.paths.codexBotsDir} codex login`]);
    signIn(m, "MADE-UP-SECOND\n");
    assert.equal(ensure(m).sharedSignIn, true);
    assert.equal(at(m.bots), m.owners);
  });

  it("follows a $CODEX_HOME that changed since the last start", () => {
    const m = machine();
    ensure(m);
    const other = path.join(m.home, "elsewhere");
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, "auth.json"), "MADE-UP-OTHER\n");
    m.paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: m.paths.root } }), { home: m.home, env: { CODEX_HOME: other } });
    assert.equal(ensure(m).sharedSignIn, true);
    assert.equal(at(m.bots), path.join(other, "auth.json"));
  });

  it("isn't shared while a command could read the folder it is in (a Codex installed inside it), and the link goes", () => {
    const m = machine();
    ensure(m);
    fs.mkdirSync(path.join(m.real, ".codex", "sessions"));
    const bin = path.join(m.real, ".codex", "packages", "bin");
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, "codex"), "#!/bin/sh\necho codex-cli 0.166.0\n", { mode: 0o755 });
    const info = ensureCodexBotsConfig(m.paths, { env: { PATH: `${bin}:/usr/bin:/bin` }, trial: false });
    const denies = deniesOf(m);
    assert.ok(!denies.includes(path.join(m.real, ".codex")), "that deny would stop Codex itself");
    assert.ok(denies.includes(path.join(m.real, ".codex", "auth.json")) && denies.includes(path.join(m.real, ".codex", "sessions")), "what is beside Codex there is denied");
    assert.ok(!denies.some((entry) => `${bin}/`.startsWith(`${entry}/`)), "nothing on the way to Codex is");
    assert.deepEqual([at(m.bots), info.sharedSignIn, info.signInUnshareable, info.loginCommand], ["none", false, true, `CODEX_HOME=${m.paths.codexBotsDir} codex login`]);
    assert.ok(info.problems.some((problem) => problem.includes("own Codex sign-in isn't used for Bots")));
  });

  it("isn't shared when the file is itself a link into a folder a command could read, nor with a deny on the file alone", () => {
    const m = machine({ signedIn: false });
    const dotfiles = path.join(m.real, "dotfiles");
    fs.mkdirSync(dotfiles);
    fs.writeFileSync(path.join(dotfiles, "codex.json"), "MADE-UP\n");
    fs.symlinkSync(path.join(dotfiles, "codex.json"), m.owners);
    assert.equal(ensure(m).signInUnshareable, true);
    assert.equal(at(m.bots), "none");
    const folder = path.join(m.real, ".codex");
    assert.equal(shareCodexSignIn(m.paths, { denied: [folder, path.join(dotfiles, "codex.json")] }).linked, null);
    assert.equal(shareCodexSignIn(m.paths, { denied: [folder, dotfiles] }).linked, m.owners);
  });

  it("shares nothing, and says nothing is wrong, for a person not signed in to Codex", () => {
    const m = machine({ signedIn: false });
    const info = ensure(m);
    assert.deepEqual([at(m.bots), info.sharedSignIn, info.authFilePresent, info.signInUnshareable], ["none", false, false, false]);
    assert.ok(!info.problems.some((problem) => /sign-in/.test(problem)));
  });

  it("is never opened by OpenBots: a file it can't read is shared all the same", { skip: process.getuid?.() === 0 }, () => {
    const m = machine();
    fs.chmodSync(m.owners, 0);
    assert.equal(ensure(m).sharedSignIn, true);
  });

  it("codexSignInMark changes at a sign-in and a sign-out, not at a token refresh", () => {
    const m = machine();
    const signedIn = codexSignInMark(m.paths);
    fs.writeFileSync(`${m.owners}.new`, "MADE-UP-REFRESHED\n");
    fs.renameSync(`${m.owners}.new`, m.owners);
    assert.equal(codexSignInMark(m.paths), signedIn);
    fs.rmSync(m.owners);
    const signedOut = codexSignInMark(m.paths);
    assert.notEqual(signedOut, signedIn);
    fs.mkdirSync(m.paths.codexBotsDir, { recursive: true });
    fs.writeFileSync(m.bots, "MADE-UP-BOTS-OWN\n");
    assert.notEqual(codexSignInMark(m.paths), signedOut, "the Bots' own came: when it goes, the person's is shared again");
    assert.equal(codexLogin(m.paths).shared, false);
  });
});
