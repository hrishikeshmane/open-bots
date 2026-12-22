// How the launcher reads a shell command (shellWords.mjs, rulesLevel.mjs readCommand): the words each
// program really gets, and whether a command deletes or reaches outside the Bot's folder however it is
// written. Whatever can't be told from the text asks.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { commandAction, readCommand } from "../src/control/rulesLevel.mjs";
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
  it("answers in time for any script", () => {
    for (const script of ["{".repeat(30_000), "$(".repeat(15_000), "{a,".repeat(5_000), "eval ".repeat(8_000), "ls " + "*/*/*/* ".repeat(3_000), Array.from({ length: 3_000 }, (_, i) => `v${i}=$v${i + 1}`).join("\n")]) {
      const from = performance.now();
      readCommand(script, folder);
      assert.ok(performance.now() - from < 5_000, script.slice(0, 20));
    }
  });
});

describe("what a command does, however it is written", () => {
  it("a delete is a delete", () => {
    for (const command of [
      "echo a\nrm x", "{ rm x; }", "if true; then rm x; fi", "for f in x; do rm $f; done", "! rm x", "A=1 rm x", "env rm x", "timeout 5 rm x", "\\rm x", "'rm' x", "r''m x", "$(printf a; rm x)", "echo \"$(rm x)\"", "echo `rm x`", "cat <<E\n$(rm x)\nE",
      "bash -c 'rm x'", "sh <<'E'\nrm x\nE", "bash <<< 'rm x'", "eval rm x", "eval 'r''m x'", "env -S 'rm x'", "find . -name x -exec rm {} +", "find . -delete", "git -C . clean -fd", "git checkout .", "git stash drop", "git branch -D x", "git push -f", "git push origin :x", "rsync -a --delete a/ b/", "dd if=a of=b",
      "R=rm; $R x", "python3 -c 'import os; os.remove(\"x\")'", "node -e 'fs.rmSync(\"x\")'", "python3 - <<'E'\nimport shutil\nshutil.rmtree('x')\nE", "case a in a) rm x;; esac", "f() { rm x; }; f",
    ]) assert.equal(commandAction(command, ctx), "delete", command);
  });
  it("a program it can't name asks", () => {
    for (const command of ["$(echo rm) x", "/bin/rm x", "$R x", "r? x", "ls | xargs -n 1 rm", "ls | sh", "alias ls=rm; ls x", "cat <<E | sh\nls\nE"]) assert.notEqual(commandAction(command, ctx), "shell", command);
  });
  it("a place outside the folder is outside", () => {
    const out = path.join(root, "outside", "s.txt");
    for (const command of [
      "cat notes/../../../outside/s.txt", "cat ./../x", `cat \\${out}`, `cat {${out},}`, `cat \${X:-${out}}`, `X=${out}; cat $X`, "cat $HOME/x", "ls $OLDPWD", "cd; ls", "cd && ls", "cd -", "cd notes/../..; ls", 'cd "$PWD/.."', "cd notes; cat ../../x", "pushd ..", "cat .\\./x", "cat .''./x", "ls .?/", "cat .[.]/x",
      "cat $'\\x2fetc/hosts'", "tar -C/etc -c .", "git -C.. status", "cp --target-directory=/etc a", "x a:/etc", "HOME=/etc; ls", "CDPATH=/; cd notes", "cat way-out/s.txt", "cat way-*/s.txt", "echo x > way-out/w", "cat < way-out/s.txt", "cat way-in/../../x", "ls ~root", "x a=~/b", "cat mixed/$((3+4))", "cat mixed/{1..9}", "for f in way-*; do cat $f/s.txt; done",
    ]) assert.equal(commandAction(command, ctx), "shell-outside", command);
  });
  it("ordinary work in the folder runs as before", () => {
    for (const command of [
      "ls -la", "ls notes && wc -l notes/*.md", "grep -rn 'todo' notes", "echo hi > out.txt", "for f in notes/*.md; do wc -l \"$f\"; done", "python3 - <<'E'\nimport json\nprint(json.dumps({'a': 1}))\nE", "git add -A && git commit -m \"$(cat <<'E'\nFix it\n\nMore\nE\n)\"", "git commit -m 'rm the old file'", "git checkout main",
      "sort a.txt | uniq -c | head -5", "awk '{print $1}' a.txt", "echo \"$(date +%F)\" >> log.md", "if [ -f a.md ]; then echo yes; fi", "cd notes && ls", "N=3; head -n $N a.txt", "set -euo pipefail; ls", "echo 'rm is a command'", "grep rm notes.txt", "ls 2>&1 | head", "while read -r l; do echo \"$l\"; done < a.txt", "ls *.{md,txt}", "echo \"$HOME\"", "cat way-in/a.md", "ls 2>/dev/null",
    ]) assert.equal(commandAction(command, ctx), "shell", command);
  });
});
