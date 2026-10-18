// Stand-ins for the sandbox tools in the trials' tests (sandbox.mjs bwrapTrial, socatTrial): a
// bwrap that only prints the answers (the host-side namespace check refuses it), one that really
// sandboxes with `unshare` (it passes, where unprivileged user namespaces work), and a socat that
// really relays, in Node.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * A bwrap that only prints the answers a working one gives, ready line included, and waits like the
 * trial command does: the host-side namespace check must refuse it (it runs in the launcher's own).
 * Skips bwrap's options up to `--`; then $1=/bin/sh $2=-c $3=script $4=sh $5=the nonce.
 */
export const BWRAP_PRINTING_STAND_IN = [
  "#!/bin/sh",
  'while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do shift; done',
  "shift",
  'printf "openbots-sandbox-trial %s\\npid 2\\nhidden-path-hidden\\nbound-path-visible\\noutside-write-refused\\ntmpfs-write-allowed\\nopenbots-sandbox-ready\\n" "$5"',
  "read -r _ || :",
  "",
].join("\n");

/**
 * A bwrap that really sandboxes the trial command, with util-linux `unshare` (new user, mount, net
 * and pid namespaces): the --tmpfs dir becomes a tmpfs and the dir of the read-only path is bound
 * read-only, then the trial command runs as pid 1. Needs unprivileged user namespaces
 * (`unshareWorks`). After `--`: $1=/bin/sh $2=-c $3=script $4=sh $5=nonce $6=marker $7=outside.
 */
export const BWRAP_UNSHARE_STAND_IN = [
  "#!/bin/sh",
  "hidden=",
  'while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do',
  '  if [ "$1" = "--tmpfs" ]; then hidden="$2"; shift; fi',
  "  shift",
  "done",
  "shift",
  'ro=$(dirname "$7")',
  `exec unshare -Urmnpf --mount-proc /bin/sh -c 'mount -t tmpfs tmpfs "$1" && mount --bind "$2" "$2" && mount -o remount,bind,ro "$2" && shift 2 && exec "$@"' sh "$hidden" "$ro" "$@"`,
  "",
].join("\n");

/** Whether `unshare` can make the namespaces BWRAP_UNSHARE_STAND_IN needs here (unprivileged user namespaces). */
export function unshareWorks() {
  return spawnSync("unshare", ["-Urmnpf", "--mount-proc", "true"], { timeout: 5000 }).status === 0;
}

/** `-u [-T n] UNIX-LISTEN:<sock> CREATE:<file>` and `-u [-T n] STDIN UNIX-CONNECT:<sock>`, as the relay trial runs socat. */
export const SOCAT_STAND_IN = [
  `#!${process.execPath}`,
  'const fs = require("node:fs");',
  'const net = require("node:net");',
  'const args = process.argv.slice(2).filter((arg, i, all) => !arg.startsWith("-") && all[i - 1] !== "-T");',
  'if (args[0]?.startsWith("UNIX-LISTEN:")) {',
  '  const server = net.createServer((socket) => socket.pipe(fs.createWriteStream(args[1].slice("CREATE:".length))).on("finish", () => process.exit(0)));',
  '  server.listen(args[0].slice("UNIX-LISTEN:".length));',
  '} else if (args[0] === "STDIN" && args[1]?.startsWith("UNIX-CONNECT:")) {',
  '  process.stdin.pipe(net.connect(args[1].slice("UNIX-CONNECT:".length)));',
  '} else if (process.argv.includes("-V")) {',
  '  console.log("socat version 0.0.0 (a test stand-in)");',
  "} else process.exit(2);",
  "",
].join("\n");

/** Writes `content` as an executable at `file` and returns `file`. */
export function writeExecutable(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, { mode: 0o755 });
  fs.chmodSync(file, 0o755);
  return file;
}
