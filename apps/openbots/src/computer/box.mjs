// The box a Bot's browser runs in (docs/hld/computer-use.md "The box"): the headless shell T3's
// release fetches, inside the launcher's static bwrap with its own user, pid, ipc, uts, cgroup and
// network namespaces, `/usr` and a few `/etc` files read-only, only the Bot's `profile/`, `home/`,
// `tmp/` and `downloads/` writable, and no network but `/run/proxy.sock` (proxy.mjs), which socat bridges to
// the box's 127.0.0.1:3128. playwright-core 1.60 drives it over `--remote-debugging-pipe` (fds 3
// and 4 survive bwrap): `executablePath` is a per-Bot wrapper script that execs bwrap,
// then the relay, then the browser with Playwright's arguments. Chrome's own sandbox stays on: never
// `--no-sandbox` (the wrapper and `assertSandboxed` refuse it), and every launch checks the
// renderers run under seccomp (`seccompTrial`), failing closed.
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";

import { childrenOf, processTree } from "../control/bwrapTrialRunner.mjs";
import { checkToolsBin, sandboxToolsBin } from "../control/sandbox.mjs";
import { REPO_ROOT } from "../paths.mjs";
import { writeWhole } from "../pidFile.mjs";
import { bundledToolsDir, PREBUILT_SANDBOX_TOOLS } from "../prebuiltTools.mjs";

/** The playwright-core the host drives the browser with: T3's (its release archive and lockfile pin it). */
export const PLAYWRIGHT_VERSION = "1.64.1";
/** What a box that can't keep the browser apart says (the seccomp trial, a missing sandbox tool). */
export const CANT_ISOLATE = "This computer can't keep the Bot's browser apart";
/** The box's proxy port (socat in the box's own network namespace; nothing else listens there). */
export const BOX_PROXY_PORT = 3128;
/** The download quarantine as the browser sees it inside the box (`<state>/computer/<bot>/downloads`). */
export const BOX_DOWNLOADS = "/bot/downloads";
/** Arguments that would weaken Chrome's sandbox: refused by the wrapper and by `assertSandboxed`. */
export const SANDBOX_WEAKENING_ARGS = Object.freeze(["--no-sandbox", "--disable-seccomp-filter-sandbox", "--disable-namespace-sandbox", "--disable-setuid-sandbox", "--no-zygote", "--single-process", "--disable-gpu-sandbox"]);

const sha256File = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

/**
 * `{ bwrap, socat }`: the launcher's recorded sandbox tools (`<state>/tools/bin`, checked against
 * their manifest like the Bots' sandbox), else the static pair this package carries, taken only
 * when both hash to the release's pin. Both must be static: the box binds no libc of its own for
 * socat. Throws a person's sentence when neither is there.
 */
export function findSandboxTools(paths, { bundled = bundledToolsDir(), pins = PREBUILT_SANDBOX_TOOLS[process.arch] } = {}) {
  const recorded = checkToolsBin(sandboxToolsBin(paths)).dir;
  if (recorded && fs.existsSync(path.join(recorded, "bwrap")) && fs.existsSync(path.join(recorded, "socat"))) {
    return { bwrap: path.join(recorded, "bwrap"), socat: path.join(recorded, "socat"), source: "recorded" };
  }
  if (bundled && pins) {
    const tools = { bwrap: path.join(bundled, "bwrap"), socat: path.join(bundled, "socat") };
    if (Object.entries(tools).every(([name, file]) => fs.existsSync(file) && sha256File(file) === pins.tools[name]?.sha256)) return { ...tools, source: "bundled" };
  }
  throw new Error(`${CANT_ISOLATE}: the tools that keep it apart are missing. Run \`openbots tools install\`.`);
}

