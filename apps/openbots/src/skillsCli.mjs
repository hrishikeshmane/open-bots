// `openbots skills install --to <dir> [--dry-run] [--force]` (research 28 §5 items 7–8, §6): the
// `openbots` skill pack (src/skills/openbots/<skill>/SKILL.md, in the checkout and the package alike)
// copied into an agent's skills folder (`~/.claude/skills`, `~/.agents/skills`), after T3 Tots'
// installer:
//   - every file is checked against src/skills/openbots/manifest.json (sha256 per file, written by
//     `npm run pack`) first: no manifest, a bad one or a file that
//     differs installs nothing (BAD_MANIFEST, HASH_MISMATCH);
//   - a file the person edited since OpenBots installed it is kept (`<to>/.openbots-skills.json`
//     records what was installed), unless --force, which backs it up first to a dated folder in
//     the state dir (never inside --to, where an agent would load it as a skill);
//   - each file names the systems it is for (`targets`, after T3 Tots' per-OS manifest; default
//     PACK_TARGETS, or the pack's targets.json); a file not for this one is skipped;
//   - --dry-run says what it would do and writes nothing.
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { APP_DIR } from "./paths.mjs";
import { writeWhole } from "./pidFile.mjs";
import { StatusError } from "./statusWords.mjs";

export const SKILLS_DIR = path.join(APP_DIR, "src", "skills", "openbots");
export const MANIFEST = "manifest.json";
/** What an install records in the target folder: the files it wrote and their sha256. */
export const RECORD = ".openbots-skills.json";
const MAX_FILE = 256 * 1024;
/** The systems the pack is for (where the launcher runs); targets.json narrows a file to fewer. */
export const PACK_TARGETS = Object.freeze(["linux", "darwin"]);
const KNOWN_TARGETS = new Set(["linux", "darwin", "win32"]);
/** `{ "<skill>/<file>": ["linux", …] }`, beside the skill folders: a file for fewer systems. */
export const TARGETS_FILE = "targets.json";

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const SAFE_PATH = /^[a-z0-9][a-z0-9-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/u;

/** The pack's files (`<skill>/<file>`), sorted: every file under each skill folder. */
export function packFiles(dir = SKILLS_DIR) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((skill) => fs.readdirSync(path.join(dir, skill.name), { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => `${skill.name}/${entry.name}`))
    .toSorted();
}

/** The manifest the pack's files make now (`npm run pack` writes it). */
export function buildSkillsManifest(dir = SKILLS_DIR, { version }) {
  const narrowed = fs.existsSync(path.join(dir, TARGETS_FILE)) ? JSON.parse(fs.readFileSync(path.join(dir, TARGETS_FILE), "utf8")) : {};
  return { version, files: packFiles(dir).map((file) => ({ path: file, sha256: sha256(fs.readFileSync(path.join(dir, file))), targets: narrowed[file] ?? [...PACK_TARGETS] })) };
}

export function writeSkillsManifest(dir = SKILLS_DIR, { version }) {
  const manifest = buildSkillsManifest(dir, { version });
  writeWhole(path.join(dir, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o644 });
  return manifest;
}

/** The manifest, checked: every entry a plain `<skill>/<file>` with a sha256. Throws BAD_MANIFEST. */
export function readSkillsManifest(dir = SKILLS_DIR) {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), "utf8"));
  } catch (error) {
    throw new StatusError("BAD_MANIFEST", error?.code === "ENOENT" ? `no ${MANIFEST} in ${dir}: nothing was installed` : `${path.join(dir, MANIFEST)} isn't valid JSON: nothing was installed`);
  }
  const files = Array.isArray(manifest?.files) ? manifest.files : null;
  const targetsOk = (targets) => Array.isArray(targets) && targets.length > 0 && targets.every((target) => KNOWN_TARGETS.has(target));
  if (files === null || files.length === 0 || files.some((entry) => typeof entry?.path !== "string" || !SAFE_PATH.test(entry.path) || !/^[0-9a-f]{64}$/u.test(String(entry.sha256)) || !targetsOk(entry.targets))) {
    throw new StatusError("BAD_MANIFEST", `${path.join(dir, MANIFEST)} lists no files, or one that isn't <skill>/<file> with a sha256 and the systems it is for: nothing was installed`);
  }
  return manifest;
}

const readRecord = (to) => {
  try {
    const record = JSON.parse(fs.readFileSync(path.join(to, RECORD), "utf8"));
    return record !== null && typeof record === "object" && record.files !== null && typeof record.files === "object" ? record : { files: {} };
  } catch {
    return { files: {} };
  }
};

