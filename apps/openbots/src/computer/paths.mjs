// Where each Bot's computer lives: `<state>/computer/<botId>/` (docs/hld/computer-use.md "Data
// model"). Never inside the Bot folder: cookies there would be plaintext to the Bot's own shell,
// `Preferences` could be planted, and the folder is exported. Every Bot session is denied the
// whole `<state>/computer/` (botsSettings, codexBotsConfig).
import * as fs from "node:fs";
import * as path from "node:path";

/** A Bot id as the computer takes it (CONTRACT: the BotState botId, the folder slug). */
export const COMPUTER_BOT_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;

const PRIVATE_DIR = 0o700;

/** `<state>/computer`: every Bot's computer dir. `<state>` is the launcher state root (`paths.root`). */
export function computerRoot(paths) {
  if (typeof paths?.root !== "string" || paths.root === "") throw new Error("internal: computerRoot needs the launcher's state root (paths.root)");
  return path.join(path.resolve(paths.root), "computer");
}

/** Throws unless `botId` is a Bot id the computer takes. */
export function assertComputerBotId(botId) {
  if (typeof botId !== "string" || !COMPUTER_BOT_ID.test(botId)) throw new Error(`not a Bot id: ${JSON.stringify(botId)}`);
  return botId;
}

/**
 * One Bot's computer files (CONTRACT "Paths"). `profile/`, `home/`, `tmp/` and `downloads/` are the
 * only dirs the box can write; `shots/` holds the screenshots the chat shows; `host.sock` is the MCP server's way
 * in, `proxy.sock` the box's only way out. The rest are the host's own: the run lock, the audit,
 * the proxy's log, and the generated box wrapper with its synthesized passwd and group.
 */
export function computerPaths(paths, botId) {
  assertComputerBotId(botId);
  const dir = path.join(computerRoot(paths), botId);
  return {
    botId,
    dir,
    profile: path.join(dir, "profile"),
    home: path.join(dir, "home"),
    tmp: path.join(dir, "tmp"),
    shots: path.join(dir, "shots"),
    /** The quarantine (0700): what pages downloaded, each file named by its download id, 0600. The box writes here. */
    downloads: path.join(dir, "downloads"),
    /** What each download is: `[{ id, name, url, site, size, state, at, note? }]` (0600). */
    downloadsJson: path.join(dir, "downloads.json"),
    sock: path.join(dir, "host.sock"),
    runJson: path.join(dir, "run.json"),
    audit: path.join(dir, "audit.jsonl"),
    proxySock: path.join(dir, "proxy.sock"),
    proxyLog: path.join(dir, "proxy.jsonl"),
    /** The sites with cookies when the browser last ran (the profile's cookies, read through the browser). */
    signedIn: path.join(dir, "signed-in.json"),
    wrapper: path.join(dir, "browser-in-box"),
    passwd: path.join(dir, "passwd"),
    group: path.join(dir, "group"),
  };
}

/** mkdir 0700 (and chmod 0700 when it was there already), refusing a symlink in its place. */
export function privateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: PRIVATE_DIR });
  const st = fs.lstatSync(dir);
  if (!st.isDirectory()) throw new Error(`${dir} is not a directory`);
  if ((st.mode & 0o777) !== PRIVATE_DIR) fs.chmodSync(dir, PRIVATE_DIR);
  return dir;
}

/** The computer root and the Bot's dirs, each 0700. Returns `computerPaths(paths, botId)`. */
export function ensureComputerDirs(paths, botId) {
  const cp = computerPaths(paths, botId);
  privateDir(computerRoot(paths));
  for (const dir of [cp.dir, cp.profile, cp.home, cp.tmp, cp.shots, cp.downloads]) privateDir(dir);
  return cp;
}