/** Version strings compared newest first (`154.0.8037.92`, revision numbers). */
const byVersionDesc = (a, b) => {
  const pa = String(a).split(/[.-]/).map(Number);
  const pb = String(b).split(/[.-]/).map(Number);
  for (let index = 0; index < Math.max(pa.length, pb.length); index += 1) {
    const diff = (pb[index] || 0) - (pa[index] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
};

const executable = (file) => {
  try {
    return fs.statSync(file).isFile() && (fs.accessSync(file, fs.constants.X_OK), true);
  } catch {
    return false;
  }
};
const readDir = (dir) => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};

/**
 * Whether a Bot's browser can run on this host at all: Linux only (the box is bwrap and the browser
 * Playwright's linux headless shell, findHeadlessShell). Elsewhere the launcher makes no computer
 * host, so its routes answer 503 and the app shows no Computer surfaces (v0.7 §0: nothing unbuilt).
 */
export function computerRunsHere(platform = process.platform) {
  return platform === "linux";
}

/**
 * The headless shell to run: `{ executable, dir }` (`dir` is bound into the box whole).
 * 1. T3's own install, `<t3Home>/tools/chrome-headless-shell/<platform>/<version>/` (the binary
 *    T3's preview browser downloads and pins by sha256, PreviewBrowser.ts; newest version first).
 * 2. Playwright's registry, `$PLAYWRIGHT_BROWSERS_PATH` or `~/.cache/ms-playwright`:
 *    `chromium_headless_shell-<revision>/chrome-headless-shell-linux64/` (newest revision first).
 * Throws a sentence naming both places when neither has one.
 */
export function findHeadlessShell(paths, { env = process.env, home = os.homedir(), platform = process.platform, arch = process.arch } = {}) {
  const candidates = [];
  if (paths?.t3Home) {
    const root = path.join(paths.t3Home, "tools", "chrome-headless-shell");
    const chromePlatform = platform === "linux" ? (arch === "x64" ? "linux64" : arch === "arm64" ? "linux-arm64" : null) : null;
    for (const plat of chromePlatform ? [chromePlatform] : []) {
      for (const version of readDir(path.join(root, plat)).sort(byVersionDesc)) candidates.push(path.join(root, plat, version));
    }
  }
  const registry = env.PLAYWRIGHT_BROWSERS_PATH && env.PLAYWRIGHT_BROWSERS_PATH !== "0" ? env.PLAYWRIGHT_BROWSERS_PATH : path.join(home, ".cache", "ms-playwright");
  const revisions = readDir(registry)
    .map((name) => /^chromium_headless_shell-(\d+)$/.exec(name))
    .filter(Boolean)
    .sort((a, b) => Number(b[1]) - Number(a[1]));
  for (const match of revisions) candidates.push(path.join(registry, match[0], "chrome-headless-shell-linux64"));
  for (const dir of candidates) {
    const file = path.join(dir, "chrome-headless-shell");
    if (executable(file)) return { executable: fs.realpathSync(file), dir: fs.realpathSync(dir) };
  }
  throw new Error(`The browser isn't installed on this computer yet (looked in ${paths?.t3Home ? path.join(paths.t3Home, "tools", "chrome-headless-shell") : "the server's tools"} and ${registry}).`);
}

/**
 * The folder of playwright-core PLAYWRIGHT_VERSION: in the installed server runtime's node_modules
 * (`<state>/runtime/*`, T3's release ships it), else the checkout's T3 workspace. Throws when
 * neither has that version. Reads two small files at most per place; never loads the driver, so
 * the browser's readiness (read on the launcher's one thread while a Bot's panel is open) costs no
 * module load (a first `require` of the driver held that thread for 430 ms in the soak).
 */
export function findPlaywright(paths, { repoRoot = REPO_ROOT } = {}) {
  const dirs = [];
  if (paths?.runtimeDir) for (const name of readDir(paths.runtimeDir).sort().reverse()) dirs.push(path.join(paths.runtimeDir, name, "node_modules", "playwright-core"));
  if (paths?.root) for (const name of readDir(path.join(paths.root, "runtime")).sort().reverse()) dirs.push(path.join(paths.root, "runtime", name, "node_modules", "playwright-core"));
  dirs.push(path.join(repoRoot, "vendor", "t3code", "node_modules", ".pnpm", `playwright-core@${PLAYWRIGHT_VERSION}`, "node_modules", "playwright-core"));
  for (const dir of dirs) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
      if (pkg.version === PLAYWRIGHT_VERSION) return dir;
    } catch {
      // not there
    }
  }
  throw new Error(`The browser driver (playwright-core ${PLAYWRIGHT_VERSION}) is missing: run \`openbots setup\` to install the server runtime.`);
}

