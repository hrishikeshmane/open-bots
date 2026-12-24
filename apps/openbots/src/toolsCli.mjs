// `openbots tools status | install [--from <source>] [--force] | record --bwrap <file> --socat <file>`:
// the sandbox's own bwrap and socat for hosts without root (FOUNDATION.md §5a), in <state>/tools/bin,
// checked against <state>/tools/sandbox-tools.json on every probe (sandbox.mjs checkToolsBin).
// `record` copies the binaries you built or extracted, writes the manifest and the 0555 modes the
// checks want, then runs the same checks the Bots' readiness does (fresh-install QA FI-07).
// `install` records OpenBots' prebuilt tools the same way (prebuiltTools.mjs: taken only when they
// hash to this release's pin and pass their trials where they were downloaded), when no recorded
// tools work and the system has no working pair (`--force`: anyway). A recorded bwrap older than
// 0.12.0 doesn't work (sandbox.mjs BWRAP_MIN_VERSION), so `install` replaces it.
// `ensureSandboxTools` is that decision as a function: `tools install` and `openbots setup` call it.
// Their source is the copy this package carries (prebuiltTools.mjs bundledToolsDir) unless
// `--from` names another, so neither needs a download. From the CLI, `install` then installs the
// browser a Bot's computer runs (computer/browserInstall.mjs), the one thing it downloads.
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { controlPaths } from "./control/config.mjs";
import { appArmorRestrictsUserns, appArmorScriptPath, botsSandboxSupport, bwrapBelowFloor, BWRAP_FLAW_MESSAGE, BWRAP_MIN_VERSION, bwrapTrial, bwrapVersionText, checkRootToolsDir, checkToolsBin, findOnPath, noteSandboxCheck, oldClaudeBwrap, oldClaudeBwrapProblem, ranOutOfTime, recordedSha256, refusedBwrap, ROOT_TOOLS_DIR, SANDBOX_BINARIES, sandboxFix, sandboxToolsBin, socatTrial, TOOLS_MANIFEST, UNREAD_BWRAP_MESSAGE } from "./control/sandbox.mjs";
import { bundledToolsDir, fetchPrebuiltTools, parseToolsSource, PREBUILT_SANDBOX_TOOLS, prebuiltOrigin, prebuiltWorkDir } from "./prebuiltTools.mjs";
import { wordOf } from "./statusWords.mjs";

const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
/** Where `tools status` and `install` look for the system's own tools (root's dirs, as the Bots' PATH has them). */
const SYSTEM_TOOLS_PATH = "/usr/local/bin:/usr/bin:/bin";
const DEFAULT_TRIALS = Object.freeze({ bwrap: bwrapTrial, socat: socatTrial });
const FLOOR = BWRAP_MIN_VERSION.join(".");

/** The first line a binary prints about its version (`bwrap --version`, `socat -V`), or null. */
export function toolVersion(binary, file) {
  const result = spawnSync(file, binary === "socat" ? ["-V"] : ["--version"], { encoding: "utf8", timeout: 5000 });
  const text = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  const line = text.split("\n").find((entry) => (binary === "socat" ? /socat version/i.test(entry) : /bubblewrap/i.test(entry))) ?? text.split("\n").find((entry) => entry.trim() !== "");
  return line ? line.trim().slice(0, 120) : null;
}

/**
 * Copies `sources` (`{ bwrap?, socat? }`, files) into `toolsDir/bin`, keeping a binary already
 * there when none is given, and writes `sandbox-tools.json` as the checks read it:
 * `{ "bin": { "<name>": { "sha256": "…", "version": "…", "source": "…" } } }`. Modes: the dir and
 * binaries 0555, the manifest 0444. With `origin` (a prebuilt install, prebuiltOrigin) the
 * manifest also says where they came from (`prebuilt`), each entry it wrote has that as its
 * `source`, and each copy in place must hash to `origin.pinned` (else it throws before writing the
 * manifest; ensureSandboxTools then puts the previous tools back). Returns the manifest.
 */
