#!/usr/bin/env node
// OpenBots inside WSL 2, end to end (docs/guide/windows.md; .github/workflows/windows-wsl.yml runs
// it on a Windows runner, inside an Ubuntu WSL distribution, in a checkout after `npm run setup`):
//
//   node scripts/qa/wsl-e2e.mjs --tarball T [--ports 5960,5961,5962] [--release-port 5963]
//                               [--scratch DIR] [--keep] [--not-wsl-ok] [--shot FILE]
//
// 1. this is WSL 2 as src/wsl.mjs reads it (version, distribution, systemd, interop), and the browser
//    opener a pairing link would use is a Windows program (its argv printed; nothing is opened)
// 2. install.sh from the tarball, against a copy of the release site on 127.0.0.1
//    (scripts/qa/release-server.mjs), into a throwaway HOME: it says it found WSL 2, then sets up
//    and starts (no service, no phone URL, no apps; the pinned server from the checkout's cache)
// 3. a fake-agent turn through the installed server, from inside WSL (smoke-fake --worktree-agent)
// 4. from the Windows side, through interop: powershell.exe fetches the web app and the launcher's
//    /v1/health at 127.0.0.1 (WSL's localhost forwarding; nothing binds beyond loopback; the launcher
//    still refuses it without its token: 401), and with
//    --shot, Windows' headless Edge or Chrome renders the web app to a PNG
// 5. stop; the scratch dir goes unless --keep (or a failure, which keeps it and says where)
//
// --not-wsl-ok runs steps 2, 3 and 5 on plain Linux (to try the script itself); its WSL checks are
// then skipped and said so. Never a real service, never ports 3773/3774, never ~/.openbots.
import "../lib/privateHome.mjs";

import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { browserLauncher } from "../../apps/openbots/src/browser.mjs";
import { cachedArchive, serverArchivePin } from "../../apps/openbots/src/serverFetch.mjs";
import { wslInfo } from "../../apps/openbots/src/wsl.mjs";
import { repoRoot } from "../lib/common.mjs";
import { removeState } from "./removeState.mjs";

const { values } = parseArgs({
  options: {
    tarball: { type: "string" },
    ports: { type: "string", default: "5960,5961,5962" },
    "release-port": { type: "string", default: "5963" },
    scratch: { type: "string" },
    keep: { type: "boolean", default: false },
    "not-wsl-ok": { type: "boolean", default: false },
    shot: { type: "string" },
  },
});
if (!values.tarball) throw new Error("--tarball <openbots-<version>.tgz> is needed (npm run pack -- --build)");
const tarball = path.resolve(values.tarball);
const [serverPort, webPort, controlPort] = values.ports.split(",").map(Number);
const releasePort = Number(values["release-port"]);
for (const port of [serverPort, webPort, controlPort, releasePort]) {
  if (!Number.isInteger(port) || [3773, 3774, 4773, 4779, 5174].includes(port)) throw new Error(`refusing port ${port}: pick private ports`);
}