/** playwright-core PLAYWRIGHT_VERSION (`require`d, CommonJS) from `findPlaywright`'s folder: only when a browser starts. */
export function loadPlaywright(paths, options = {}) {
  const dir = findPlaywright(paths, options);
  return createRequire(path.join(dir, "package.json"))(dir);
}

/** Shell single-quoting. */
export const shellQuote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;

/**
 * bwrap's arguments for one Bot's box: new namespaces of every kind, the
 * network one empty but for the relay; `/usr` and the few `/etc` files fonts and time zones need,
 * read-only; a synthesized passwd and group (nothing of the host's users); the browser and socat
 * read-only at /opt; the Bot's profile at its own path (Playwright passes `--user-data-dir` as a
 * host path), its home and temp dir, its download quarantine at /bot/downloads; proxy.sock at
 * /run/proxy.sock; a clear environment.
 */
export function boxArgs({ cp, tools, chromeDir }) {
  const ro = (from, to = from) => (fs.existsSync(from) ? ["--ro-bind", from, to] : []);
  return [
    "--die-with-parent",
    "--new-session",
    "--unshare-user",
    "--unshare-pid",
    "--unshare-ipc",
    "--unshare-uts",
    "--unshare-cgroup-try",
    "--unshare-net",
    "--ro-bind", "/usr", "/usr",
    "--symlink", "usr/lib", "/lib",
    "--symlink", "usr/lib64", "/lib64",
    "--symlink", "usr/bin", "/bin",
    "--symlink", "usr/sbin", "/sbin",
    ...ro("/etc/fonts"),
    ...ro("/etc/ld.so.cache"),
    ...ro("/etc/localtime"),
    "--ro-bind", cp.passwd, "/etc/passwd",
    "--ro-bind", cp.group, "/etc/group",
    "--proc", "/proc",
    "--dev", "/dev",
    "--tmpfs", "/dev/shm",
    "--tmpfs", "/tmp",
    "--ro-bind", chromeDir, "/opt/chrome",
    "--ro-bind", tools.socat, "/opt/socat",
    "--bind", cp.profile, cp.profile,
    "--bind", cp.home, "/bot/home",
    "--bind", cp.tmp, "/tmp/bot",
    "--bind", cp.downloads, BOX_DOWNLOADS,
    "--bind", cp.proxySock, "/run/proxy.sock",
    "--clearenv",
    "--setenv", "HOME", "/bot/home",
    "--setenv", "TMPDIR", "/tmp/bot",
    "--setenv", "PATH", "/usr/bin:/bin",
    "--setenv", "DBUS_SESSION_BUS_ADDRESS", "disabled:",
    "--setenv", "FONTCONFIG_PATH", "/etc/fonts",
    "--chdir", "/bot/home",
  ];
}

/**
 * The script in the box: the socat relay (127.0.0.1:3128 -> /run/proxy.sock), a wait until it
 * answers (no fixed sleep), then the browser with Playwright's arguments.
 */
export const BOX_INNER = [
  `/opt/socat TCP-LISTEN:${BOX_PROXY_PORT},bind=127.0.0.1,reuseaddr,fork UNIX-CONNECT:/run/proxy.sock &`,
  `i=0; while [ $i -lt 100 ] && ! /opt/socat -u OPEN:/dev/null TCP:127.0.0.1:${BOX_PROXY_PORT} 2>/dev/null; do i=$((i+1)); done`,
  'exec /opt/chrome/chrome-headless-shell "$@"',
].join("\n");

/**
 * The wrapper Playwright runs as the browser: refuses any argument in SANDBOX_WEAKENING_ARGS
 * (exit 97), then execs bwrap. Playwright's pipe (fds 3 and 4) passes through: bwrap only closes
 * what it opened.
 */