export function recordTools(toolsDir, sources, { now = new Date(), origin = null } = {}) {
  const bin = path.join(toolsDir, "bin");
  for (const [name, file] of Object.entries(sources)) {
    if (!SANDBOX_BINARIES.includes(name)) throw new Error(`not a sandbox tool: ${name}`);
    const stat = fs.statSync(file);
    if (!stat.isFile()) throw new Error(`${file} is not a regular file`);
    fs.accessSync(file, fs.constants.X_OK);
  }
  fs.mkdirSync(bin, { recursive: true });
  fs.chmodSync(bin, 0o755);
  for (const [name, file] of Object.entries(sources)) {
    const target = path.join(bin, name);
    if (fs.existsSync(target)) fs.chmodSync(target, 0o755);
    if (path.resolve(file) !== path.resolve(target)) {
      const tmp = `${target}.tmp-${process.pid}`;
      fs.copyFileSync(file, tmp);
      fs.renameSync(tmp, target);
    }
    if (origin?.pinned && sha256(target) !== origin.pinned[name]) throw new Error(`${target} does not hash to the pinned ${String(origin.pinned[name]).slice(0, 16)}… after the copy`);
  }
  const manifest = { purpose: "bwrap and socat for Claude Code's Bash sandbox, on the PATH of the claude-bots Bots runtime only (FOUNDATION.md §5a)", recordedAt: now.toISOString(), bin: {} };
  if (origin) manifest.prebuilt = origin;
  for (const name of SANDBOX_BINARIES) {
    const target = path.join(bin, name);
    if (!fs.existsSync(target)) continue;
    fs.chmodSync(target, 0o555);
    const source = !sources[name] ? "kept" : origin ? `OpenBots' prebuilt ${name}, from ${origin.from}` : path.resolve(sources[name]);
    manifest.bin[name] = { sha256: sha256(target), version: toolVersion(name, target), source };
  }
  fs.chmodSync(bin, 0o555);
  const file = path.join(toolsDir, TOOLS_MANIFEST);
  if (fs.existsSync(file)) fs.chmodSync(file, 0o644);
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o644 });
  fs.renameSync(tmp, file);
  fs.chmodSync(file, 0o444);
  return manifest;
}

/** A copy of the recorded tools (binaries and manifest) in `into`, for restoreTools. */
function snapshotTools(toolsDir, into) {
  const bin = path.join(toolsDir, "bin");
  const saved = { binExisted: fs.existsSync(bin), files: [], manifest: false };
  fs.mkdirSync(into, { recursive: true, mode: 0o700 });
  for (const name of SANDBOX_BINARIES) {
    const file = path.join(bin, name);
    if (!fs.existsSync(file)) continue;
    fs.copyFileSync(file, path.join(into, name));
    saved.files.push(name);
  }
  const manifest = path.join(toolsDir, TOOLS_MANIFEST);
  if (fs.existsSync(manifest)) {
    fs.copyFileSync(manifest, path.join(into, TOOLS_MANIFEST));
    saved.manifest = true;
  }
  return saved;
}

/** Puts the tools snapshotTools saved back, modes included; what wasn't there goes. */
function restoreTools(toolsDir, from, saved) {
  const bin = path.join(toolsDir, "bin");
  if (fs.existsSync(bin)) fs.chmodSync(bin, 0o755);
  for (const name of SANDBOX_BINARIES) {
    const target = path.join(bin, name);
    if (fs.existsSync(target)) fs.rmSync(target, { force: true });
    if (saved.files.includes(name)) {
      fs.copyFileSync(path.join(from, name), target);
      fs.chmodSync(target, 0o555);
    }
  }
  if (fs.existsSync(bin)) {
    if (saved.binExisted) fs.chmodSync(bin, 0o555);
    else fs.rmSync(bin, { recursive: true, force: true });
  }
  const manifest = path.join(toolsDir, TOOLS_MANIFEST);
  if (fs.existsSync(manifest)) {
    fs.chmodSync(manifest, 0o644);
    fs.rmSync(manifest, { force: true });
  }
  if (saved.manifest) {
    fs.copyFileSync(path.join(from, TOOLS_MANIFEST), manifest);
    fs.chmodSync(manifest, 0o444);
  }
}

