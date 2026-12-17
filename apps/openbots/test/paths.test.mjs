import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { assertIsolated, botTmpRoot, canonicalPath, dedicatedHomeEnabled, ensureDirs, ensureServerHome, hardenStateTree, homeShort, IsolationError, nativeResolveNote, nativeVersionsDir, resetRefusal, resolveLayout, resolveNativeBinary, sweepShortBotTmps, wrappedNativeBinary } from "../src/paths.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { botTmpTooLong } from "../src/control/sandbox.mjs";

/** A fake machine: /real/home is the user's home and /link-home is a symlink to it. */
function fakeHome() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-paths-")));
  const realHome = path.join(root, "real", "home");
  fs.mkdirSync(path.join(realHome, ".t3", "userdata"), { recursive: true });
  fs.mkdirSync(path.join(realHome, ".local", "state", "t3code-nightly"), { recursive: true });
  const linkHome = path.join(root, "link-home");
  fs.symlinkSync(realHome, linkHome);
  return { root, realHome, linkHome, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const layoutFor = (root, t3Home = path.join(root, "t3home")) => ({ ...resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: root } }), t3Home });

describe("canonicalPath", () => {
  it("resolves symlinks of the nearest existing ancestor", () => {
    const home = fakeHome();
    try {
      assert.equal(canonicalPath(path.join(home.linkHome, ".t3", "nope", "deeper")), path.join(home.realHome, ".t3", "nope", "deeper"));
      assert.equal(canonicalPath(path.join(home.linkHome, "x", "..", ".t3")), path.join(home.realHome, ".t3"));
    } finally {
      home.cleanup();
    }
  });
});

describe("assertIsolated", () => {
  // Another live T3 build, named by $OPEN_BOTS_LIVE_T3_DIRS (paths.mjs liveT3Entries).
  const options = (home) => ({ homes: [home.linkHome], skipGitCheck: true, env: { OPEN_BOTS_LIVE_T3_DIRS: path.join(".local", "state", "t3code-nightly") } });

  it("refuses the live ports", () => {
    const home = fakeHome();
    try {
      const layout = layoutFor(path.join(home.realHome, "opne-bots-dev"));
      for (const port of [3773, 3774]) assert.throws(() => assertIsolated(layout, [port], options(home)), IsolationError);
      assert.throws(() => assertIsolated(layout, [0], options(home)), IsolationError);
      assert.doesNotThrow(() => assertIsolated(layout, [4773, 5174], options(home)));
    } finally {
      home.cleanup();
    }
  });

  it("refuses a server home inside a git checkout, read from its files with no git on PATH", () => {
    const home = fakeHome();
    const savedPath = process.env.PATH;
    try {
      const checks = { homes: [home.linkHome], env: options(home).env };
      // No `git` to run: on a Mac without the command line tools it is a stand-in that offers to install them.
      process.env.PATH = path.join(home.realHome, "no-tools");
      const repo = path.join(home.realHome, "repo");
      fs.mkdirSync(path.join(repo, ".git"), { recursive: true });
      fs.writeFileSync(path.join(repo, ".git", "HEAD"), "ref: refs/heads/main\n");
      // The server home doesn't exist yet: its nearest existing dir is looked up from.
      assert.throws(() => assertIsolated(layoutFor(path.join(repo, "dev"), path.join(repo, "dev", "missing", "t3home")), [4773], checks), (error) => error instanceof IsolationError && error.message.includes(`inside the git checkout ${repo};`));
      // Through a symlinked home, as git resolves it.
      assert.throws(() => assertIsolated(layoutFor(path.join(home.linkHome, "repo", "dev")), [4773], checks), /inside the git checkout/);
      // A worktree's `.git` is a file naming its git dir.
      const worktree = path.join(home.realHome, "worktree");
      fs.mkdirSync(worktree);
      fs.writeFileSync(path.join(worktree, ".git"), `gitdir: ${path.join(repo, ".git", "worktrees", "w")}\n`);
      assert.throws(() => assertIsolated(layoutFor(path.join(worktree, "dev")), [4773], checks), (error) => error.message.includes(`inside the git checkout ${worktree};`));
      // Not a repository: a `.git` dir with no HEAD, a `.git` file that names nothing.
      const near = path.join(home.realHome, "near");
      fs.mkdirSync(path.join(near, ".git"), { recursive: true });
      fs.writeFileSync(path.join(home.realHome, ".git"), "not a gitfile\n");
      assert.doesNotThrow(() => assertIsolated(layoutFor(path.join(near, "dev")), [4773], checks));
    } finally {
      process.env.PATH = savedPath;
      home.cleanup();
    }
  });

  it("refuses ~/.t3 under every spelling, existing or not", () => {
    const home = fakeHome();
    try {
      for (const root of [
        path.join(home.linkHome, ".t3", "obtest"), // the reviewer's bypass: symlinked $HOME, missing dir
        path.join(home.realHome, ".t3", "obtest"),
        path.join(home.linkHome, ".t3"),
        path.join(home.linkHome, "x", "..", ".t3", "scratch", "dev"),
        path.join(home.linkHome, ".local", "state", "t3code-nightly", "dev"),
      ]) {
        assert.throws(() => assertIsolated(layoutFor(root), [4773], options(home)), IsolationError, root);
        assert.equal(fs.existsSync(root) && root.endsWith("obtest"), false, "the guard must not create directories");
      }
    } finally {
      home.cleanup();
    }
  });

  it("refuses a state root that contains the live install", () => {
    const home = fakeHome();
    try {
      assert.throws(() => assertIsolated(layoutFor(home.linkHome), [4773], options(home)), IsolationError);
    } finally {
      home.cleanup();
    }
  });

  it("refuses a T3 home overridden into ~/.t3", () => {
    const home = fakeHome();
    try {
      const layout = layoutFor(path.join(home.realHome, "opne-bots-dev"), path.join(home.linkHome, ".t3", "userdata"));
      assert.throws(() => assertIsolated(layout, [4773], options(home)), IsolationError);
    } finally {
      home.cleanup();
    }
  });

  it("accepts a sibling directory of ~/.t3", () => {
    const home = fakeHome();
    try {
      assert.doesNotThrow(() => assertIsolated(layoutFor(path.join(home.linkHome, "opne-bots-dev")), [4773], options(home)));
      assert.doesNotThrow(() => assertIsolated(layoutFor(path.join(home.linkHome, ".t3-not-really")), [4773], options(home)));
    } finally {
      home.cleanup();
    }
  });

  it("refuses a T3 home inside a git checkout, even before it exists", () => {
    const home = fakeHome();
    try {
      const repo = path.join(home.realHome, "repo");
      fs.mkdirSync(repo);
      spawnSync("git", ["init", "-q", repo]);
      const layout = layoutFor(path.join(home.realHome, "outside"), path.join(repo, "not", "yet", "t3home"));
      assert.throws(() => assertIsolated(layout, [4773], { homes: [home.linkHome] }), /git checkout/);
      assert.equal(fs.existsSync(path.join(repo, "not")), false);
    } finally {
      home.cleanup();
    }
  });
});