export function wrapperScript({ cp, tools, chromeDir }) {
  const refused = SANDBOX_WEAKENING_ARGS.map((arg) => `${arg}|${arg}=*`).join("|");
  return [
    "#!/bin/sh",
    "# Generated by the OpenBots launcher (computer/box.mjs) for one Bot's browser. Don't edit.",
    `for a in "$@"; do case "$a" in ${refused}) echo "refusing to start the browser without its protections ($a)" >&2; exit 97;; esac; done`,
    `exec ${shellQuote(tools.bwrap)} ${boxArgs({ cp, tools, chromeDir }).map(shellQuote).join(" ")} /bin/sh -c ${shellQuote(BOX_INNER)} sh "$@"`,
    "",
  ].join("\n");
}

/** Writes the wrapper (0700) and the synthesized passwd and group (0600) into the Bot's computer dir. */
export function writeBox({ cp, tools, chromeDir, uid = process.getuid(), gid = process.getgid() }) {
  writeWhole(cp.passwd, `bot:x:${uid}:${gid}:bot:/bot/home:/bin/sh\n`);
  writeWhole(cp.group, `bot:x:${gid}:\n`);
  const tmp = `${cp.wrapper}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, wrapperScript({ cp, tools, chromeDir }), { mode: 0o700 });
  fs.renameSync(tmp, cp.wrapper);
  fs.chmodSync(cp.wrapper, 0o700);
  return cp.wrapper;
}

/**
 * The browser's arguments beyond Playwright's defaults: the proxy (loopback included: without
 * `<-loopback>` Chrome skips the proxy for it), QUIC and non-proxied WebRTC UDP off (no proxy
 * carries them), site isolation, no notifications or permission prompts, nothing synced or
 * reported. New tabs are allowed: the host is their popup blocker (host.mjs onTargetCreated).
 */
export function chromeArgs() {
  return [
    `--proxy-server=http://127.0.0.1:${BOX_PROXY_PORT}`,
    "--proxy-bypass-list=<-loopback>",
    "--disable-quic",
    // Each site in its own renderer: a cross-site frame is out of process. The gates pause requests
    // browser-wide, so its requests are decided too (measured: a tab's own session misses them).
    "--site-per-process",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--disable-sync",
    "--disable-notifications",
    "--deny-permission-prompts",
    "--disable-domain-reliability",
    "--disable-breakpad",
    "--no-pings",
    "--mute-audio",
    "--password-store=basic",
  ];
}

/** Throws unless `args` keeps Chrome's sandbox (none of SANDBOX_WEAKENING_ARGS) and `options.chromiumSandbox` is true. */
export function assertSandboxed(args, options = {}) {
  for (const arg of args ?? []) {
    const name = String(arg).split("=", 1)[0];
    if (SANDBOX_WEAKENING_ARGS.includes(name)) throw new Error(`refusing to start the browser without its protections (${name})`);
  }
  if ("chromiumSandbox" in options && options.chromiumSandbox !== true) throw new Error("refusing to start the browser without its protections (chromiumSandbox must be true)");
}

/**
 * The browser's own settings, merged into the profile's `Default/Preferences` before each start:
 * no password manager, no autofill of addresses or cards, no notifications or downloads prompts.
 * (Flags can't turn these off in the headless shell; the profile is the host's to write.)
 */