/**
 * What the Bots' sandbox would use here, the launcher's own tools first (only when they pass their
 * checks, `checkToolsBin`: the sha256, and a recorded bwrap 0.12.0 or newer) else the system's, and
 * whether each works: `trial` (bwrap sandboxes a command, `bwrapTrial`) and `relay` (socat passes
 * bytes, `socatTrial`), each null when it does, else why not. A recorded binary is tried only with
 * the sha256 sandbox-tools.json records. `systemBwrapVersion`: what the system's bwrap says it is.
 */
export function toolsReport(layout, { env = process.env, trials = DEFAULT_TRIALS, versionOf = bwrapVersionText, rootTools = { dir: ROOT_TOOLS_DIR }, systemPath = SYSTEM_TOOLS_PATH, pins, arch } = {}) {
  const paths = controlPaths(layout);
  const bin = sandboxToolsBin(paths);
  const own = checkToolsBin(bin);
  // The AppArmor step's root-owned copies come first on the Bots' PATH (sandbox.mjs botsPath).
  const root = rootTools === null ? { dir: null, problems: [] } : checkRootToolsDir(rootTools.dir, rootTools);
  const system = Object.fromEntries(SANDBOX_BINARIES.map((name) => [name, findOnPath(name, systemPath)]));
  const pick = (name) => (root.dir ? findOnPath(name, root.dir) : null) ?? (own.dir ? findOnPath(name, own.dir) : null) ?? system[name];
  const bwrap = pick("bwrap");
  const socat = pick("socat");
  const trial = bwrap ? trials.bwrap(bwrap, { sha256: recordedSha256(bwrap, "bwrap", own.dir) }) : "no bwrap";
  const relay = socat ? trials.socat(socat, { sha256: recordedSha256(socat, "socat", own.dir) }) : "no socat";
  const systemBwrapVersion = system.bwrap ? versionOf(system.bwrap) : null;
  // Claude Code 2.1.352 and later run a bwrap in a root-owned folder ahead of one in the person's
  // own (sandbox.mjs claudeBwrap): when that is another binary, it is what the Bots' commands run in.
  const claudeRuns = (root.dir ? findOnPath("bwrap", root.dir) : null) ?? system.bwrap;
  const claudeBwrap = claudeRuns && claudeRuns !== bwrap ? claudeRuns : null;
  const claudeTrial = claudeBwrap ? trials.bwrap(claudeBwrap, { sha256: null }) : null;
  // What the Bots' settings refuse to run commands in (sandbox.mjs refusedBwrap), or null.
  const refused = refusedBwrap(claudeRuns ?? bwrap, { toolsBin: own.dir, versionOf, pins: pins ?? rootTools?.pins, arch });
  return { toolsDir: paths.toolsDir, bin, own, root, system, systemBwrapVersion, bwrap, socat, trial, relay, claudeBwrap, claudeTrial, refused, userNamespaces: spawnSync("unshare", ["-Urn", "true"], { timeout: 5000, env }).status === 0 };
}

/**
 * Whether this computer's own bwrap and socat (in root's dirs, `report.system`) both pass their
 * trials, and its bwrap says it is 0.12.0 or newer (one that doesn't say is not taken).
 */
export function systemToolsWork(report, trials = DEFAULT_TRIALS) {
  if (!report.system.bwrap || !report.system.socat) return false;
  if (bwrapBelowFloor(report.systemBwrapVersion) !== false) return false;
  return trials.bwrap(report.system.bwrap, { sha256: null }) === null && trials.socat(report.system.socat, { sha256: null }) === null;
}

/** Whether the launcher's own tools are exactly the prebuilt ones `pin` names (and pass their checks). */
function ownToolsArePinned(report, pin) {
  if (!report.own.dir || !pin) return false;
  return Object.entries(pin.tools).every(([name, entry]) => {
    const file = path.join(report.own.dir, name);
    return fs.existsSync(file) && sha256(file) === entry.sha256;
  });
}