const say = (message) => process.stdout.write(`[wsl-e2e] ${message}\n`);
let failed = false;
const check = (name, ok, detail = "") => {
  if (!ok) failed = true;
  say(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
  return ok;
};
// A short scratch root: the Bots' temp root under it must fit a Unix socket path.
const scratch = path.resolve(values.scratch ?? fs.mkdtempSync(path.join(os.tmpdir(), "obw-")));
fs.mkdirSync(scratch, { recursive: true });
/** A pairing link's one-time secrets, never in a log. */
const redact = (text) => String(text).replace(/(#token=|controlTicket=)[^&\s]+/g, "$1…");
const log = (name, result) => {
  fs.writeFileSync(path.join(scratch, `${name}.log`), `$ status ${result.status}\n--- stdout\n${redact(result.stdout ?? "")}\n--- stderr\n${redact(result.stderr ?? "")}`);
  return result;
};

// 1. What src/wsl.mjs reads here, and the opener a pairing link would use.
const wsl = wslInfo();
const inWsl = wsl !== null;
if (!inWsl && !values["not-wsl-ok"]) {
  check("this is WSL", false, "not WSL (os.release() and WSL_DISTRO_NAME say no); --not-wsl-ok tries the rest on plain Linux");
  process.exit(1);
}
if (inWsl) {
  say(`found: ${JSON.stringify(wsl)} (kernel ${os.release()})`);
  check("WSL 2 (the Linux sandbox runs here)", wsl.version === 2, `version ${wsl.version}`);
  check("WSL may start Windows programs (interop)", wsl.interop);
  say(`systemd ${wsl.systemd ? "on: always on can use a user service" : "off: setup says there is no service, and how to turn systemd on"}`);
  const opener = browserLauncher();
  check("a pairing link would open in the Windows browser", opener.windows === true && typeof opener.command === "string" && fs.existsSync(opener.command), opener.command ? `${opener.command} ${(opener.args ?? []).join(" ")} <link>` : opener.reason);
  const userns = spawnSync("unshare", ["-Urn", "true"], { encoding: "utf8" });
  check("user namespaces work (what bubblewrap needs)", userns.status === 0, userns.stderr.trim());
} else {
  say("not WSL (--not-wsl-ok): the WSL checks are skipped");
}

// 2. install.sh from the tarball, against a copy of the release site.
const version = /^openbots-(.+)\.tgz$/.exec(path.basename(tarball))?.[1];
if (!version) throw new Error(`${tarball} isn't named openbots-<version>.tgz`);
const pin = JSON.parse(fs.readFileSync(path.join(repoRoot, "t3-pin.json"), "utf8"));
const checkoutCache = process.env.OPEN_BOTS_CACHE_DIR || path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "openbots");
const archive = cachedArchive(serverArchivePin(pin), checkoutCache);
if (!check("the pinned chat server is in the checkout's cache", fs.existsSync(archive), archive)) process.exit(1);

const site = path.join(scratch, "site");
const dl = path.join(site, "download", `v${version}`);
fs.mkdirSync(dl, { recursive: true });
fs.copyFileSync(tarball, path.join(dl, `openbots-${version}.tgz`));
const sum = spawnSync("sha256sum", [path.join(dl, `openbots-${version}.tgz`)], { encoding: "utf8" }).stdout.split(/\s+/)[0];
fs.writeFileSync(path.join(dl, "SHA256SUMS"), `${sum}  openbots-${version}.tgz\n`);
fs.writeFileSync(path.join(site, "latest.json"), "{}\n");
fs.writeFileSync(path.join(site, "releases.json"), "[]\n");
const served = spawn(process.execPath, [path.join(repoRoot, "scripts", "qa", "release-server.mjs"), "--dir", site, "--port", String(releasePort)], { stdio: ["ignore", "pipe", "inherit"] });
const siteUp = await new Promise((resolve) => {
  served.stdout.on("data", (chunk) => String(chunk).includes("listening") && resolve(true));
  served.once("exit", () => resolve(false));
  setTimeout(() => resolve(false), 10_000);
});
check(`the release site copy is up on 127.0.0.1:${releasePort}`, siteUp);

const home = path.join(scratch, "h");
fs.mkdirSync(home, { recursive: true });
const state = path.join(home, ".openbots");
const bin = path.join(home, ".local", "bin");
// A stand-in `claude` first on PATH (package-e2e's): no real provider is ever found or run.
const stubBin = path.join(scratch, "stub-bin");
fs.mkdirSync(stubBin, { recursive: true });
fs.writeFileSync(path.join(stubBin, "claude"), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "2.1.296 (Claude Code)"; exit 0; fi\necho "stand-in claude: no provider in this test" >&2\nexit 1\n', { mode: 0o755 });
// The installed OpenBots' environment: this throwaway HOME, these ports, nothing of this shell's
// (on Windows' side of PATH, WSL's interop programs stay reachable: powershell.exe, cmd.exe).
const keptPath = String(process.env.PATH ?? "").split(":").filter((dir) => dir.startsWith("/mnt/"));
const env = { ...process.env, HOME: home, PATH: [stubBin, path.dirname(process.execPath), "/usr/bin", "/bin", ...keptPath].join(":"), OPEN_BOTS_SERVER_PORT: String(serverPort), OPEN_BOTS_WEB_PORT: String(webPort), OPEN_BOTS_CONTROL_PORT: String(controlPort), OPEN_BOTS_DEV: "0" };
for (const name of Object.keys(env)) {
  if (/^(OPEN_BOTS_(HOME|BIN_DIR|DEV_DIR|SERVER_HOME|T3_HOME|T3_PORT|SERVER_ARCHIVE|CACHE_DIR|RELEASE_TEST_BASE_URL)$|XDG_|CLAUDE_|ANTHROPIC_|AWS_|CLOUD_ML_|OPENAI_|CODEX_)/.test(name)) delete env[name];
}
const openbots = (args, options = {}) => spawnSync(path.join(bin, "openbots"), args, { encoding: "utf8", env, input: "", timeout: options.timeout ?? 240_000 });

let started = false;
try {
  if (siteUp) {
    const flags = ["--version", version, "--yes", "--", "--no-service", "--url", "none", "--no-apps", "--server-archive", archive];
    const first = log("install", spawnSync("sh", [path.join(repoRoot, "install.sh"), ...flags], { encoding: "utf8", env: { ...env, OPEN_BOTS_RELEASE_TEST_BASE_URL: `http://127.0.0.1:${releasePort}` }, input: "", timeout: 900_000 }));
    say(`install.sh said:\n${redact(first.stdout.trimEnd()).replace(/^/gm, "    ")}`);
    check("install.sh installs from the tarball and sets up", first.status === 0 && first.stdout.includes(`checked openbots-${version}.tgz against the release's SHA256SUMS`), first.status === 0 ? "" : `${first.stdout}${first.stderr}`.slice(-800));
    if (inWsl) check("… and says it found WSL 2", /^ {2}WSL 2( \([^)]+\))? found: OpenBots runs here as on Linux and opens in your Windows browser$/m.test(first.stdout));
    const status = openbots(["status", "--json"]);
    started = (() => {
      try {
        return JSON.parse(status.stdout).running === true;
      } catch {
        return false;
      }
    })();
    check("OpenBots is running", started, status.stdout.slice(0, 200) || status.stderr.slice(0, 200));

    // 3. A fake-agent turn through the installed server, from inside WSL.
    if (started) {
      const turnEnv = { ...process.env, HOME: home, OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_SERVER_HOME: path.join(state, "t3"), OPEN_BOTS_SERVER_PORT: String(serverPort), OPEN_BOTS_CACHE_DIR: path.join(scratch, "cache") };
      for (const name of ["OPEN_BOTS_T3_PORT", "OPEN_BOTS_HOME", "OPEN_BOTS_T3_HOME"]) delete turnEnv[name];
      const turn = log("fake-turn", spawnSync(process.execPath, [path.join(repoRoot, "scripts", "smoke-fake.mjs"), "--worktree-agent", "--port", String(serverPort)], { cwd: repoRoot, encoding: "utf8", env: turnEnv, timeout: 300_000 }));
      const reply = /"ok": true/.test(turn.stdout);
      check("a fake-agent turn gets its reply over 127.0.0.1, inside WSL", turn.status === 0 && reply, turn.status === 0 ? (turn.stdout.match(/"runStatus":\s*"[^"]+"/)?.[0] ?? "") : `${turn.stdout}${turn.stderr}`.slice(-600));

      // 4. From Windows, through interop: the same 127.0.0.1, forwarded by WSL.
      if (inWsl && wsl.interop) {
        const ps = (script) => spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", timeout: 120_000 });
        // The status line first ("status=<code>", a refusal's too), then the body.
        const fetchFromWindows = (url) => ps(`$ProgressPreference='SilentlyContinue'; try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 30 -Uri '${url}'; Write-Output ("status=" + $r.StatusCode); Write-Output $r.Content } catch { $code = $_.Exception.Response.StatusCode.value__; if ($code) { Write-Output ("status=" + $code); exit 0 }; Write-Output ("error=" + $_.Exception.Message); exit 1 }`);
        const page = log("windows-web", fetchFromWindows(`http://127.0.0.1:${webPort}/`));
        check(`Windows reaches the web app at http://127.0.0.1:${webPort}`, page.status === 0 && /^status=200/m.test(page.stdout) && /<title>[^<]*OpenBots/i.test(page.stdout), (page.stdout.split("\n")[0] ?? "").trim() || page.stderr.trim().slice(0, 200));
        const health = log("windows-health", fetchFromWindows(`http://127.0.0.1:${controlPort}/v1/health`));
        // The launcher answers, and still asks for its token: forwarding carries no exception to its auth.
        check(`Windows reaches the launcher at http://127.0.0.1:${controlPort}, which still refuses a request without its token (401)`, health.status === 0 && /^status=401/m.test(health.stdout), (health.stdout.split("\n")[0] ?? "").trim() || health.stderr.trim().slice(0, 200));
        if (values.shot) {
          try {
            shotFromWindows(path.resolve(values.shot));
          } catch (error) {
            say(`no screenshot: ${error.message}`);
          }
        }
        browserInWsl();
      } else if (inWsl) {
        say("interop is off: the Windows-side checks are skipped");
      }
    }
  }
} finally {
  if (fs.existsSync(path.join(bin, "openbots"))) {
    const stopped = log("stop", openbots(["stop"]));
    if (started) check("openbots stop", stopped.status === 0, stopped.stderr.trim().split("\n").at(-1) ?? "");
  }
  served.kill();
}

/**
 * A Bot's browser inside WSL: `openbots tools install` downloads it as the Computer tab would, then
 * what a fresh Ubuntu lacks for it to start (ldd's "not found"), said, not failed: docs/guide/windows.md.
 */
function browserInWsl() {
  const got = log("tools-install", openbots(["tools", "install"], { timeout: 600_000 }));
  const root = path.join(state, "t3", "tools", "chrome-headless-shell", "linux64");
  const shell = fs.existsSync(root) ? fs.readdirSync(root).map((v) => path.join(root, v, "chrome-headless-shell")).find((file) => fs.existsSync(file)) : undefined;
  check("a Bot's browser downloads inside WSL (openbots tools install)", got.status === 0 && shell !== undefined, shell ?? `${got.stdout}${got.stderr}`.trim().split("\n").slice(-2).join(" "));
  if (shell === undefined) return;
  const missing = spawnSync("ldd", [shell], { encoding: "utf8" }).stdout.split("\n").filter((line) => /not found/.test(line)).map((line) => line.trim().split(/\s/)[0]);
  say(`the browser's libraries a fresh Ubuntu lacks: ${missing.length ? missing.join(", ") : "none"}`);
  const version = spawnSync(shell, ["--version"], { encoding: "utf8", timeout: 30_000 });
  say(`chrome-headless-shell --version: status ${version.status} ${`${version.stdout}${version.stderr}`.trim().split("\n")[0]}`);
}

/** Windows' own headless browser renders the web app (no pairing: its first screen) to `file`. */
function shotFromWindows(file) {
  const candidates = ["/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/mnt/c/Program Files/Microsoft/Edge/Application/msedge.exe", "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe"];
  const browser = candidates.find((candidate) => fs.existsSync(candidate));
  if (!browser) return void say("no Edge or Chrome on the Windows side: no screenshot");
  // The PNG is written on the Windows side (a Windows path), then copied here.
  const winTemp = spawnSync("cmd.exe", ["/d", "/c", "echo %TEMP%"], { encoding: "utf8", cwd: "/mnt/c" }).stdout.trim();
  const linuxTemp = spawnSync("wslpath", ["-u", winTemp], { encoding: "utf8" }).stdout.trim();
  if (!winTemp || !linuxTemp) return void say("couldn't find Windows' temp folder: no screenshot");
  const name = `openbots-wsl-${process.pid}.png`;
  const shot = spawnSync(browser, ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${winTemp}\\openbots-wsl-profile-${process.pid}`, "--window-size=1440,900", "--virtual-time-budget=15000", `--screenshot=${winTemp}\\${name}`, `http://127.0.0.1:${webPort}/`], { encoding: "utf8", timeout: 120_000, cwd: "/mnt/c" });
  const made = path.join(linuxTemp, name);
  if (fs.existsSync(made)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, fs.readFileSync(made)); // copyFile is refused between two Windows drives seen from WSL
    fs.rmSync(made, { force: true });
    check("Windows' headless browser renders the web app from 127.0.0.1", fs.statSync(file).size > 10_000, `${file} (${fs.statSync(file).size} bytes)`);
  } else {
    say(`no screenshot from ${path.basename(browser)} (status ${shot.status}): ${`${shot.stderr}`.trim().split("\n").slice(-2).join(" ")}`);
  }
}

if (failed) {
  say(`FAILED; logs kept in ${scratch}`);
  process.exit(1);
}
if (!values.keep) {
  spawnSync("chmod", ["-R", "u+w", scratch]);
  removeState(scratch);
}
say("all checks passed");