export function writeManagedPrefs(profile) {
  const file = path.join(profile, "Default", "Preferences");
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  let prefs = {};
  try {
    prefs = JSON.parse(fs.readFileSync(file, "utf8"));
    if (prefs === null || typeof prefs !== "object" || Array.isArray(prefs)) prefs = {};
  } catch {
    prefs = {};
  }
  const set = (keys, value) => {
    let node = prefs;
    for (const key of keys.slice(0, -1)) node = node[key] = node[key] && typeof node[key] === "object" ? node[key] : {};
    node[keys.at(-1)] = value;
  };
  set(["credentials_enable_service"], false);
  set(["credentials_enable_autosignin"], false);
  set(["profile", "password_manager_enabled"], false);
  set(["autofill", "enabled"], false);
  set(["autofill", "profile_enabled"], false);
  set(["autofill", "credit_card_enabled"], false);
  set(["payments", "can_make_payment_enabled"], false);
  set(["profile", "default_content_setting_values", "notifications"], 2);
  set(["profile", "default_content_setting_values", "geolocation"], 2);
  set(["download", "prompt_for_download"], false);
  set(["safebrowsing", "enabled"], false);
  writeWhole(file, JSON.stringify(prefs));
}

/** The bwrap process Playwright started for this box: our child whose argv binds `profile`. */
export function findBoxPid(profile, { parent = process.pid, procRoot = "/proc" } = {}) {
  for (const pid of childrenOf(parent, { procRoot })) {
    try {
      const argv = fs.readFileSync(path.join(procRoot, String(pid), "cmdline"), "utf8").split("\0");
      if (argv.includes("--unshare-net") && argv.includes(profile)) return pid;
    } catch {
      // gone
    }
  }
  return null;
}

/** `{ pid, type, seccomp, noSandbox }` for every process in the box (type from `--type=`, "browser" for the browser itself). */
export function boxProcesses(rootPid, { procRoot = "/proc" } = {}) {
  const found = [];
  for (const { pid } of processTree(rootPid, { procRoot })) {
    try {
      // Chrome retitles its children (one argv string, words joined by spaces): split on both.
      const argv = fs.readFileSync(path.join(procRoot, String(pid), "cmdline"), "utf8").split(/[\0 ]/).filter(Boolean);
      const status = fs.readFileSync(path.join(procRoot, String(pid), "status"), "utf8");
      const type = argv.find((arg) => arg.startsWith("--type="))?.slice("--type=".length) ?? (/chrome-headless-shell$/.test(argv[0] ?? "") ? "browser" : path.basename(argv[0] ?? "?"));
      found.push({ pid, type, seccomp: Number(/^Seccomp:\s+(\d+)/m.exec(status)?.[1] ?? -1), noSandbox: argv.some((arg) => SANDBOX_WEAKENING_ARGS.includes(arg.split("=", 1)[0])) });
    } catch {
      // gone
    }
  }
  return found;
}

/**
 * The seccomp trial (like the Bots' bwrapTrial, it fails closed): every renderer in the box must
 * run with `Seccomp: 2` (a filter), at least one must exist, and no process may carry a
 * sandbox-weakening argument. Waits up to `waitMs` for a renderer, and for a renderer to install its
 * filter: Chrome retitles a renderer it forks (`--type=renderer`) a moment before the renderer
 * installs its filter (measured: 21 of 35 new renderers were read at `Seccomp: 0` first, then 2),
 * so a renderer read at 0 fails the trial only if it is still unfiltered at the deadline. Returns
 * the processes; throws CANT_ISOLATE otherwise.
 */
export async function seccompTrial(rootPid, { waitMs = 3000, procRoot = "/proc", sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const procs = boxProcesses(rootPid, { procRoot });
    const weak = procs.find((proc) => proc.noSandbox);
    if (weak) throw new Error(`${CANT_ISOLATE} (a browser process runs without its protections).`);
    const renderers = procs.filter((proc) => proc.type === "renderer");
    if (renderers.length > 0 && renderers.every((proc) => proc.seccomp === 2)) return procs;
    if (Date.now() >= deadline) {
      if (renderers.some((proc) => proc.seccomp !== 2 && proc.seccomp !== -1)) throw new Error(`${CANT_ISOLATE} (its pages run without a seccomp filter).`);
      throw new Error(`${CANT_ISOLATE} (no page process to check).`);
    }
    await sleep(100);
  }
}

/** SIGKILL the box's process group by the PID captured at launch (never by name). */
export function killBox(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return;
  for (const target of [-pid, pid]) {
    try {
      process.kill(target, "SIGKILL");
    } catch {
      // gone
    }
  }
}
