// A QA script that runs the real Claude Code runs inside a user, network and mount namespace of its
// own (`unshare -Urnm`, Linux, no sudo), so nothing it starts can reach anything but this machine's
// loopback, and none of it can read the person's own agent files:
//   - network: loopback up, plus a dummy default route that drops every packet (a direct connect
//     fails at once instead of waiting), and an empty tmpfs over the host resolver daemons' socket
//     dirs, so a name lookup can't go out through nscd or sssd either (as server-offline-e2e.ts does);
//   - the real home's `.claude`, `.codex` (an empty tmpfs each) and `.claude.json`, `.mcp.json`,
//     `CLAUDE.md`, `AGENTS.md` (/dev/null), where they exist: Claude Code reads memory, rules and
//     skills from every folder above the one it starts in, and a scratch state inside the home
//     would put them above every Bot. Covered only in this namespace: nothing is moved or changed.
//   - /usr/local/bin: an empty tmpfs of the namespace's root holding a link to each program in the
//     real /usr/local/bin, /usr/bin and /bin. Inside a user namespace the real system dirs belong
//     to an unmapped root (they read as "nobody"), so the launcher's ownership check rightly
//     leaves them off a Bot's PATH and a Bot's shell has no `touch`; this dir is root's in the
//     namespace, as the system dirs are on a real host. The check itself is unchanged.
// Root there is this user outside; Chrome needs `--no-sandbox` for it (the namespace is the bound).
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { realHome } from "../../lib/ownHome.mjs";

/** Set in the environment of the copy of a script that runs inside the namespace. */
export const INSIDE = "OPEN_BOTS_QA_OFFLINE_INSIDE";
/** The real home, as the script saw it before the namespace. */
const REAL_HOME = "OPEN_BOTS_QA_REAL_HOME";
const RESOLVER_SOCKET_DIRS = ["/run/nscd", "/var/run/nscd", "/run/systemd/resolve", "/var/lib/sss/pipes"];
/** The person's agent folders and files a run must never read. */
export const AGENT_DIRS = Object.freeze([".claude", ".codex"]);
export const AGENT_FILES = Object.freeze([".claude.json", ".mcp.json", "CLAUDE.md", "AGENTS.md"]);

/** Inside the namespace (this process is the copy `enterOfflineNamespace` started). */
export const insideOfflineNamespace = () => process.env[INSIDE] === "1" && process.getuid?.() === 0;

/**
 * Outside: runs `script` again inside the namespace with the same arguments and exits with its
 * code (never returns), or returns `{ skip: <why> }` when this host can't make one (no `unshare`,
 * unprivileged user namespaces refused, not Linux). Inside: returns null.
 */
export function enterOfflineNamespace(script, { env = {} } = {}) {
  if (process.env[INSIDE] === "1") return null;
  if (process.platform !== "linux") return { skip: "it needs a Linux network namespace (unshare -Urnm)" };
  const probe = spawnSync("unshare", ["-Urnm", "true"], { encoding: "utf8" });
  if (probe.status !== 0) return { skip: `unshare -Urnm doesn't work here (${(probe.stderr || probe.error?.message || "").trim() || `exit ${probe.status}`}): it needs a network namespace` };
  const child = spawnSync("unshare", ["-Urnm", process.execPath, script, ...process.argv.slice(2)], {
    stdio: "inherit",
    env: { ...process.env, ...env, [INSIDE]: "1", [REAL_HOME]: fs.realpathSync(realHome()) },
  });
  process.exit(child.status ?? 1);
}

function run(command, ...args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")}: ${(result.stderr || result.error?.message || "").trim()}`);
}

/**
 * Inside: seals the namespace (loopback only, resolvers masked, the real home's agent files
 * covered). Returns what it did, `{ resolvers, covered }`, for the run's header.
 */
export function sealOfflineNamespace() {
  if (!insideOfflineNamespace()) throw new Error("sealOfflineNamespace runs only inside enterOfflineNamespace's copy");
  const resolvers = [...new Set(RESOLVER_SOCKET_DIRS.filter((dir) => fs.existsSync(dir)).map((dir) => fs.realpathSync(dir)))];
  for (const dir of resolvers) run("mount", "-t", "tmpfs", "-o", "size=64k,mode=755", "tmpfs", dir);
  run("ip", "link", "set", "lo", "up");
  run("ip", "link", "add", "dummy0", "type", "dummy");
  run("ip", "link", "set", "dummy0", "up");
  run("ip", "addr", "add", "10.255.255.1/32", "dev", "dummy0");
  run("ip", "route", "add", "default", "dev", "dummy0");
  const programs = new Map();
  for (const dir of ["/usr/local/bin", "/usr/bin", "/bin"]) {
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) if (!programs.has(name)) programs.set(name, path.join(dir, name));
  }
  run("mount", "-t", "tmpfs", "-o", "size=4m,mode=755", "tmpfs", "/usr/local/bin");
  for (const [name, target] of programs) fs.symlinkSync(target, path.join("/usr/local/bin", name));
  const home = process.env[REAL_HOME];
  const covered = [];
  if (home) {
    for (const name of AGENT_DIRS) {
      const where = path.join(home, name);
      if (fs.existsSync(where)) {
        run("mount", "-t", "tmpfs", "-o", "size=64k,mode=700", "tmpfs", where);
        covered.push(`~/${name}`);
      }
    }
    for (const name of AGENT_FILES) {
      const where = path.join(home, name);
      if (fs.existsSync(where)) {
        run("mount", "--bind", "/dev/null", where);
        covered.push(`~/${name}`);
      }
    }
  }
  return { resolvers, covered };
}