describe("homeShort: a path as `status` and `start` both write it", () => {
  it("is ~/… inside the home, and nothing else is rewritten", () => {
    assert.equal(homeShort("/Users/sam/.openbots", "/Users/sam"), "~/.openbots");
    assert.equal(homeShort("/Users/sam/.openbots/logs", "/Users/sam/"), "~/.openbots/logs");
    assert.equal(homeShort("/Users/sam", "/Users/sam"), "~");
    assert.equal(homeShort("/Users/samuel/.openbots", "/Users/sam"), "/Users/samuel/.openbots", "a longer name is another home");
    assert.equal(homeShort("/srv/openbots", "/Users/sam"), "/srv/openbots");
    assert.equal(homeShort("/srv/openbots", "/"), "/srv/openbots", "a home of / shortens nothing");
  });

  it("is ~/… under either spelling of a home reached through a link (/var/… is /private/var/… on a Mac)", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-home-link-"));
    try {
      fs.mkdirSync(path.join(base, "real"));
      const real = fs.realpathSync(path.join(base, "real"));
      const link = path.join(base, "link");
      fs.symlinkSync(real, link);
      assert.equal(homeShort(path.join(real, ".openbots"), link), "~/.openbots");
      assert.equal(homeShort(path.join(link, ".openbots"), link), "~/.openbots");
      assert.equal(homeShort(`${real}x/.openbots`, link), `${real}x/.openbots`, "a longer name is another folder");
      fs.symlinkSync("/", path.join(base, "root"));
      for (const p of ["/srv/openbots", "/"]) assert.equal(homeShort(p, path.join(base, "root")), p, "a home that is / through a link shortens nothing");
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});

describe("the server's data dir (fix/cli-polish)", () => {
  it("is <root>/t3 (prod) or <root>/t3home (dev), else OPEN_BOTS_SERVER_HOME or its older name OPEN_BOTS_T3_HOME; the two disagreeing throw", () => {
    const at = (dev, env) => resolveLayout({ dev, env: { OPEN_BOTS_HOME: "/s/prod", OPEN_BOTS_DEV_DIR: "/s/dev", ...env }, home: "/u" }).t3Home;
    assert.equal(at(false, {}), "/s/prod/t3");
    assert.equal(at(true, {}), "/s/dev/t3home");
    assert.equal(at(false, { OPEN_BOTS_SERVER_HOME: "/data/server" }), "/data/server");
    assert.equal(at(true, { OPEN_BOTS_T3_HOME: "/data/old" }), "/data/old");
    assert.equal(at(false, { OPEN_BOTS_SERVER_HOME: "/data/x/", OPEN_BOTS_T3_HOME: "/data/x" }), "/data/x", "the same path, spelled two ways");
    assert.equal(at(false, { OPEN_BOTS_SERVER_HOME: "", OPEN_BOTS_T3_HOME: "" }), "/s/prod/t3", "empty is unset");
    assert.throws(() => at(false, { OPEN_BOTS_SERVER_HOME: "/data/a", OPEN_BOTS_T3_HOME: "/data/b" }), /OPEN_BOTS_SERVER_HOME=\/data\/a and OPEN_BOTS_T3_HOME=\/data\/b disagree/);
  });
});

describe("the dedicated $HOME OpenBots' T3 runs with (FOUNDATION §11h)", () => {
  it("is <root>/home in dev and prod, macOS too, unless OPEN_BOTS_DEDICATED_HOME=0", () => {
    const dev = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: "/s/dev" }, home: "/u" });
    assert.equal(dev.dedicatedHome, true);
    assert.equal(dev.serverHome, "/s/dev/home");
    assert.equal(dev.userHome, "/u");
    const prod = resolveLayout({ dev: false, env: {}, home: "/Users/u" });
    assert.equal(prod.serverHome, "/Users/u/.openbots/home");
    const off = resolveLayout({ dev: false, env: { OPEN_BOTS_DEDICATED_HOME: "0" }, home: "/Users/u" });
    assert.deepEqual([off.dedicatedHome, off.serverHome], [false, "/Users/u"]);
    assert.equal(dedicatedHomeEnabled({ OPEN_BOTS_DEDICATED_HOME: "1" }), true);
    assert.equal(dedicatedHomeEnabled({}), true);
  });

  it("on macOS keeps the Bots temp root in the state root while Claude's 44 bytes allow, else a short one per root in /private/tmp", () => {
    assert.equal(botTmpRoot("/Users/someone/.openbots", { platform: "darwin", uid: 501 }), "/Users/someone/.openbots/bot-tmp");
    const long = botTmpRoot("/Users/a-long-user-name/.openbots", { platform: "darwin", uid: 501, parent: "/private/tmp" });
    assert.match(long, /^\/private\/tmp\/o[0-9a-f]{10}$/);
    assert.notEqual(long, botTmpRoot("/Users/a-long-user-name/other", { platform: "darwin", uid: 501, parent: "/private/tmp" }), "one per state root");
    assert.notEqual(long, botTmpRoot("/Users/a-long-user-name/.openbots", { platform: "darwin", uid: 502, parent: "/private/tmp" }), "one per user");
    assert.equal(botTmpRoot("/Users/a-long-user-name/.openbots", { platform: "linux", uid: 501 }), "/Users/a-long-user-name/.openbots/bot-tmp");
  });

  it("fits Claude's 44 bytes on macOS for every uid, up to a 32-bit uid's 10 digits", () => {
    for (const uid of [0, 501, 1234, 12345678, 4294967295]) {
      const short = botTmpRoot("/Users/a-long-user-name/.openbots", { platform: "darwin", uid, parent: "/private/tmp" });
      assert.ok(Buffer.byteLength(`${short}/claude-${uid}`) <= 44, `${short}/claude-${uid}`);
      assert.equal(botTmpTooLong(short, { platform: "darwin", uid }), null, `uid ${uid}`);
      const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: "/Users/a-long-user-name/.openbots" }, platform: "darwin", uid });
      assert.deepEqual([layout.uid, controlPaths(layout).uid], [uid, uid]);
    }
    assert.equal(Buffer.byteLength(`${botTmpRoot("/Users/a-long-user-name/.openbots", { platform: "darwin", uid: 4294967295, parent: "/private/tmp" })}/claude-4294967295`), 42);
  });

  it("sweeps only this user's marked short temp roots whose state root is gone", () => {
    const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-sweep-")));
    try {
      const uid = process.getuid();
      const make = (name, root) => {
        const dir = path.join(parent, name);
        fs.mkdirSync(path.join(dir, `claude-${uid}`), { recursive: true });
        if (root !== null) fs.writeFileSync(path.join(dir, ".openbots-root"), `${root}\n`);
        return dir;
      };
      const gone = make("oaaaaaaaaaa", path.join(parent, "removed-root"));
      const goneOlder = make(`o${uid}-aaaaaa`, path.join(parent, "removed-root"));
      const live = make("obbbbbbbbbb", parent);
      const unmarked = make("occcccccccc", null);
      fs.symlinkSync(gone, path.join(parent, "odddddddddd"));
      fs.mkdirSync(path.join(parent, "oother-eeeeee"));
      assert.deepEqual(sweepShortBotTmps({ parent, uid }).sort(), [gone, goneOlder].sort());
      assert.deepEqual(fs.readdirSync(parent).sort(), [path.basename(live), path.basename(unmarked), "odddddddddd", "oother-eeeeee"].sort());
    } finally {
      fs.rmSync(parent, { recursive: true, force: true });
    }
  });

  it("is created owner-only with the other dirs, and never inside a live T3 install", () => {
    const home = fakeHome();
    try {
      const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(home.realHome, "opne-bots-dev") }, home: home.realHome });
      ensureDirs(layout);
      assert.equal(fs.statSync(layout.serverHome).mode & 0o777, 0o700);
      assert.deepEqual(fs.readdirSync(layout.serverHome), []);
      assert.equal(ensureServerHome({ ...layout, dedicatedHome: false }), null);
      // The home is an isolation candidate like the T3 home.
      assert.throws(() => assertIsolated({ ...layout, serverHome: path.join(home.linkHome, ".t3", "home") }, [4773], options(home)), IsolationError);
      assert.doesNotThrow(() => assertIsolated(layout, [4773], options(home)));
    } finally {
      home.cleanup();
    }
  });

  it("on macOS links only Library/Keychains to the user's, remakes a link pointed elsewhere, and leaves a real folder there", () => {
    const home = fakeHome();
    try {
      const keychains = path.join(home.realHome, "Library", "Keychains");
      fs.mkdirSync(keychains, { recursive: true });
      const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(home.realHome, "opne-bots-dev") }, home: home.realHome });
      const link = path.join(layout.serverHome, "Library", "Keychains");
      ensureServerHome(layout, { platform: "linux" });
      assert.deepEqual(fs.readdirSync(layout.serverHome), [], "Linux: nothing linked");
      ensureServerHome(layout, { platform: "darwin" });
      assert.equal(fs.readlinkSync(link), keychains);
      assert.deepEqual(fs.readdirSync(layout.serverHome), ["Library"]);
      assert.deepEqual(fs.readdirSync(path.dirname(link)), ["Keychains"]);
      fs.unlinkSync(link);
      fs.symlinkSync(home.realHome, link);
      ensureServerHome(layout, { platform: "darwin" });
      assert.equal(fs.readlinkSync(link), keychains, "a link to somewhere else is remade");
      fs.unlinkSync(link);
      fs.mkdirSync(link);
      ensureServerHome(layout, { platform: "darwin" });
      assert.equal(fs.lstatSync(link).isDirectory(), true, "a real folder is left");
      const bare = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(home.realHome, "bare") }, home: path.join(home.realHome, "nobody") });
      ensureServerHome(bare, { platform: "darwin" });
      assert.deepEqual(fs.readdirSync(bare.serverHome), [], "no keychains folder to link to: nothing");
    } finally {
      home.cleanup();
    }
  });

  it("on this Mac: the dedicated home finds the login keychain, as Claude's `security` calls do", { skip: process.platform !== "darwin" && "macOS only: the login keychain" }, () => {
    const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-keychain-")));
    try {
      // A stand-in user home with a login keychain file planted (the tests' HOME is a stranger's, and
      // the real one is never read): `security` finds a default keychain only through
      // $HOME/Library/Keychains, and this asks where it is, never what it holds.
      const userHome = path.join(scratch, "user");
      const login = path.join(userHome, "Library", "Keychains", "login.keychain-db");
      fs.mkdirSync(path.dirname(login), { recursive: true });
      fs.writeFileSync(login, "");
      const layout = { dedicatedHome: true, userHome, serverHome: path.join(scratch, "home") };
      const keychain = (homeDir) => spawnSync("/usr/bin/security", ["default-keychain", "-d", "user"], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: homeDir } });
      fs.mkdirSync(path.join(scratch, "bare"));
      assert.notEqual(keychain(path.join(scratch, "bare")).status, 0, "control: a moved $HOME alone finds no keychain");
      assert.equal(keychain(userHome).status, 0, "control: the stand-in user home has one");
      ensureServerHome(layout, { platform: "darwin" });
      const found = keychain(layout.serverHome);
      assert.equal(found.status, 0, found.stderr);
      assert.match(found.stdout, /login\.keychain-db/);
      assert.ok(found.stdout.includes(login), `the user's keychain, through the link: ${found.stdout}`);
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });
  // Another live T3 build, named by $OPEN_BOTS_LIVE_T3_DIRS (paths.mjs liveT3Entries).
  const options = (home) => ({ homes: [home.linkHome], skipGitCheck: true, env: { OPEN_BOTS_LIVE_T3_DIRS: path.join(".local", "state", "t3code-nightly") } });
});