/**
 * The prebuilt-tools decision, for `openbots setup` and `openbots tools install`.
 * Recorded tools come first, because they are first on the Bots' PATH: kept when they work
 * (`keepOwn`; always when they are this release's prebuilt ones), else replaced. Only with no
 * recorded tools at all does the system's pair count, when it works and its bwrap is 0.12.0 or
 * newer. Otherwise the prebuilt tools from `from` (else the package's own copy, `bundled`, else the
 * pin's `url`) are fetched into a scratch
 * dir, checked against the pin and trialled THERE, and only then copied over the recorded ones;
 * a copy that doesn't hash to the pin, or tools that fail their trial in place, put the previous
 * tools back. `force` installs them whatever works. Resolves `{ action, report, manifest?, source?,
 * problem? }`, `action`: `system` | `own` (tools you recorded) | `own-prebuilt` (these prebuilt
 * ones, installed already) | `installed` | `trial-failed` (they don't run here; nothing changed) |
 * `needs-source` (no `from`, no copy in the package and no download host) | `unsupported` (no
 * prebuilt tools for this OS and architecture: they are Linux x64 builds). A source that fails the pin throws, naming the file and both hashes.
 */
export async function ensureSandboxTools(layout, options = {}) {
  const result = await decideSandboxTools(layout, options);
  try {
    // What the app says until a check passes: "ran out of time", never "missing" (sandbox.mjs botsSandboxSupport).
    noteSandboxCheck(controlPaths(layout).toolsDir, result.action === "trial-failed" && ranOutOfTime(result.problem));
  } catch {
    // A note that can't be written costs only those words.
  }
  return result;
}

