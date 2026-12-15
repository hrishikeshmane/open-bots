// The private-word scan's commit half (scripts/scan-private.mjs): throwaway repos with invented
// names, addresses and terms; git runs with no host config (HOME, GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { isPublishableEmail } from "../scan-private.mjs";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "scan-private.mjs");
const GOOD = { name: "Pat Example", email: "12345+pat@users.noreply.github.com" };
const BAD = { name: "Pat Example", email: "someone@corp.example" };
const WORDS = "# made-up terms\nzorblax\n/\\bquixfen\\b/i\n";

describe("scan-private: commits", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-scan-commits-"));
  after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, "home");
  fs.mkdirSync(home);
  // Nothing of the host's git or shell reaches git or the scan.
  const cleanEnv = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", LANG: "C.UTF-8" };
  const run = (cwd, args, extra = {}) => {
    const result = spawnSync("git", args, { cwd, encoding: "utf8", env: { ...cleanEnv, ...extra } });
    assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
    return result.stdout.trim();
  };
  let n = 0;
  /** A repo and a dev root (its list `words`; null: none). */
  function fixture(words = WORDS) {
    const root = path.join(base, String(n++));
    const repo = path.join(root, "repo");
    const dev = path.join(root, "dev");
    fs.mkdirSync(repo, { recursive: true });
    run(repo, ["init", "-q", "-b", "main"]);
    fs.writeFileSync(path.join(repo, "a.md"), "nothing private\n");
    run(repo, ["add", "-A"]);
    if (words !== null) {
      fs.mkdirSync(path.join(dev, "config"), { recursive: true });
      fs.writeFileSync(path.join(dev, "config", "private-words.txt"), words, { mode: 0o600 });
    }
    return { repo, dev };
  }
  /** One empty commit as `author` (committer too unless given); its short sha. */
  const commit = ({ repo }, message, author, committer = author) => {
    run(repo, ["commit", "-q", "--allow-empty", "-m", message], {
      GIT_AUTHOR_NAME: author.name,
      GIT_AUTHOR_EMAIL: author.email,
      GIT_COMMITTER_NAME: committer.name,
      GIT_COMMITTER_EMAIL: committer.email,
    });
    return run(repo, ["rev-parse", "--short=10", "HEAD"]);
  };
  const scan = ({ repo, dev }, env = {}, ...args) => {
    const result = spawnSync(process.execPath, [SCRIPT, "--repo", repo, ...args], { encoding: "utf8", env: { ...cleanEnv, ...env, OPEN_BOTS_DEV_DIR: dev } });
    return { status: result.status, out: `${result.stdout}${result.stderr}` };
  };

  it("names each new commit and field that fails, never the address or the term, and skips what github/main has", () => {
    const where = fixture();
    const old = commit(where, "old work, already public", BAD);
    run(where.repo, ["update-ref", "refs/remotes/github/main", "HEAD"]);
    const good = commit(where, "fine commit", GOOD);
    const bad = commit(where, "wrong address", BAD);
    const body = commit(where, "plain subject\n\nthe zorblax plan, in the body", GOOD);
    const result = scan(where);
    assert.equal(result.status, 1, result.out);
    assert.match(result.out, /PRIVATE_COMMITS_FOUND: 3 problem\(s\) in 3 new commit\(s\) since github\/main/);
    assert.ok(result.out.includes(`${bad} "wrong address": author email (not a GitHub noreply or example.com address)`), result.out);
    assert.ok(result.out.includes(`${bad} "wrong address": committer email (not a GitHub noreply or example.com address)`), result.out);
    assert.ok(result.out.includes(`${body} "plain subject": message (a private word)`), result.out);
    assert.ok(!result.out.includes(good) && !result.out.includes(old), result.out);
    assert.doesNotMatch(result.out, /zorblax|quixfen|corp\.example|someone|Pat Example/i);
    assert.match(result.out, /private-word scan: clean \(2 terms, 1 files\)/);
  });

  it("passes when every new commit is clean, and says how many it read", () => {
    const where = fixture();
    commit(where, "base", BAD);
    run(where.repo, ["update-ref", "refs/remotes/github/main", "HEAD"]);
    commit(where, "one", GOOD);
    commit(where, "two", { name: "Docs Example", email: "docs@example.org" }, { name: "GitHub", email: "noreply@github.com" });
    const result = scan(where);
    assert.equal(result.status, 0, result.out);
    assert.match(result.out, /commit check: clean \(2 new commit\(s\) since github\/main; names, addresses and messages\)/);
  });

  it("on main itself there is nothing new to check", () => {
    const where = fixture();
    commit(where, "old", BAD);
    run(where.repo, ["update-ref", "refs/remotes/github/main", "HEAD"]);
    const result = scan(where);
    assert.equal(result.status, 0, result.out);
    assert.match(result.out, /commit check: clean \(0 new commit\(s\) since github\/main/);
  });

  it("hides a subject that holds a term, and checks names and addresses for terms", () => {
    const where = fixture();
    commit(where, "base", GOOD);
    run(where.repo, ["update-ref", "refs/remotes/github/main", "HEAD"]);
    const subject = commit(where, "the Quixfen launch", GOOD);
    const named = commit(where, "fine words", { name: "Zorblax Person", email: "zorblax@example.com" });
    const result = scan(where);
    assert.equal(result.status, 1, result.out);
    assert.ok(result.out.includes(`${subject} (subject not shown: it holds a private word): message (a private word, in the subject)`), result.out);
    for (const field of ["author name", "author email", "committer name", "committer email"]) {
      assert.ok(result.out.includes(`${named} "fine words": ${field} (a private word)`), `${field}\n${result.out}`);
    }
    assert.doesNotMatch(result.out, /zorblax|quixfen/i);
  });

  it("uses origin/main when there is no github/main", () => {
    const where = fixture();
    commit(where, "old", BAD);
    run(where.repo, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
    commit(where, "new", GOOD);
    const result = scan(where);
    assert.equal(result.status, 0, result.out);
    assert.match(result.out, /commit check: clean \(1 new commit\(s\) since origin\/main/);
  });

  it("without github/main or origin/main says so and checks the last 50 commits", () => {
    const where = fixture();
    commit(where, "deep old", BAD); // the 52nd from HEAD: outside the 50
    commit(where, "second old", GOOD);
    const recent = commit(where, "recent wrong address", BAD); // 50th from HEAD
    for (let i = 0; i < 49; i++) commit(where, `step ${i}`, GOOD);
    const result = scan(where);
    assert.equal(result.status, 1, result.out);
    assert.match(result.out, /no github\/main or origin\/main here, so the last 50 commit\(s\) \(up to 50\)/);
    assert.ok(result.out.includes(`${recent} "recent wrong address": author email`), result.out);
    assert.doesNotMatch(result.out, /deep old/);
  });

  it("a shallow clone with no base says so and checks the commits it has", () => {
    const where = fixture();
    commit(where, "deep old", BAD);
    for (let i = 0; i < 3; i++) commit(where, `step ${i}`, GOOD);
    const clone = path.join(path.dirname(where.repo), "shallow");
    run(base, ["clone", "-q", "--depth", "2", `file://${where.repo}`, clone]);
    run(clone, ["update-ref", "-d", "refs/remotes/origin/main"]);
    const result = scan({ repo: clone, dev: where.dev });
    assert.equal(result.status, 0, result.out);
    assert.match(result.out, /commit check: clean \(no github\/main or origin\/main in this shallow clone, so the 2 commit\(s\) it has \(up to 50\)/);
  });

  it("checks addresses with no list, and with OPEN_BOTS_PRIVATE_SCAN=skip, but not terms", () => {
    const where = fixture(null);
    commit(where, "base", GOOD);
    run(where.repo, ["update-ref", "refs/remotes/github/main", "HEAD"]);
    commit(where, "zorblax words are fine without a list", GOOD);
    const clean = scan(where);
    assert.equal(clean.status, 0, clean.out);
    assert.match(clean.out, /private-word scan SKIPPED: there is no private-word list/);
    assert.match(clean.out, /commit check: clean \(1 new commit\(s\) since github\/main; addresses only: no private-word list\)/);
    const bad = commit(where, "wrong address", BAD);
    for (const env of [{}, { OPEN_BOTS_PRIVATE_SCAN: "skip" }]) {
      const result = scan(where, env);
      assert.equal(result.status, 1, result.out);
      assert.match(result.out, /SKIPPED/);
      assert.ok(result.out.includes(`${bad} "wrong address": author email (not a GitHub noreply`), result.out);
    }
  });

  it("outside a git checkout says so and skips only the commit check", () => {
    const where = fixture(null);
    const plain = path.join(path.dirname(where.repo), "packed");
    fs.mkdirSync(plain);
    const result = scan({ repo: plain, dev: where.dev });
    assert.equal(result.status, 0, result.out);
    assert.match(result.out, /private-word scan SKIPPED/);
    assert.match(result.out, /commit check SKIPPED: .* is not a git checkout, so no commit was checked/);
    // With a list (and so with --release) the file scan needs git: still a failure, as before.
    fs.mkdirSync(path.join(where.dev, "config"), { recursive: true });
    fs.writeFileSync(path.join(where.dev, "config", "private-words.txt"), WORDS);
    assert.notEqual(scan({ repo: plain, dev: where.dev }, {}, "--release").status, 0);
  });

  it("reads a message past a NUL (git log would stop there)", () => {
    const where = fixture();
    commit(where, "base", GOOD);
    run(where.repo, ["update-ref", "refs/remotes/github/main", "HEAD"]);
    const tree = run(where.repo, ["rev-parse", "HEAD^{tree}"]);
    const parent = run(where.repo, ["rev-parse", "HEAD"]);
    const raw = path.join(path.dirname(where.repo), "raw-commit");
    const who = `${GOOD.name} <${GOOD.email}> 1700000000 +0000`;
    fs.writeFileSync(raw, `tree ${tree}\nparent ${parent}\nauthor ${who}\ncommitter ${who}\n\nsubject\0then zorblax\n`);
    const sha = run(where.repo, ["hash-object", "-t", "commit", "-w", "--literally", raw]);
    run(where.repo, ["update-ref", "HEAD", sha]);
    const result = scan(where);
    assert.equal(result.status, 1, result.out);
    assert.ok(result.out.includes(`${sha.slice(0, 10)} (subject not shown: it holds a private word): message (a private word, in the subject)`), result.out);
  });

  it("fails, never passes, on an author line it can't read", () => {
    const where = fixture();
    commit(where, "base", GOOD);
    run(where.repo, ["update-ref", "refs/remotes/github/main", "HEAD"]);
    const tree = run(where.repo, ["rev-parse", "HEAD^{tree}"]);
    const raw = path.join(path.dirname(where.repo), "raw-commit");
    const good = `${GOOD.name} <${GOOD.email}> 1700000000 +0000`;
    for (const [author, why] of [
      [`${BAD.email} 1700000000 +0000`, /'s author line/],
      [null, /has no author or committer/],
    ]) {
      fs.writeFileSync(raw, `tree ${tree}\n${author === null ? "" : `author ${author}\n`}committer ${good}\n\nsubject\n`);
      const sha = run(where.repo, ["hash-object", "-t", "commit", "-w", "--literally", raw]);
      run(where.repo, ["update-ref", "HEAD", sha]);
      const result = scan(where);
      assert.equal(result.status, 1, result.out);
      assert.match(result.out, /PRIVATE_COMMITS_UNREADABLE: could not read the commits in /);
      assert.doesNotMatch(result.out, /    at /); // a reason, not a stack
      assert.match(result.out, why);
      assert.doesNotMatch(result.out, /corp\.example|commit check: clean/);
    }
  });

  it("reads a message in its own encoding", () => {
    const where = fixture("zörb\n");
    commit(where, "base", GOOD);
    run(where.repo, ["update-ref", "refs/remotes/github/main", "HEAD"]);
    const file = path.join(path.dirname(where.repo), "latin1-message");
    fs.writeFileSync(file, Buffer.from("the zörb plan\n", "latin1"));
    run(where.repo, ["-c", "i18n.commitEncoding=ISO-8859-1", "commit", "-q", "--allow-empty", "-F", file], {
      GIT_AUTHOR_NAME: GOOD.name,
      GIT_AUTHOR_EMAIL: GOOD.email,
      GIT_COMMITTER_NAME: GOOD.name,
      GIT_COMMITTER_EMAIL: GOOD.email,
    });
    assert.match(run(where.repo, ["cat-file", "commit", "HEAD"]), /^encoding ISO-8859-1$/m);
    const hit = run(where.repo, ["rev-parse", "--short=10", "HEAD"]);
    const result = scan(where);
    assert.equal(result.status, 1, result.out);
    assert.ok(result.out.includes(`${hit} (subject not shown: it holds a private word): message (a private word, in the subject)`), result.out);
  });

  it("allows only GitHub noreply and example.com/.org addresses", () => {
    for (const ok of ["12345+pat@users.noreply.github.com", "pat@users.noreply.github.com", "noreply@github.com", "NoReply@GitHub.com", "a@example.com", "a@example.org"]) {
      assert.ok(isPublishableEmail(ok), ok);
    }
    for (const no of [
      "someone@corp.example",
      "a@users.noreply.github.com.evil.test",
      "a@noreply.github.com",
      "@users.noreply.github.com",
      "a b@users.noreply.github.com",
      "a@example.com.evil.test",
      "a@sub.example.com",
      "a@example.net",
      "noreply@github.com.evil.test",
      "x.noreply@github.com",
      "",
    ]) {
      assert.ok(!isPublishableEmail(no), no);
    }
  });
});
