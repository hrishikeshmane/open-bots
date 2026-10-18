import { describe, expect, it } from "vite-plus/test";

import { shellCommandWrites } from "./shellWrites.ts";

describe("shellCommandWrites (FI-11: Codex Bots' shell is read-only)", () => {
  it("sees a write behind the shell wrapper Codex shows on the card", () => {
    expect(shellCommandWrites("/bin/zsh -c 'printf hi > hello.txt'")).toBe(true);
    expect(shellCommandWrites(`/bin/bash -lc "echo '- Prefers short replies.' >> USER.md"`)).toBe(true);
    expect(shellCommandWrites("/bin/zsh -c 'cat USER.md'")).toBe(false);
    expect(shellCommandWrites("bash -c \"zsh -c 'rm -f notes.md'\"")).toBe(true);
  });

  it("counts redirections to files, never to /dev/null or another descriptor", () => {
    for (const command of ["echo hi > out.txt", "echo hi >>log", "echo hi 1> out", "cmd &> all.log", "cmd >| forced", "cmd >&file", "cat <> rw", "cat > notes.md <<'EOF'\nhi\nEOF"]) {
      expect(shellCommandWrites(command), command).toBe(true);
    }
    for (const command of ["ls 2>/dev/null", "cmd > /dev/null 2>&1", "cmd >&2", "cmd 2>&-", "cmd &>/dev/null", "sort < in.txt", "cat <<EOF\n> not a redirect\nrm -rf also text\nEOF", "wc -l <<< 'a > b'"]) {
      expect(shellCommandWrites(command), command).toBe(false);
    }
  });

  it("counts commands that change files, after wrappers, assignments and separators", () => {
    for (const command of [
      "mv a b",
      "cp USER.md USER.bak",
      "rm -rf memory/old",
      "mkdir -p memory/notes",
      "touch x",
      "ln -s a b",
      "chmod +x run.sh",
      "cat a | tee b",
      "sed -i 's/a/b/' USER.md",
      "sed -ni 'p' f",
      "perl -pi -e 's/a/b/' f",
      "dd if=/dev/zero of=big bs=1 count=1",
      "find . -name '*.tmp' -delete",
      "find . -name x -exec rm {} \;",
      "cd memory && rm x",
      "ls; rm x",
      "true || mkdir y",
      "FOO=1 env -i sudo -n rm x",
      "timeout 5 rm x",
      "if true; then touch y; fi",
      "echo $(rm x)",
      "echo `touch y`",
      "/usr/bin/rm x",
    ]) {
      expect(shellCommandWrites(command), command).toBe(true);
    }
  });

  it("leaves reads alone, quoted text and comments included", () => {
    for (const command of [
      "cat USER.md MEMORY.md",
      "ls -la memory/",
      "grep -n '>' notes.md",
      'echo "a > b; rm x"',
      "echo 'mv a b'",
      "sed -n '1,5p' USER.md",
      "perl -Mstrict -ne 'print'",
      "find . -name '*.md'",
      "tee",
      "echo hi | tee /dev/null",
      "dd if=a of=/dev/null",
      "cat x # > not.txt",
      "rm --help",
      "head -c 100 USER.md",
      "",
    ]) {
      expect(shellCommandWrites(command), command).toBe(false);
    }
  });
});