describe("the state tree is owner-only (fresh-install QA FI-15)", () => {
  it("tightens an older install's root, T3 data, logs, run files and Bot folders, and leaves links and tighter modes alone", () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-harden-")));
    try {
      const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "state") }, home: root, platform: "linux" });
      const userdata = path.join(layout.t3Home, "userdata");
      const made = (file, mode, text = "x") => {
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o755 });
        fs.writeFileSync(file, text);
        fs.chmodSync(file, mode);
        return file;
      };
      const db = made(path.join(userdata, "statev2.sqlite"), 0o644);
      const trace = made(path.join(userdata, "logs", "server.trace.ndjson"), 0o644);
      const log = made(path.join(layout.logDir, "t3.log"), 0o644);
      const memory = made(path.join(layout.projectsDir, "chief", "MEMORY.md"), 0o644);
      const tools = made(path.join(layout.toolsDir, "bin", "bwrap"), 0o555);
      const outside = made(path.join(root, "elsewhere", "secret"), 0o644);
      fs.symlinkSync(outside, path.join(userdata, "link"));
      for (const dir of [layout.root, layout.t3Home, userdata, layout.projectsDir, path.join(layout.projectsDir, "chief"), layout.logDir]) fs.chmodSync(dir, 0o755);
      const already = made(path.join(userdata, "settings.json"), 0o400);
      const changed = hardenStateTree(layout);
      const mode = (p) => fs.statSync(p).mode & 0o777;
      assert.equal(mode(layout.root), 0o700);
      for (const dir of [layout.t3Home, userdata, path.join(userdata, "logs"), layout.projectsDir, path.join(layout.projectsDir, "chief"), layout.logDir]) assert.equal(mode(dir), 0o700, dir);
      for (const file of [db, trace, log]) assert.equal(mode(file), 0o600, file);
      // A Bot's own files stay as they are (nobody else can reach them now); so do the 0555 tools and tighter modes.
      assert.equal(mode(memory), 0o644);
      assert.equal(mode(tools), 0o555);
      assert.equal(mode(already), 0o400);
      assert.equal(mode(outside), 0o644, "a symlink is never followed");
      assert.ok(changed.includes(layout.root) && changed.includes(db) && !changed.includes(already));
      assert.deepEqual(hardenStateTree(layout), [], "a second run has nothing to do");
      // A fresh install is created that way.
      const fresh = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "fresh") }, home: root, platform: "linux" });
      ensureDirs(fresh);
      for (const dir of [fresh.root, fresh.runDir, fresh.logDir, fresh.t3Home, fresh.serverHome]) assert.equal(mode(dir), 0o700, dir);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("reset deletes only a T3 home inside the state root (security review of FI-06)", () => {
  it("refuses a T3 home outside the root, the root itself, a link, and one that is or holds the home, the Bot folders or the run dir", () => {
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-reset-")));
    const home = path.join(base, "home");
    const root = path.join(home, ".openbots");
    fs.mkdirSync(path.join(root, "t3"), { recursive: true });
    const layout = (env = {}) => resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: root, ...env }, home });
    const homes = [home];
    assert.equal(resetRefusal(layout(), { homes }), null, "<root>/t3");
    assert.equal(resetRefusal(layout({ OPEN_BOTS_T3_HOME: path.join(root, "t3-other") }), { homes }), null, "absent, inside the root");
    assert.equal(resetRefusal(layout({ OPEN_BOTS_T3_HOME: "" }), { homes }), null, "an empty variable is unset");
    assert.match(resetRefusal(layout({ OPEN_BOTS_T3_HOME: path.join(base, "elsewhere") }), { homes }), /not inside this install's state root/);
    assert.match(resetRefusal(layout({ OPEN_BOTS_T3_HOME: root }), { homes }), /not inside this install's state root/);
    assert.match(resetRefusal(layout({ OPEN_BOTS_T3_HOME: path.join(root, "t3", "..", "..") }), { homes }), /not inside/);
    assert.match(resetRefusal(layout({ OPEN_BOTS_T3_HOME: path.join(root, "projects") }), { homes }), /is or contains .*projects/);
    assert.match(resetRefusal(layout({ OPEN_BOTS_T3_HOME: path.join(root, "run") }), { homes }), /is or contains .*run/);
    assert.match(resetRefusal(layout({ OPEN_BOTS_T3_HOME: path.join(root, "home") }), { homes }), /is or contains .*home/, "T3's dedicated $HOME");
    // Another spelling of the user's home inside the T3 home.
    assert.match(resetRefusal(layout(), { homes: [path.join(root, "t3", "me")] }), /is or contains .*t3\/me/);
    // A link to inside the root, and a T3 home reached through a linked parent that leads outside it.
    fs.mkdirSync(path.join(root, "real-t3"));
    fs.symlinkSync(path.join(root, "real-t3"), path.join(root, "linked-t3"));
    assert.match(resetRefusal(layout({ OPEN_BOTS_T3_HOME: path.join(root, "linked-t3") }), { homes }), /symbolic link/);
    fs.mkdirSync(path.join(base, "outside", "t3"), { recursive: true });
    fs.symlinkSync(path.join(base, "outside"), path.join(root, "via"));
    assert.match(resetRefusal(layout({ OPEN_BOTS_T3_HOME: path.join(root, "via", "t3") }), { homes }), /not inside this install's state root/);
    fs.rmSync(base, { recursive: true, force: true });
  });
});

