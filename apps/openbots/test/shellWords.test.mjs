// How the launcher reads a shell command (shellWords.mjs, rulesLevel.mjs readCommand): the words each
// program really gets, and whether a command deletes or reaches outside the Bot's folder however it is
// written. Whatever can't be told from the text, or not in time, asks.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { filePattern } from "../src/control/filePattern.mjs";
import { MAX_MS, readingBudget, TooMuch } from "../src/control/readingBudget.mjs";
import { commandAction, editAction, readCommand } from "../src/control/rulesLevel.mjs";
import { readShell } from "../src/control/shellWords.mjs";

let root;
let folder;
let ctx;
before(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-shell-words-")));
  folder = path.join(root, "bots", "scout");
  fs.mkdirSync(path.join(folder, "notes", "deep"), { recursive: true });
  fs.mkdirSync(path.join(root, "outside"));
  fs.writeFileSync(path.join(root, "outside", "s.txt"), "x");
  for (const name of ["a.md", "b.md"]) fs.writeFileSync(path.join(folder, "notes", name), "x");
  fs.symlinkSync(path.join(root, "outside"), path.join(folder, "way-out"));
  fs.symlinkSync(path.join(folder, "notes"), path.join(folder, "way-in"));
  fs.mkdirSync(path.join(folder, "mixed"));
  fs.symlinkSync(path.join(root, "outside", "s.txt"), path.join(folder, "mixed", "7"));
  ctx = { sandboxed: true, cwdPinned: true, shellPinned: true, folder };
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

const wordsOf = (script, options) => {
  const read = readShell(script, options);
  assert.equal(read.ok, true, `${script}: ${read.why}`);
  return read.commands.map((command) => command.words.map((word) => (word.values.length === 1 ? word.values[0] : [...word.values].sort())));
};

describe("the words a command gets", () => {
  it("takes quotes, escapes and joined lines away as the shell does", () => {
    assert.deepEqual(wordsOf(`r\\m 'a b' "c\\"d" e'f'g $'\\x2fh\\57i' j\\\nk`), [["rm", "a b", 'c"d', "efg", "/h/i", "jk"]]);
    assert.deepEqual(wordsOf("a # b\nc#d"), [["a"], ["c#d"]]);
  });
  it("splits lists, groups, conditions, loops and substitutions into their commands", () => {
    assert.deepEqual(wordsOf("a; b && c || d | e & f\n(g); { h; }"), [["a"], ["b"], ["c"], ["d"], ["e"], ["f"], ["g"], ["h"]]);
    assert.deepEqual(wordsOf("if a; then b; elif c; then d; else e; fi"), [["a"], ["b"], ["c"], ["d"], ["e"]]);
    assert.deepEqual(wordsOf("while a; do b; done"), [["a"], ["b"]]);
    assert.deepEqual(wordsOf('x "$(y z)"').at(0), ["y", "z"]);
    assert.deepEqual(wordsOf("x `y z`").at(0), ["y", "z"]);
    assert.deepEqual(wordsOf("cat <<E\n$(y z)\nE\n"), [["cat"], ["y", "z"]]);
  });
  it("gives a variable every value the script may have given it, and an unknown one none", () => {
    assert.deepEqual(wordsOf("V=/a; x $V"), [["x", "/a"]]);
    assert.deepEqual(wordsOf("a && V=/a; x $V"), [["a"], ["x", ["", "/a"]]]);
    assert.deepEqual(wordsOf("x $V"), [["x", ["", null]]]);
    assert.deepEqual(wordsOf("export V=/a; x $V"), [["export", "V=/a"], ["x", "/a"]]);
    // Set later, used earlier: the second time round a loop.
    assert.deepEqual(wordsOf("while a; do x $V; V=/b; done").at(1), ["x", ["", "/b"]]);
    assert.deepEqual(wordsOf("V=/a x $V"), [["x", ["", "/a"]]]);
    assert.deepEqual(wordsOf("read V; x $V").at(-1), ["x", ["", null]]);
    assert.deepEqual(wordsOf("x $PWD/..", { cwd: () => ["/f"] }), [["x", "/f/.."]]);
  });
  it("spreads braces, and leaves what the shells read each their own way unknown", () => {
    assert.deepEqual(wordsOf("x a{b,/c}"), [["x", ["a/c", "ab"]]]);
    for (const script of ["V=a; x $V{b,c}", "V={a,b}; x $V", 'x $"/a"', "x $=V", "x ${V:-/a}", "x $V[1]"]) assert.ok(readShell(script).commands.at(-1).words.at(-1).values.includes(null), script);
  });
  it("gives up on what it can't follow", () => {
    for (const script of ["x 'a", 'x "a', "x $(a", "x `a", "x <<E\na\n", "x\r", "x\0", "x $[1+1]", "a[1]=2", "x ${V$(y)}", "x @(a|b)", "x\u00a0y", "x\\", `x ${"{a,b}".repeat(9)}`, "x ".repeat(40_000)]) {
      assert.equal(readShell(script).ok, false, script.slice(0, 40));
    }
  });
  it("doesn't take a byte that is no character, or a bracket that is only sometimes a wildcard, for a name", () => {
    for (const script of ["x $'z\\xff'", "x $'z\\377'", "x '['a]*", "x [\"]\"]q"]) assert.ok(readShell(script).ok === false || readShell(script).commands.at(-1).words.at(-1).values.includes(null), script);
    assert.deepEqual(wordsOf("x $'\\u00e9' $'\\x41'"), [["x", "é", "A"]]);
  });
});

describe("how long a command may hold the launcher", () => {
  /** A Bot can write both the files and the command. */
  let hostile;
  before(() => {
    hostile = path.join(root, "bots", "hostile");
    fs.mkdirSync(path.join(hostile, "deep"), { recursive: true });
    for (let i = 0; i < 400; i += 1) fs.writeFileSync(path.join(hostile, `${"a".repeat(200)}${i}`), "");
    for (let i = 0; i < 12; i += 1) {
      fs.mkdirSync(path.join(hostile, `sub${i}`, "s", "t"), { recursive: true });
      for (let k = 0; k < 40; k += 1) fs.writeFileSync(path.join(hostile, `sub${i}`, "s", `f${k}`), "");
    }
  });
  const fill = (text, length = 60_000) => text.repeat(Math.ceil(length / text.length)).slice(0, length);
  const list = (count, each, by = "; ") => Array.from({ length: count }, (_, i) => each(i)).join(by);

  it("is bounded, whatever the command and the names in the folder are", () => {
    const commands = {
      "six stars": `ls ${"*a".repeat(6)}*b`,
      "20,000 stars": `ls ${"*a".repeat(20_000)}*b`,
      "20,000 of ?*": `ls ${"?*".repeat(20_000)}`,
      "many patterns": `ls ${"*a*a*a*b ".repeat(6_000)}`,
      "a pattern in each of many folders": `ls ${"sub*/s/*1*2*3 ".repeat(3_000)}`,
      "many **": `ls ${"**/".repeat(40)}`,
      "open brackets": `ls ${fill("[a")}`,
      "closed brackets": `ls ${fill("[a]")}`,
      "a deep path": `ls ${fill("a/")}`,
      "a path back and forth": `ls deep/${fill("../deep/")}`,
      colons: `ls ${fill("a:")}`,
      commas: `ls ${fill(",a")}`,
      "colons, 60 values": `for f in ${list(60, (i) => `f${i}`, " ")}; do ls $f${fill(":a", 30_000)}; done`,
      "5,000 folders": list(5_000, (i) => `cd d${i}`),
      "20 folders one in another": list(20, (i) => `cd sub${i % 12}`),
      doubling: `a=xxxxxxxx;${list(40, (i) => `v${i}=$${i ? `v${i - 1}` : "a"}$${i ? `v${i - 1}` : "a"}`, ";")}; ls $v39`,
      "a long value many times": `a=${fill("x", 20_000)}; ls ${"$a".repeat(18_000)}`,
      "variables that feed each other": list(3_000, (i) => `v${i}=$v${i + 1}`, "\n"),
      "open braces": "{".repeat(30_000),
      "braces in braces": "{a,".repeat(5_000),
      "values in braces": `ls {${fill("$a,")}`,
      "$( in $(": "$(".repeat(15_000),
      "quoted $( in $(": `ls ${'"$(echo '.repeat(3_000)}a${')"'.repeat(3_000)}`,
      "eval eval": "eval ".repeat(8_000),
      "sh with many scripts": `sh ${fill("'a b' ")}`,
      "env -S -S": `env ${fill("-Sa ")}`,
      "find find": fill("find "),
      "git git": fill("git "),
      "60 programs of many words": `for f in ${list(60, (i) => `f${i}`, " ")}; do $f ${fill("a ", 50_000)}; done`,
      "xargs in xargs": fill("$((xargs -S"),
      "a program and its words again and again": fill("python3 -c "),
      "a megabyte of find": "find ".repeat(200_000),
    };
    for (const [name, command] of Object.entries(commands)) {
      const from = performance.now();
      commandAction(command, { ...ctx, folder: hostile });
      const took = performance.now() - from;
      // The reading's own end is MAX_MS; the rest is for a busy computer.
      assert.ok(took < MAX_MS + 1_700, `${name}: ${Math.round(took)} ms`);
    }
  });
  it("counts the work, the same on every computer: past the budget it asks", () => {
    const used = (command) => {
      let steps = 0;
      readCommand(command, hostile, { spend: (count) => void (steps += count) });
      return steps;
    };
    // Ten times the stars are about ten times the work.
    assert.ok(used(`ls ${"*a".repeat(200)}*b`) < 40 * used(`ls ${"*a".repeat(20)}*b`));
    for (const command of ["ls *a*b", "ls a:b:c", "ls notes", "cd deep; ls", `ls ${"x".repeat(50)}`]) {
      const steps = used(command);
      assert.deepEqual(readCommand(command, hostile, { spend: readingBudget({ steps }) }), { outside: false, deletes: false }, command);
      assert.deepEqual(readCommand(command, hostile, { spend: readingBudget({ steps: steps - 1 }) }), { outside: true, deletes: true }, command);
    }
  });
  it("ends by the clock too", () => {
    let clock = 0;
    const spend = readingBudget({ steps: 1_000_000, ms: 100, now: () => clock });
    spend(50_000);
    clock = 99;
    spend(50_000);
    clock = 101;
    assert.throws(() => spend(50_000), TooMuch);
    // Small steps that each take long.
    clock = 0;
    const small = readingBudget({ steps: 1_000_000, ms: 100, now: () => clock });
    assert.throws(() => {
      for (let i = 0; i < 100; i += 1) {
        clock += 10;
        small(1);
      }
    }, TooMuch);
  });
  it("looks at no command longer than it reads", () => {
    assert.equal(commandAction(`ls ${"notes ".repeat(20_000)}`, ctx), "shell-outside");
    assert.equal(commandAction(`rm ${"notes ".repeat(20_000)}`, ctx), "shell-outside");
  });
  it("asks about too many folders to stand in, and about a path longer than any", () => {
    const folders = list(20, (i) => `cd n${i}`);
    assert.equal(commandAction(folders, ctx), "shell-outside");
    assert.equal(commandAction(`cat ${"notes/../".repeat(600)}a.md`, ctx), "shell-outside");
    const file = `${folder}/${"a/".repeat(30_000)}x`;
    const from = performance.now();
    assert.equal(editAction(file, { ...ctx, botFolders: [folder] }), "edit-outside");
    assert.ok(performance.now() - from < 1_000);
  });
});

describe("a file's name against a pattern", () => {
  const free = () => {};
  it("matches what a shell's pattern matches", () => {
    for (const [pattern, name, want] of [["*", "a", true], ["a*b", "ab", true], ["a*b", "acbcb", true], ["a*b", "acbc", false], ["?", "", false], ["a?c", "abc", true], ["a?c", "ac", false], ["*a*b*", "xxaxxbx", true], ["*a*b", "ba", false], ["a", "ab", false], ["**a", "bba", true], ["n[ao]te", "note", true], ["n[!x]te", "note", true], ["", "", true]]) {
      assert.equal(filePattern(pattern, free)(name), want, `${pattern} ${name}`);
    }
  });
  it("costs about the name, whether it matches or not", () => {
    const cost = (pattern, name) => {
      let steps = 0;
      const test = filePattern(pattern, (count) => void (steps += count));
      const before = steps;
      test(name);
      return steps - before;
    };
    assert.ok(cost("*a*b", "a".repeat(200)) >= 200);
    assert.ok(cost(`${"*a".repeat(50)}*b`, "a".repeat(200)) <= 1_000);
    assert.ok(cost("????????", "a".repeat(4)) >= 1);
  });
  it("is the same as an expression on short names, stars and all", () => {
    const words = (letters, most) => (most === 0 ? [""] : ["", ...words(letters, most - 1).flatMap((rest) => letters.map((letter) => letter + rest))]);
    const names = [...new Set(words(["a", "b"], 4))];
    for (const pattern of new Set(words(["a", "b", "*", "?"], 4))) {
      const test = filePattern(pattern, free);
      const plain = new RegExp(`^${pattern.replaceAll("*", ".*").replaceAll("?", ".")}$`);
      for (const name of names) assert.equal(test(name), plain.test(name), `${pattern} ${name}`);
    }
  });
  it("can't tell brackets the shells read each their own way, and is loose beyond ASCII", () => {
    for (const pattern of ["a[", "[a", "[]a]", "[[:alpha:]]", "[!]a]", "[a[b]", "[\\]a]"]) assert.equal(filePattern(pattern, free), null, pattern);
    assert.equal(filePattern("?", free)("e\u0301"), true);
    assert.equal(filePattern("caf\u00e9*", free)("cafe\u0301.md"), true);
    assert.equal(filePattern("b*", free)("caf\u00e9"), false);
  });
});

describe("what a command does, however it is written", () => {
  it("a delete is a delete", () => {
    for (const command of [
      "echo a\nrm x", "{ rm x; }", "if true; then rm x; fi", "for f in x; do rm $f; done", "! rm x", "A=1 rm x", "env rm x", "timeout 5 rm x", "\\rm x", "'rm' x", "r''m x", "$(printf a; rm x)", "echo \"$(rm x)\"", "echo `rm x`", "cat <<E\n$(rm x)\nE",
      "bash -c 'rm x'", "sh <<'E'\nrm x\nE", "bash <<< 'rm x'", "eval rm x", "eval 'r''m x'", "env -S 'rm x'", "find . -name x -exec rm {} +", "find . -delete", "git -C . clean -fd", "git checkout .", "git stash drop", "git branch -D x", "git push -f", "git push origin :x", "rsync -a --delete a/ b/", "dd if=a of=b",
      "env -S'rm x'", "env -iS'rm x'", "env --split-string='rm x'", "tar cf y.tar --to-command=rm x", "tar cf y.tar --checkpoint-action=exec='rm x' y", "tar cf y.tar -I'rm x' y", "tar cf y.tar --remove x",
      "ruby -e 'File.delete(\"x\")'", "ruby -e'File.delete \"x\"'", "perl -e'unlink \"x\"'", "ruby -e'remove_dir \"x\"'", "perl -MFile::Path=remove_tree -e 'remove_tree(\"notes\")'", "python3 -c 'import os; os.truncate(\"x\", 0)'",
      "git checkout notes/a.md", "git checkout HEAD notes/a.md", "git checkout HEAD gone.md", "git checkout '*.md'", "git -C notes checkout a.md", "git checkout -m notes", "git checkout --pathspec-from-file=y", "git checkout-index -f -a", "git reset --har", "git push --forc", "git push --del origin b", "git branch --del b", "git switch --disc b",
      "zip -m a.zip x", "zip -qm a.zip x", "zip --move a.zip x", "zip -9m a.zip x", "zip -d a.zip x", "7z a -sdel a.7z x", "7z d a.7z x", "mv x /dev/null", "git -c alias.z='!rm x' z",
      "R=rm; $R x", "python3 -c 'import os; os.remove(\"x\")'", "node -e 'fs.rmSync(\"x\")'", "python3 - <<'E'\nimport shutil\nshutil.rmtree('x')\nE", "case a in a) rm x;; esac", "f() { rm x; }; f",
    ]) assert.equal(commandAction(command, ctx), "delete", command);
  });
  it("a program it can't name asks", () => {
    for (const command of ["$(echo rm) x", "/bin/rm x", "$R x", "r? x", "ls | xargs -n 1 rm", "ls | sh", "alias ls=rm; ls x", "cat <<E | sh\nls\nE", "echo 'import os' | python3", "echo x | ruby -"]) assert.notEqual(commandAction(command, ctx), "shell", command);
  });
  it("a place outside the folder is outside", () => {
    const out = path.join(root, "outside", "s.txt");
    for (const command of [
      "cat notes/../../../outside/s.txt", "cat ./../x", `cat \\${out}`, `cat {${out},}`, `cat \${X:-${out}}`, `X=${out}; cat $X`, "cat $HOME/x", "ls $OLDPWD", "cd; ls", "cd && ls", "cd -", "cd notes/../..; ls", 'cd "$PWD/.."', "cd notes; cat ../../x", "pushd ..", "cat .\\./x", "cat .''./x", "ls .?/", "cat .[.]/x",
      "cat $'\\x2fetc/hosts'", "tar -C/etc -c .", "git -C.. status", "cp --target-directory=/etc a", "x a:/etc", "HOME=/etc; ls", "CDPATH=/; cd notes", "cat way-out/s.txt", "cat way-*/s.txt", "echo x > way-out/w", "cat < way-out/s.txt", "cat way-in/../../x", "ls ~root", "x a=~/b", "cat mixed/$((3+4))", "cat mixed/{1..9}", "for f in way-*; do cat $f/s.txt; done",
      "env -S'cat way-out/s.txt'", "watch -n1 'cat way-*/s.txt'", "script -qc 'cat way-*/s.txt' y", "awk '{while((getline l < \"way-out/s.txt\")>0) print l}' a", "python3 -c 'print(open(\"way-out/s.txt\").read())'", "python3 <<'E'\nprint(open('way-out/s.txt').read())\nE", "git -c alias.z='!cat way-out/s.txt' z", "git log -m way-out/s.txt", "cat **/7", "cat .*/x",
    ]) assert.equal(commandAction(command, ctx), "shell-outside", command);
  });
  it("a link deep below is found by `**`", () => {
    const tree = path.join(root, "bots", "tree");
    fs.mkdirSync(path.join(tree, "a", "b", "c"), { recursive: true });
    fs.symlinkSync(path.join(root, "outside", "s.txt"), path.join(tree, "a", "b", "c", "deep.txt"));
    assert.equal(commandAction("cat **/deep.txt", { ...ctx, folder: tree }), "shell-outside");
    assert.equal(commandAction("cat **/other.txt", { ...ctx, folder: tree }), "shell");
  });
  it("a file whose name is not all characters can't be told from another", { skip: process.platform === "darwin" }, () => {
    const odd = path.join(root, "bots", "odd");
    fs.mkdirSync(odd, { recursive: true });
    fs.symlinkSync(path.join(root, "outside", "s.txt"), Buffer.concat([Buffer.from(`${odd}/z`), Buffer.from([0xff])]));
    assert.equal(commandAction("cat z?", { ...ctx, folder: odd }), "shell-outside");
    assert.equal(commandAction("cat a?", { ...ctx, folder: odd }), "shell");
  });
  it("ordinary work in the folder runs as before", () => {
    for (const command of [
      "ls -la", "ls notes && wc -l notes/*.md", "grep -rn 'todo' notes", "echo hi > out.txt", "for f in notes/*.md; do wc -l \"$f\"; done", "python3 - <<'E'\nimport json\nprint(json.dumps({'a': 1}))\nE", "git add -A && git commit -m \"$(cat <<'E'\nFix it\n\nMore\nE\n)\"", "git commit -m 'rm the old file'", "git checkout main",
      "sort a.txt | uniq -c | head -5", "awk '{print $1}' a.txt", "echo \"$(date +%F)\" >> log.md", "if [ -f a.md ]; then echo yes; fi", "cd notes && ls", "N=3; head -n $N a.txt", "set -euo pipefail; ls", "echo 'rm is a command'", "grep rm notes.txt", "ls 2>&1 | head", "while read -r l; do echo \"$l\"; done < a.txt", "ls *.{md,txt}", "echo \"$HOME\"", "cat way-in/a.md", "ls 2>/dev/null",
      "git checkout -b notes", "git checkout -", "git reset --mixed", "git switch main", "git push --follow-tags", "git commit -m 'see way-out/s.txt'", "echo 'see way-out/s.txt'", "zip -r a.zip notes", "tar xf y.tar", "cat a.txt | python3 -c 'import sys; print(sys.stdin.read())'", "node -e 'delete a.b'", "sed 's/a .*/b/' a.txt", "ls **/*.md", "docker run --rm img ls",
    ]) assert.equal(commandAction(command, ctx), "shell", command);
  });
});