/**
 * What an install would do, file by file: `add` (new), `same` (already this version), `update`
 * (an older one OpenBots installed and nobody edited), `keep` (edited since: left alone) or
 * `replace` (edited, and --force: backed up, then replaced), `skip` (not for this system) or
 * `link` (its skill folder is a link: left alone).
 * Throws HASH_MISMATCH or BAD_MANIFEST.
 */
export function planSkillsInstall({ source = SKILLS_DIR, to, force = false, platform = process.platform }) {
  const manifest = readSkillsManifest(source);
  const bytes = new Map();
  // Every file is checked, the ones for other systems too: one bad byte installs nothing.
  for (const entry of manifest.files) {
    const file = path.join(source, entry.path);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > MAX_FILE) throw new StatusError("HASH_MISMATCH", `${entry.path} is missing from the pack: nothing was installed`);
    const content = fs.readFileSync(file);
    if (sha256(content) !== entry.sha256) throw new StatusError("HASH_MISMATCH", `${entry.path} isn't the file the manifest names: nothing was installed`);
    bytes.set(entry.path, content);
  }
  const record = readRecord(to);
  const plan = manifest.files.map((entry) => {
    if (!entry.targets.includes(platform)) return { path: entry.path, action: "skip" };
    // A linked skill folder (or --to's own entry a link): never written through, --force or not.
    if (fs.lstatSync(path.join(to, path.dirname(entry.path)), { throwIfNoEntry: false })?.isSymbolicLink()) return { path: entry.path, action: "link" };
    const target = path.join(to, entry.path);
    const stat = fs.lstatSync(target, { throwIfNoEntry: false });
    if (!stat) return { path: entry.path, action: "add" };
    const current = stat.isFile() ? sha256(fs.readFileSync(target)) : null;
    if (current === entry.sha256) return { path: entry.path, action: "same" };
    if (current !== null && record.files[entry.path] === current) return { path: entry.path, action: "update" };
    return { path: entry.path, action: force ? "replace" : "keep" };
  });
  return { manifest, plan, bytes };
}

const stamp = (now) => new Date(now).toISOString().replace(/[:.]/gu, "-");

/** Runs the plan (unless `dryRun`): `{ plan, backup }`. Backups go under `backupRoot/<time>/`. */
export function installSkills({ source = SKILLS_DIR, to, force = false, dryRun = false, backupRoot, now = Date.now(), platform = process.platform }) {
  const target = path.resolve(to);
  const { manifest, plan, bytes } = planSkillsInstall({ source, to: target, force, platform });
  if (dryRun) return { plan, backup: null };
  const backup = plan.some((step) => step.action === "replace") ? path.join(backupRoot, stamp(now)) : null;
  const record = readRecord(target);
  for (const step of plan) {
    if (step.action === "same" || step.action === "keep" || step.action === "skip" || step.action === "link") continue;
    const file = path.join(target, step.path);
    if (step.action === "replace") {
      fs.mkdirSync(path.dirname(path.join(backup, step.path)), { recursive: true, mode: 0o700 });
      fs.cpSync(file, path.join(backup, step.path), { recursive: true });
      fs.rmSync(file, { recursive: true, force: true });
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeWhole(file, bytes.get(step.path), { mode: 0o644 });
  }
  const files = { ...record.files };
  for (const step of plan) if (["add", "same", "update", "replace"].includes(step.action)) files[step.path] = manifest.files.find((entry) => entry.path === step.path).sha256;
  fs.mkdirSync(target, { recursive: true });
  writeWhole(path.join(target, RECORD), `${JSON.stringify({ version: manifest.version, files }, null, 2)}\n`, { mode: 0o644 });
  return { plan, backup };
}

const WORDS = { link: "left alone (its folder is a link; OpenBots never writes through one)", skip: "skipped (not for this computer's system)", add: "added", same: "unchanged", update: "updated", keep: "kept (you edited it; --force replaces it after a backup)", replace: "replaced (yours is backed up)" };

/** `openbots skills install --to <dir> [--dry-run] [--force]`. */
export function skillsCommand(sub, values, { say, die, backupRoot }) {
  if (sub !== "install") die(`skills takes install --to <dir> [--dry-run] [--force], not ${JSON.stringify(sub ?? "")}`, "USAGE");
  if (!values.to) die("skills install needs --to <your agent's skills folder> (e.g. ~/.claude/skills or ~/.agents/skills)", "USAGE");
  let result;
  try {
    result = installSkills({ to: values.to, force: values.force === true, dryRun: values["dry-run"] === true, backupRoot });
  } catch (error) {
    die(error.message, error.word ?? "BAD_MANIFEST");
  }
  for (const step of result.plan) say(`${values["dry-run"] ? "(dry run) " : ""}${WORDS[step.action]}: ${step.path}`);
  if (result.backup) say(`your edited files are backed up in ${result.backup}`);
  if (values["dry-run"]) say("nothing was written (--dry-run)");
}
