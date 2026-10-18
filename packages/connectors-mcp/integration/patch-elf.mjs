// Dev-only: point every ELF executable under a directory at a private glibc (this host has 2.26).
// Usage: node patch-elf.mjs <root> <glibcDir> <patchelf>
import { readdirSync, readFileSync, lstatSync, openSync, readSync, closeSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const [root, glibc, patchelf] = process.argv.slice(2);
const isElf = (path) => {
  const fd = openSync(path, "r");
  const buf = Buffer.alloc(4);
  readSync(fd, buf, 0, 4, 0);
  closeSync(fd);
  return buf.toString("latin1") === "\x7fELF";
};
let patched = 0;
const walk = (dir) => {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) walk(path);
    else if (stat.isFile() && (stat.mode & 0o111) && stat.size > 1024 && isElf(path)) {
      const interp = spawnSync(patchelf, ["--print-interpreter", path], { encoding: "utf8" });
      if (interp.status !== 0) continue; // shared library, not an executable
      if (interp.stdout.trim() === `${glibc}/ld-linux-x86-64.so.2`) continue;
      const result = spawnSync(patchelf, ["--set-interpreter", `${glibc}/ld-linux-x86-64.so.2`, "--set-rpath", glibc, path], { encoding: "utf8" });
      if (result.status !== 0) console.error(`failed: ${path}: ${result.stderr}`);
      else patched += 1;
    }
  }
};
walk(root);
console.log(`patched ${patched} executables`);
