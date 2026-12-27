// The Codex Bots' sign-in is the person's own: `auth.json` in the Bots' CODEX_HOME is a symbolic link
// to the one their Codex keeps (config.mjs codexSignInDir). Codex follows it, and a token refresh is
// written through it, so there is one login whoever refreshes it (measured on 0.166.0 and 0.180.0;
// the offline suite's l1 checks it on the installed Codex). Never a copy, nor a hard link: ChatGPT's
// refresh tokens work once, so two files are two logins that end each other.
//
// OpenBots looks at the file (lstat, stat), never into it. What it makes and removes is the link.
//   - The Bots' own sign-in (a file there, from `CODEX_HOME=<state>/codex-bots codex login`), or a link
//     somebody else made: used as it is, never replaced.
//   - Only while the Bots' commands can't read the whole FOLDER the file is really in. A deny on the
//     file alone isn't enough: Codex may replace the file, and a command already running then reads the new one.
//   - The link goes when the person signs out, so the Bots' own `codex login` never writes through it.
//   - `codex login` or `logout` with the Bots' CODEX_HOME revokes the login the link names: while it is
//     shared, the command to show is the person's own (codexLogin).
import * as fs from "node:fs";
import * as path from "node:path";

import { canonicalPath } from "../paths.mjs";

const AUTH_FILE = "auth.json";
const within = (child, parent) => child === parent || child.startsWith(`${parent}${path.sep}`);
const botsFile = (paths) => path.join(paths.codexBotsDir, AUTH_FILE);
const ownersFile = (paths) => (typeof paths.codexSignInDir === "string" ? path.join(paths.codexSignInDir, AUTH_FILE) : null);

const isFile = (file) => {
  try {
    return file !== null && fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

/** What is at `file` itself: "none", "link" (and where `to`) or "file". */
function entryAt(file) {
  try {
    return fs.lstatSync(file).isSymbolicLink() ? { kind: "link", to: fs.readlinkSync(file) } : { kind: "file" };
  } catch {
    return { kind: "none" };
  }
}

/**
 * Makes, keeps or removes the link: after the config.toml with `denied` (codexReadDenies' entries) is
 * written, never before. `linked`: where the last ensure's link pointed (another `$CODEX_HOME` since).
 * Returns where it points now, or null, and why a sign-in that is there isn't used. Never throws.
 */
export function shareCodexSignIn(paths, { denied, linked = null }) {
  const at = botsFile(paths);
  const owners = ownersFile(paths);
  const now = entryAt(at);
  if (now.kind === "file" || (now.kind === "link" && now.to !== owners && now.to !== linked)) return { linked: null, problem: null };
  const there = isFile(owners);
  const open = there ? [path.dirname(owners), path.dirname(canonicalPath(owners))].map(canonicalPath).find((dir) => !denied.some((entry) => within(dir, entry))) : undefined;
  const use = there && open === undefined;
  try {
    if (now.kind === "link" && (!use || now.to !== owners)) fs.unlinkSync(at);
    if (use && (now.kind === "none" || now.to !== owners)) fs.symlinkSync(owners, at);
  } catch (error) {
    return { linked: null, problem: `your own Codex sign-in could not be shared with the Bots: ${error.message}` };
  }
  return { linked: use ? owners : null, problem: open === undefined ? null : `your own Codex sign-in isn't used for Bots: their commands could read ${open}, the folder it is in. Sign the Bots in on their own instead` };
}

/** Whether the Bots run on the person's own sign-in now: the link is there, and so is what it names. */
export function codexSignInShared(paths) {
  const now = entryAt(botsFile(paths));
  return now.kind === "link" && now.to === ownersFile(paths) && isFile(now.to);
}

/** The Bots have a sign-in, their own or the person's (is the file there; whether it is accepted is Codex's to say). */
export const codexSignInPresent = (paths) => isFile(botsFile(paths));

/** Where `codex login` signs the Bots in: the person's own CODEX_HOME while theirs is shared, else the Bots'. `command`: what to type. */
export function codexLogin(paths, { home = paths.homes?.[0] } = {}) {
  if (!codexSignInShared(paths)) return { shared: false, codexHome: paths.codexBotsDir, command: `CODEX_HOME=${paths.codexBotsDir} codex login` };
  const usual = typeof home === "string" && path.resolve(paths.codexSignInDir) === path.join(path.resolve(home), ".codex");
  return { shared: true, codexHome: paths.codexSignInDir, command: usual ? "codex login" : `CODEX_HOME=${paths.codexSignInDir} codex login` };
}

/** Changes when the person signs in or out of their Codex, or the Bots' own sign-in comes or goes: time for an ensure (providerPickup.mjs). */
export function codexSignInMark(paths) {
  const owners = ownersFile(paths);
  return `${isFile(owners) ? canonicalPath(owners) : ""}\0${entryAt(botsFile(paths)).kind === "file"}`;
}