describe("host path lists and pointers never name the whole home or / (review L4)", () => {
  it("drops `.`, `./` and `/` from path lists, and a pointer to the home or /", async () => {
    const { coversHomeOrRoot, envPathList } = await import("../src/paths.mjs");
    const { homePointers } = await import("../src/control/sandbox.mjs");
    assert.deepEqual(envPathList("X", { X: [".", "./", "/", ".corp-sso", "/opt/secrets"].join(path.delimiter) }), [".corp-sso", "/opt/secrets"]);
    assert.equal(coversHomeOrRoot("/home/u", "."), true);
    assert.equal(coversHomeOrRoot("/home/u", "/home/u/"), true);
    assert.equal(coversHomeOrRoot("/home/u", "/"), true);
    assert.equal(coversHomeOrRoot("/home/u", ".wrapper"), false);
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-pointers-")));
    try {
      fs.mkdirSync(path.join(home, ".wrapper"));
      const names = homePointers({ env: { OPEN_BOTS_HOME_POINTERS: "WHOLE=.,ROOT=/,TOOL=.wrapper" }, home, serverHome: path.join(home, "srv") }).map((entry) => entry.name);
      assert.deepEqual(names, ["TOOL"]);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("wrappedNativeBinary", () => {
  const scratch = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-wrapped-")));
  const native = (file) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "\x7fELF native", { mode: 0o755 });
    return file;
  };
  const script = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, { mode: 0o755 });
    return file;
  };

  it("follows a wrapper script's last exec: a literal path, $HOME, the script's own folder", () => {
    const root = scratch();
    try {
      const real = native(path.join(root, "opt", "codex-native", "codex"));
      const literal = script(path.join(root, "bin1", "codex"), `#!/bin/sh\n# exec /nowhere\nexport X=1\nexec /nowhere "$@"\nexec "${real}" "$@"\n`);
      assert.equal(wrappedNativeBinary(literal, "codex"), real);
      const fromHome = script(path.join(root, "bin2", "codex"), '#!/bin/sh\nexec -a codex "$HOME/opt/codex-native/codex" "$@"\n');
      assert.equal(wrappedNativeBinary(fromHome, "codex", { home: root }), real);
      native(path.join(root, "bin3", "libexec-codex"));
      const ownDir = script(path.join(root, "bin3", "codex"), '#!/usr/bin/env bash\nset -e\nexec "$(dirname "$0")/libexec-codex" "$@" # the real one\n');
      assert.equal(wrappedNativeBinary(ownDir, "codex"), path.join(root, "bin3", "libexec-codex"));
      // $0 is the link on PATH, not the script it resolves to.
      fs.mkdirSync(path.join(root, "onpath"));
      native(path.join(root, "onpath", "libexec-codex"));
      fs.symlinkSync(ownDir, path.join(root, "onpath", "codex"));
      assert.equal(wrappedNativeBinary(path.join(root, "onpath", "codex"), "codex"), path.join(root, "onpath", "libexec-codex"));
      // Through a second script.
      const outer = script(path.join(root, "bin4", "codex"), `#!/bin/sh\nexec ${literal} "$@"\n`);
      assert.equal(wrappedNativeBinary(outer, "codex"), real);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("names nothing it can't read without running: a variable, a missing or untrusted target, a native binary", () => {
    const root = scratch();
    try {
      const real = native(path.join(root, "opt", "codex"));
      assert.equal(wrappedNativeBinary(script(path.join(root, "a", "codex"), '#!/bin/sh\nexec "$CODEX_BIN" "$@"\n'), "codex"), null);
      assert.equal(wrappedNativeBinary(script(path.join(root, "b", "codex"), `#!/bin/sh\nexec ${root}/missing "$@"\n`), "codex"), null);
      assert.equal(wrappedNativeBinary(script(path.join(root, "c", "codex"), "#!/bin/sh\ncodex-real \"$@\"\n"), "codex"), null);
      fs.chmodSync(real, 0o777);
      assert.equal(wrappedNativeBinary(script(path.join(root, "d", "codex"), `#!/bin/sh\nexec ${real} "$@"\n`), "codex"), null, "writable by others");
      fs.chmodSync(real, 0o755);
      assert.equal(wrappedNativeBinary(real, "codex"), null, "a native binary is no wrapper");
      const loop = path.join(root, "e", "codex");
      script(loop, `#!/bin/sh\nexec ${loop} "$@"\n`);
      assert.equal(wrappedNativeBinary(loop, "codex"), null);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("finds a tool manager's newest version dir behind a dispatcher in <prefix>/bin", () => {
    const root = scratch();
    try {
      const prefix = path.join(root, ".tools");
      const dispatcher = native(path.join(prefix, "tools", "manager", "1.0", "dispatch"));
      native(path.join(prefix, "tools", "codex", "0.162.1.654", "codex"));
      const newest = native(path.join(prefix, "tools", "codex", "0.162.1.656", "codex"));
      native(path.join(prefix, "tools", "codex", "0.99.0", "codex"));
      fs.mkdirSync(path.join(prefix, "tools", "codex", "notes"));
      fs.mkdirSync(path.join(prefix, "bin"));
      fs.symlinkSync(dispatcher, path.join(prefix, "bin", "codex"));
      assert.equal(wrappedNativeBinary(path.join(prefix, "bin", "codex"), "codex"), newest);
      // A newest dir without a trusted binary gives nothing, never an older version (review L1).
      script(path.join(prefix, "tools", "codex", "0.163.0", "codex"), "#!/bin/sh\n");
      assert.equal(wrappedNativeBinary(path.join(prefix, "bin", "codex"), "codex"), null);
      fs.rmSync(path.join(prefix, "tools", "codex", "0.163.0", "codex"));
      native(path.join(prefix, "tools", "codex", "0.163.0", "codex"));
      fs.chmodSync(path.join(prefix, "tools", "codex", "0.163.0", "codex"), 0o777);
      assert.equal(wrappedNativeBinary(path.join(prefix, "bin", "codex"), "codex"), null, "writable by others");
      fs.rmSync(path.join(prefix, "tools", "codex", "0.163.0"), { recursive: true });
      // bin/codex linked straight to a version is that binary itself.
      fs.symlinkSync(path.join(prefix, "tools", "codex", "0.162.1.654", "codex"), path.join(prefix, "bin", "codex-direct"));
      fs.renameSync(path.join(prefix, "bin", "codex-direct"), path.join(prefix, "bin", "codex"));
      assert.equal(wrappedNativeBinary(path.join(prefix, "bin", "codex"), "codex"), null);
      // No such layout: nothing.
      assert.equal(wrappedNativeBinary(dispatcher, "codex"), null);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("resolveNativeBinary", () => {
  const scratch = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-resolve-")));
  const native = (file, mode = 0o755) => {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o755 });
    fs.writeFileSync(file, "\x7fELF stand-in", { mode });
    fs.chmodSync(file, mode);
    return file;
  };
  const codex = { ownName: (name) => name === "codex" };

  it("uses the hint while it runs, as before", () => {
    const root = scratch();
    try {
      const hint = native(path.join(root, "tools", "codex", "0.165.0", "codex"));
      native(path.join(root, "tools", "codex", "0.166.0", "codex"));
      const resolved = resolveNativeBinary(hint, codex);
      assert.deepEqual([resolved.path, resolved.source, resolved.hintProblem], [hint, "hint", null]);
      assert.equal(nativeResolveNote("Codex", "OPEN_BOTS_CODEX_NATIVE", resolved), null, "nothing to say");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("a stale hint: the newest sibling version, compared as numbers (0.10.0 over 0.9.0)", () => {
    const root = scratch();
    try {
      const tools = path.join(root, "tools", "codex");
      const hint = path.join(tools, "0.8.0", "codex");
      native(path.join(tools, "0.9.0", "codex"));
      const newest = native(path.join(tools, "0.10.0", "codex"));
      fs.mkdirSync(path.join(tools, "notes"));
      fs.writeFileSync(path.join(tools, "0.11.0.json"), "{}");
      const resolved = resolveNativeBinary(hint, codex);
      assert.deepEqual([resolved.path, resolved.source, resolved.version, resolved.hintVersion, resolved.hintProblem], [newest, "sibling", "0.10.0", "0.8.0", "not found"]);
      assert.equal(nativeResolveNote("Codex", "OPEN_BOTS_CODEX_NATIVE", resolved), "Codex: using 0.10.0 (the configured 0.8.0 is gone)");
      // Newer by mtime is not newer: 0.9.0 written last still loses.
      fs.utimesSync(path.join(tools, "0.9.0", "codex"), new Date(), new Date(Date.now() + 60_000));
      assert.equal(resolveNativeBinary(hint, codex).path, newest);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("skips a sibling that isn't executable, a script named codex, another name, an open dir", () => {
    const root = scratch();
    try {
      const tools = path.join(root, "tools", "codex");
      const hint = path.join(tools, "0.1.0", "codex");
      const good = native(path.join(tools, "0.2.0", "codex"));
      native(path.join(tools, "0.3.0", "codex"), 0o644);
      fs.mkdirSync(path.join(tools, "0.4.0"));
      fs.writeFileSync(path.join(tools, "0.4.0", "codex"), "#!/bin/sh\nexec /elsewhere/codex \"$@\"\n", { mode: 0o755 });
      native(path.join(tools, "0.5.0", "codex"), 0o777);
      native(path.join(tools, "0.6.0", "codex"));
      fs.chmodSync(path.join(tools, "0.6.0"), 0o777);
      native(path.join(tools, "0.7.0", "codex-launcher"));
      // A link named codex to a dispatcher, or into a dir others can write: not the provider's own.
      const dispatcher = native(path.join(root, "manager", "dispatch"));
      fs.mkdirSync(path.join(tools, "0.8.0"));
      fs.symlinkSync(dispatcher, path.join(tools, "0.8.0", "codex"));
      const open = native(path.join(root, "open", "codex"));
      fs.chmodSync(path.dirname(open), 0o777);
      fs.mkdirSync(path.join(tools, "0.9.0"));
      fs.symlinkSync(open, path.join(tools, "0.9.0", "codex"));
      assert.equal(resolveNativeBinary(hint, codex).path, good);
      // The tool dir itself open to others: no sibling at all.
      fs.chmodSync(tools, 0o777);
      assert.equal(resolveNativeBinary(hint, codex).path, null);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("then the fallbacks, in order, held to the same rules; none: the note names the setting", () => {
    const root = scratch();
    try {
      const hint = path.join(root, "tools", "codex", "0.1.0", "codex");
      const script = path.join(root, "wrap", "codex");
      fs.mkdirSync(path.dirname(script), { recursive: true });
      fs.writeFileSync(script, "#!/bin/sh\n", { mode: 0o755 });
      const seen = native(path.join(root, "seen", "codex"));
      const resolved = resolveNativeBinary(hint, { ...codex, fallbacks: [() => null, script, () => seen] });
      assert.deepEqual([resolved.path, resolved.source], [seen, "fallback"]);
      const none = resolveNativeBinary(hint, { ...codex, fallbacks: [script, native(path.join(root, "other", "launcher"))] });
      assert.equal(none.path, null);
      assert.equal(
        nativeResolveNote("Codex", "OPEN_BOTS_CODEX_NATIVE", none),
        `Codex: OPEN_BOTS_CODEX_NATIVE names ${hint}, which is gone, and no other Codex binary was found: point OPEN_BOTS_CODEX_NATIVE at the one installed now`,
      );
      // A relative or untrusted hint is passed over the same way, and said.
      assert.match(nativeResolveNote("Codex", "OPEN_BOTS_CODEX_NATIVE", resolveNativeBinary("codex", { ...codex, fallbacks: [seen] })), /^Codex: using .*seen\/codex \(the configured codex can't be used: not an absolute path\)$/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("an installer's version-named binaries: the newest sibling file", () => {
    const root = scratch();
    try {
      const versions = path.join(root, "share", "claude", "versions");
      native(path.join(versions, "2.1.9"));
      const newest = native(path.join(versions, "2.1.10"));
      const hint = path.join(versions, "2.1.8");
      assert.equal(nativeVersionsDir(hint), versions);
      const resolved = resolveNativeBinary(hint, { ownName: (name) => name === "claude" || /^\d+(\.\d+)+$/.test(name) });
      assert.deepEqual([resolved.path, resolved.version], [newest, "2.1.10"]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