async function decideSandboxTools(layout, { from = null, force = false, keepOwn = true, arch = process.arch, platform = process.platform, pins = PREBUILT_SANDBOX_TOOLS, bundled = bundledToolsDir({ arch, platform }), trials = DEFAULT_TRIALS, versionOf, fetchImpl, cache, log = () => {}, cwd = process.cwd(), now, tmpdir } = {}) {
  const reportOptions = { trials, pins, arch, ...(versionOf ? { versionOf } : {}) };
  const before = toolsReport(layout, reportOptions);
  // The pins are Linux builds: an Intel Mac is x64 too, but gets the build guide, not "no copy in the package".
  const pin = platform === "linux" ? (pins[arch] ?? null) : null;
  const recorded = before.own.dir !== null || before.own.problems.length > 0;
  // The AppArmor step's copies (root's, pinned) work: they are what the Bots run, nothing to add.
  if (!force && before.root?.dir && before.trial === null && before.relay === null) return { action: "root", report: before };
  if (!force && !recorded && systemToolsWork(before, trials)) return { action: "system", report: before };
  const ownWorks = before.own.dir !== null && before.trial === null && before.relay === null && before.refused?.recorded !== true;
  if (!force && ownWorks && (keepOwn || ownToolsArePinned(before, pin))) return { action: ownToolsArePinned(before, pin) ? "own-prebuilt" : "own", report: before };
  if (!pin) return { action: "unsupported", report: before };
  const where = from ?? bundled ?? pin.url;
  if (!where) return { action: "needs-source", report: before };
  const source = parseToolsSource(where, { cwd });
  const workDir = prebuiltWorkDir(tmpdir);
  const toolsDir = controlPaths(layout).toolsDir;
  try {
    const { files, manifest: build } = await fetchPrebuiltTools(source, { pin, workDir, ...(fetchImpl ? { fetchImpl } : {}), ...(cache ? { cache } : {}), log });
    // Tried where they were downloaded, before anything that works is overwritten.
    const trialProblem = trials.bwrap(files.bwrap, { sha256: pin.tools.bwrap.sha256 });
    const relayProblem = trials.socat(files.socat, { sha256: pin.tools.socat.sha256 });
    if (trialProblem || relayProblem) {
      return { action: "trial-failed", report: before, problem: [trialProblem && `bwrap: ${trialProblem}`, relayProblem && `socat: ${relayProblem}`].filter(Boolean).join("; ") };
    }
    const backup = path.join(workDir, "previous");
    const saved = snapshotTools(toolsDir, backup);
    let manifest;
    try {
      manifest = recordTools(toolsDir, files, { ...(now ? { now } : {}), origin: prebuiltOrigin(source, pin, build) });
    } catch (error) {
      restoreTools(toolsDir, backup, saved);
      throw error;
    }
    const after = toolsReport(layout, reportOptions);
    if (after.own.dir === null || after.trial || after.relay) {
      restoreTools(toolsDir, backup, saved);
      return { action: "trial-failed", report: toolsReport(layout, reportOptions), problem: after.own.problems.join("; ") || [after.trial, after.relay].filter(Boolean).join("; ") };
    }
    return { action: "installed", report: after, manifest, source };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

/**
 * The one step with sudo (sandbox.mjs sandboxFix) for what `report` says is wrong, or null: `problem`
 * is a bwrap trial's failure (null: it passed), `report.refused` a bwrap the Bots' commands may not run in.
 */
function sudoStep(layout, { problem = null, refused = null }, { restricted = appArmorRestrictsUserns() } = {}) {
  const missing = [...(problem === null ? [] : [`bwrap (fails the sandbox trial: ${problem})`]), ...(refused === null ? [] : [oldClaudeBwrapProblem(refused.file, refused.version)])];
  return sandboxFix({ available: false, missing, refusedBwrap: refused }, { restricted, rootTools: checkRootToolsDir(), script: appArmorScriptPath(controlPaths(layout)) });
}

/** The step in a line: why, the command, what it does and its undo. */
const stepLine = (fix, then = "") =>
  `${fix.why}. Run this once yourself (OpenBots never runs sudo): \`${fix.command}\`${then}. ${fix.id === "root-copy" ? "It puts OpenBots' own pinned copy ahead of it and changes nothing else" : "It lets only OpenBots' own pinned sandbox tool through"}; undo: \`${fix.undo}\``;

/** The report's lines, as `status`, `record` and `install` print them. */
function sayReport(report, say) {
  const rootWords = appArmorRestrictsUserns() ? "AppArmor step's tools" : "root-owned tools";
  if (report.root?.dir) say(`${rootWords} ${report.root.dir}: usable (root's, this release's pinned sha256), first on the Bots' PATH`);
  else if (report.root?.problems.length > 0) say(`${rootWords} ${ROOT_TOOLS_DIR}: NOT usable: ${report.root.problems.join("; ")}`);
  say(`tools dir ${report.bin}: ${report.own.dir ? "usable (sha256 as recorded)" : report.own.problems.length > 0 ? `NOT usable: ${report.own.problems.join("; ")}` : "none (the system's tools are used)"}`);
  say(`system tools: bwrap ${report.system.bwrap ? `${report.system.bwrap}${report.systemBwrapVersion ? ` (${report.systemBwrapVersion})` : ""}` : "missing"}, socat ${report.system.socat ?? "missing"}`);
  say(`unprivileged user namespaces (unshare -Urn true): ${report.userNamespaces ? "yes" : "no"}`);
  say(`sandbox trial with ${report.bwrap ?? "no bwrap"}: ${report.trial ? `FAILS: ${report.trial}` : "works (a command ran in pid, mnt, net and user namespaces of its own, seen from the host; a hidden path stayed hidden; the read-only root refused a write)"}`);
  if (report.claudeBwrap) say(`Claude Code runs ${report.claudeBwrap} ahead of it; its sandbox trial: ${report.claudeTrial ? `FAILS: ${report.claudeTrial}` : "works"}`);
  say(`relay trial with ${report.socat ?? "no socat"}: ${report.relay ? `FAILS: ${report.relay}` : "works (bytes passed through a Unix socket relay)"}`);
  if (report.own.outdated) say(`${BWRAP_FLAW_MESSAGE}: the recorded bwrap is older than ${FLOOR} (CVE-2026-87766), so OpenBots leaves it off the Bots' PATH${report.bwrap === null ? "; there is no other bubblewrap here, so Bots can't start" : ""}`);
  // Claude Code runs this one for the Bots' commands (a root-owned bwrap goes ahead of OpenBots' own build): their settings deny the shell.
  if (report.refused) say(`Bots can't run commands: ${report.refused.recorded ? UNREAD_BWRAP_MESSAGE : oldClaudeBwrap({ missing: [oldClaudeBwrapProblem(report.refused.file, report.refused.version)] })}`);
}

/** `record` and `install`: exit 1 unless the recorded tools are usable and pass, and say what's next. */
function sayRecorded(report, say, again) {
  if (report.own.dir === null || report.trial || report.relay) process.exitCode = 1;
  if (report.own.outdated) say(`recorded, but OpenBots doesn't use a bwrap older than ${FLOOR}: \`openbots tools install\` (OpenBots' prebuilt bubblewrap), or build ${FLOOR} or newer and record it`);
  else if (report.own.dir && (report.trial || report.relay)) {
    say(`recorded, but Bots can't run commands in a sandbox that fails its trial: ${again}`);
  } else if (report.own.dir) say("OpenBots puts this dir first on the Bots' PATH by itself: within 30 seconds if it is running (no restart needed), else at the next `openbots start`");
}

const NO_SOURCE =
  "this copy of OpenBots doesn't carry its prebuilt sandbox tools: pass --from <dir | file:// URL | https:// URL> (a directory scripts/sandbox-tools/build.mjs wrote, or a copy of one; docs/guide/sandbox-without-root.md)";
/** No pinned build for this computer: the build guide is the way. */
export const UNSUPPORTED = (arch = process.arch, platform = process.platform) =>
  `OpenBots' prebuilt sandbox tools are for Linux x64 only, and this computer is ${platform} ${arch}: build bubblewrap and socat once (docs/guide/sandbox-without-root.md), then \`openbots tools record --bwrap <file> --socat <file>\``;

async function toolsInstall(values, layout, { say, die, trials, fetchImpl, pins, versionOf, tmpdir, bundled, platform, browser }) {
  let result;
  try {
    result = await ensureSandboxTools(layout, { from: values.from ?? null, force: values.force === true, keepOwn: false, ...(trials ? { trials } : {}), ...(versionOf ? { versionOf } : {}), ...(tmpdir ? { tmpdir } : {}), ...(fetchImpl ? { fetchImpl } : {}), ...(pins ? { pins } : {}), ...(bundled !== undefined ? { bundled } : {}), ...(platform ? { platform } : {}), log: say });
  } catch (error) {
    die(`could not install the prebuilt tools: ${error.message}`, wordOf(error, "TOOLS_MISSING"));
    return;
  }
  const { action, report } = result;
  if (action === "root") {
    say(`OpenBots' sandbox tools in ${report.root.dir} (from the ${appArmorRestrictsUserns() ? "AppArmor step" : "step with sudo"}) pass their trials: the Bots use those, so nothing was installed`);
  } else if (action === "system") {
    say(`this computer's own tools work (bwrap ${report.system.bwrap}, socat ${report.system.socat}) and no tools are recorded: the Bots use those, so nothing was installed (--force installs OpenBots' prebuilt ones anyway)`);
  } else if (action === "own-prebuilt") {
    say(`OpenBots' prebuilt tools are installed already (${report.bin}) and pass their trials`);
  } else if (action === "unsupported") {
    // The browser doesn't need these tools to download: get it before saying what's missing.
    if (browser) await browser(controlPaths(layout), { say });
    die(UNSUPPORTED(), "TOOLS_MISSING");
    return;
  } else if (action === "needs-source") {
    if (browser) await browser(controlPaths(layout), { say });
    die(NO_SOURCE, "TOOLS_MISSING");
    return;
  } else if (action === "trial-failed") {
    say(`OpenBots' prebuilt tools fail their trial on this computer, so nothing changed: ${result.problem}`);
    const fix = sudoStep(layout, { problem: result.problem });
    if (fix) say(stepLine(fix));
    process.exitCode = 1;
  } else {
    for (const [name, entry] of Object.entries(result.manifest.bin)) say(`${name}: ${entry.version ?? "version unknown"}, sha256 ${entry.sha256} (this release's pin)`);
    say(`from ${result.source.label}; wrote ${path.join(controlPaths(layout).toolsDir, TOOLS_MANIFEST)}`);
  }
  sayReport(report, say);
  // Installed or not, Claude Code would still run the computer's own one ahead of them.
  const step = action !== "trial-failed" && report.refused ? sudoStep(layout, { refused: report.refused }) : null;
  if (step) say(stepLine(step, ", then `openbots setup`"));
  if (action === "installed") sayRecorded(report, say, "this computer can't run them (see the trial above); build them by hand instead (docs/guide/sandbox-without-root.md)");
  // The browser a Bot's computer runs (computer/browserInstall.mjs), when the caller asks for it (the CLI does).
  if (browser) await browser(controlPaths(layout), { say });
}

/**
 * `openbots tools <sub>`; `install` returns a promise (it may download), the others finish
 * synchronously. `host` (tests): `{ systemPath, rootTools }` for toolsReport and `restricted` for sudoStep.
 */
export function toolsCommand(sub, values, layout, { say, die, trials, fetchImpl, pins, versionOf, tmpdir, bundled, platform = process.platform, macTrial, browser = null, host = {} } = {}) {
  // A typo is refused on every platform, before the Mac's answer for the three real ones.
  if (!["status", "install", "record"].includes(sub)) {
    die(`unknown tools command ${JSON.stringify(sub)}: tools status | tools install [--from <dir | URL>] [--force] | tools record --bwrap <file> --socat <file>`, "USAGE");
    return undefined;
  }
  if (platform === "darwin") {
    // Nothing to install or record on a Mac: Claude Code runs Bots' commands in Seatbelt (sandbox.mjs seatbeltTrial).
    const support = botsSandboxSupport(controlPaths(layout), { platform, ...(macTrial ? { macTrial } : {}) });
    say(support.available ? "macOS's own sandbox (Seatbelt) passed its trial: Bots need no other sandbox tools on a Mac" : `macOS's own sandbox fails its trial: ${support.missing.join(", ")}`);
    if (!support.available) process.exitCode = 1;
    return undefined;
  }
  if (sub === "install") return toolsInstall(values, layout, { say, die, trials, fetchImpl, pins, versionOf, tmpdir, bundled, platform, browser });
  const paths = controlPaths(layout);
  if (sub === "record") {
    const sources = Object.fromEntries(SANDBOX_BINARIES.filter((name) => typeof values[name] === "string").map((name) => [name, path.resolve(values[name])]));
    if (Object.keys(sources).length === 0) die("tools record needs --bwrap <file> and/or --socat <file> (the binaries you built or extracted)", "USAGE");
    let manifest;
    try {
      manifest = recordTools(paths.toolsDir, sources);
    } catch (error) {
      die(`could not record the tools: ${error.message}`, wordOf(error, "TOOLS_MISSING"));
    }
    for (const [name, entry] of Object.entries(manifest.bin)) say(`${name}: ${entry.version ?? "version unknown"}, sha256 ${entry.sha256}`);
    say(`wrote ${path.join(paths.toolsDir, TOOLS_MANIFEST)}`);
  }
  const { restricted, ...where } = host;
  const report = toolsReport(layout, { ...(trials ? { trials } : {}), ...(versionOf ? { versionOf } : {}), ...where });
  sayReport(report, say);
  if (sub === "record") sayRecorded(report, say, "build or extract that tool again (docs/guide/sandbox-without-root.md) and record it again");
  else {
    // status: a sandbox that fails its trial, or that the Bots' commands may not run in, is a failure a script can see
    if (report.trial || report.relay || report.own.outdated || report.refused) process.exitCode = 1;
    const fix = report.trial || report.refused ? sudoStep(layout, { problem: report.trial, refused: report.refused }, restricted === undefined ? {} : { restricted }) : null;
    if (fix) say(stepLine(fix, ", then `openbots setup`"));
    else if (report.own.dir === null && (report.trial || report.relay)) {
      say("no working sandbox tools here: `openbots tools install` installs OpenBots' prebuilt ones (the copy this release carries, checked against its sha256; `--from <dir>` for another copy), or build them by hand and `openbots tools record` them (docs/guide/sandbox-without-root.md)");
    }
  }
}
