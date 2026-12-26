// Each Bot and group chat folder's own `.claude/settings.json` keeps that Bot out of the other Bots' shell
// homes, temp files, task outputs and chats by name (botFolderSettings.mjs). A Bot can't write there; a
// person or another program can. So the launcher's look (providerPickup.mjs) asks here each time:
//   wrong   a file that is gone, can't be used, or lacks a rule of ours: the ensure writes it again, and
//           an open chat takes it up in 2 to 3 s (measured, Claude Code 2.1.335 and 2.1.352);
//   moved   the `.claude` folder itself was moved, deleted or replaced: an open chat goes on watching the
//           one that went and never sees another file there (measured: also when the same folder is back
//           after 50 ms). Only a new start helps, so the open chats are ended (`endChats`) and the next
//           message starts one with the rules.
// A look compares inode, change time and size with the ensure's record and reads only what differs.
//
// A folder that was moved and put back is the same folder with its content. Two things tell it: a watch on
// the folder says so at once; and its change time is then later than its modify time, until something is
// made in it, which each command of a Bot does. So where the watch can't be trusted (no watches left, a
// network disk, another system), those folders are looked at every UNWATCHED_EVERY_MS, not only by the
// look; a move and a command between two of those is not seen.
import * as fs from "node:fs";
import * as path from "node:path";

import { folderFilesPath, readFolderChanges, readFolderFiles, writeFolderChanges } from "./botFolderRecord.mjs";
import { fileVersionOf, folderRulesCheck } from "./botFolderSettings.mjs";
import { botFolderScan } from "./bots.mjs";
import { settingsSettled } from "./botsSettings.mjs";
import { takeFresh } from "./freshFolders.mjs";
import { roomSeatFolders } from "./roomSeats.mjs";

export const UNWATCHED_EVERY_MS = 2_000;
/**
 * A look asked for between two of the launcher's own comes this long after the event (a move and back is
 * two), and this long after the one before, or GAP_FACTOR times what that one's ensure took: a program that
 * changes a file all the time keeps the ensure busy a sixth of the time at most.
 */
const EVENT_WAIT_MS = 100;
const EVENT_GAP_MS = 2_000;
const GAP_FACTOR = 5;
/** After an ensure that failed (another process holds the settings, say), nothing is asked for this long; the launcher's own look comes anyway. */
const FAILED_GAP_MS = 30_000;
/** The looks hold the launcher's thread at most this long at a time. */
const SLICE_MS = 2;
/** A file an ensure couldn't put right is tried again when it changes, else after this long. */
export const RETRY_MS = 5 * 60_000;
/** How often moves end the open chats, for one folder and in all, in an hour. Past it a program is at work: said, not repeated. */
export const ENDS_PER_FOLDER = 3;
export const ENDS_IN_ALL = 10;
const HOUR_MS = 60 * 60_000;
/** Disks whose changes the system reports whoever makes them (statfs types: ext, xfs, btrfs, tmpfs, overlay, zfs, f2fs, bcachefs). */
const REPORTING_DISKS = new Set([0xef53, 0x58465342, 0x9123683e, 0x01021994, 0x794c7630, 0x2fc12fc1, 0xf2f52010, 0xca451a4e]);

const statOf = (file) => {
  try {
    return fs.lstatSync(file, { bigint: true });
  } catch {
    return null;
  }
};
/** One folder as it is now. `id` names the `.claude` folder (null: none); `loose`: its change time when it was changed with nothing made in it. */
function seenNow(folder) {
  const dir = statOf(path.join(folder, ".claude"));
  const file = dir?.isDirectory() ? statOf(path.join(folder, ".claude", "settings.json")) : null;
  return {
    id: dir === null ? null : `${dir.ino}:${dir.birthtimeNs}:${dir.isDirectory()}`,
    loose: dir !== null && dir.ctimeNs !== dir.mtimeNs ? dir.ctimeNs : null,
    version: file === null ? "" : file.isFile() ? fileVersionOf(file) : `other:${fileVersionOf(file)}`,
    link: file?.isSymbolicLink() === true,
  };
}
const keyOf = (seen) => `${seen.id}|${seen.version}|${seen.env ?? ""}`;
const breathe = () => new Promise((resolve) => setImmediate(resolve));

/** Whether the system says when a folder there changes. Only where that was measured: Linux, on a disk of this computer. */
export function changesAreReported(dir, { platform = process.platform, statfs = fs.statfsSync } = {}) {
  try {
    return platform === "linux" && REPORTING_DISKS.has(Number(statfs(dir).type));
  } catch {
    return false;
  }
}

/**
 * `look({ ensure, endChats })`: one look, and what it found put right. `endChats()` has the next ensure take a
 * new id for the Bots' settings, which ends the chats open before it. `onChange()` is called when something
 * changed between two looks. `watch`, `reported`, `now`: tests.
 */
export function createBotFolderWatch({ paths, onChange = () => {}, log = () => {}, now = Date.now, watch = fs.watch, reported = changesAreReported, everyMs = UNWATCHED_EVERY_MS }) {
  /** Folder -> what the last look saw there; one that is gone stays, so that it is known when it is back. */
  const known = new Map();
  /** Folder -> its open watch, and the folders an event named since the last look. */
  const watches = new Map();
  const told = new Set();
  /** Folder -> the version of a file another hand wrote that holds our rules; and what an ensure left wrong. */
  const good = new Map();
  const tried = new Map();
  let record = { version: null, value: null };
  /** Links the ensure moved away: those before this start had no chat open; each later one counts once. */
  const started = now();
  const relinks = new Map();
  let timer = null;
  let eventTimer = null;
  /** No look is asked for before this (performance.now). */
  let notBefore = 0;
  /** Something changed since the last look began. */
  let dirty = false;
  let saidUnwatched = false;
  let stopped = false;

  const folders = () => [...botFolderScan(paths).folders, ...roomSeatFolders(paths)];
  const readRecord = () => {
    const stat = statOf(folderFilesPath(paths));
    const version = stat === null ? "" : fileVersionOf(stat);
    if (version !== record.version) record = { version, value: readFolderFiles(paths) };
    return record.value;
  };
  /** Asks for a look. One under way may be past the folder that changed: then another follows it. */
  const soon = () => {
    dirty = true;
    if (stopped || eventTimer !== null) return;
    eventTimer = setTimeout(async () => {
      notBefore = Math.max(notBefore, performance.now() + EVENT_GAP_MS);
      await onChange();
      eventTimer = null;
      if (dirty) soon();
    }, Math.max(EVENT_WAIT_MS, notBefore - performance.now()));
    eventTimer.unref?.();
  };
  const unwatch = (folder) => {
    watches.get(folder)?.close();
    watches.delete(folder);
  };
  /** Watches `folder`'s `.claude`; true when it wasn't watched: then it is looked at once more, so that a change between the two is seen. */
  const follow = (folder, id) => {
    if (watches.has(folder) || id === null || !id.endsWith(":true")) return false;
    try {
      const open = watch(path.join(folder, ".claude"), { persistent: false }, (_event, name) => {
        // The folder's own change comes by its own name (or none). A Bot's commands make other names in it all the time.
        if (name === null || name === ".claude") told.add(folder);
        else if (name !== "settings.json") return;
        soon();
      });
      open.on("error", () => unwatch(folder));
      watches.set(folder, open);
      return true;
    } catch {
      return false; // none left, say: looked at instead
    }
  };

  /** `{ moved, wrong }` among `list`, folders by name; changes nothing but what is known of folders seen for the first time. */
  const compare = async (list) => {
    const found = { moved: [], wrong: [] };
    const holds = folderRulesCheck(paths);
    const last = readRecord();
    let since = performance.now();
    for (const folder of list) {
      if (performance.now() - since > SLICE_MS) {
        await breathe();
        since = performance.now();
      }
      if (takeFresh(folder)) {
        known.delete(folder);
        told.delete(folder);
        unwatch(folder);
      }
      let seen = seenNow(folder);
      if (follow(folder, seen.id)) seen = seenNow(folder);
      const before = known.get(folder);
      if (before === undefined) {
        // One without a `.claude` is still being made: no chat ever ran in it, and it is known once it has one.
        if (seen.id !== null) known.set(folder, seen);
      } else if (before.id !== seen.id || (seen.loose !== null && seen.loose !== before.loose) || told.has(folder) || (seen.link && !before.link) || ((last?.relinked[folder] ?? 0) > started && last.relinked[folder] !== relinks.get(folder))) {
        found.moved.push(folder);
      }
      const wanted = last?.files[folder];
      if (wanted?.envFile !== undefined) {
        const env = statOf(wanted.envFile);
        seen.env = env === null ? "" : fileVersionOf(env);
      }
      const right = wanted !== undefined && (wanted.version === seen.version || good.get(folder) === seen.version) && wanted.env === seen.env;
      if (right) {
        tried.delete(folder);
        continue;
      }
      if (wanted !== undefined && wanted.env === seen.env && seen.version !== "" && holds(folder, wanted)) {
        good.set(folder, seen.version);
        continue;
      }
      const old = tried.get(folder);
      if (old === undefined || old.key !== keyOf(seen) || now() - old.at >= RETRY_MS || now() < old.at) found.wrong.push(folder);
    }
    return found;
  };

  /** Which of the moves end the open chats now (`ending`), and `save`, the record of it; the rest keep changing, which the app says. */
  const count = (moved) => {
    const at = now();
    const { ended, held } = readFolderChanges(paths);
    const recent = Object.fromEntries(Object.entries(ended).map(([folder, times]) => [folder, times.filter((time) => time <= at && at - time < HOUR_MS)]).filter(([, times]) => times.length > 0));
    // Quiet for an hour: the chats that may have gone on without the rules meanwhile are ended once.
    const over = Object.keys(held).filter((folder) => !moved.includes(folder) && (held[folder] > at || at - held[folder] >= HOUR_MS));
    if (moved.length === 0 && over.length === 0) return { ending: [], save: () => {} };
    const inAll = new Set(Object.values(recent).flat()).size;
    const ending = [...over];
    for (const folder of over) delete held[folder];
    for (const folder of moved) {
      if (held[folder] === undefined && inAll < ENDS_IN_ALL && (recent[folder]?.length ?? 0) < ENDS_PER_FOLDER) {
        (recent[folder] ??= []).push(at);
        ending.push(folder);
      } else held[folder] = at;
    }
    return { ending, save: () => writeFolderChanges(paths, { ended: recent, held }) };
  };

  const unwatched = (list) => list.filter((folder) => known.has(folder) && (!watches.has(folder) || !trusted));
  let trusted = null;
  /** Asked again until the Bots' folder is there: a first install starts without it. */
  const askTrusted = () => {
    if (trusted === null && fs.existsSync(paths.projectsDir)) trusted = reported(paths.projectsDir);
  };
  const lookAtUnwatched = () => {
    clearTimeout(timer);
    if (stopped || everyMs <= 0) return;
    timer = setTimeout(async () => {
      try {
        const { moved, wrong } = await compare(unwatched(folders()));
        if (moved.length + wrong.length > 0) soon();
      } catch (error) {
        log(`Bot folders: ${error?.message ?? error}`);
      }
      lookAtUnwatched();
    }, everyMs);
    timer.unref?.();
  };

  return {
    /**
     * Takes note of the folders it doesn't know yet, as they are: before the first look, and after each ensure of
     * the launcher's (server.mjs), so that a new Bot is watched before its first chat. Puts nothing right, and
     * one it knows stays as known: moved meanwhile, it is the next look's.
     */
    async start() {
      if (stopped) return;
      askTrusted();
      await compare(folders()).catch((error) => log(`Bot folders: ${error?.message ?? error}`));
    },
    async look({ ensure, endChats }) {
      if (stopped || !fs.existsSync(paths.claudeBotsDir)) return { moved: [], wrong: [], ended: false };
      askTrusted();
      // Never in the middle of an ensure of this process: its files are written before its record of them.
      await settingsSettled(paths);
      dirty = false;
      const list = folders();
      const there = new Set(list);
      for (const folder of [...watches.keys()]) if (!there.has(folder)) unwatch(folder); // watched again once it is back
      const { moved, wrong } = await compare(list);
      const { ending, save } = count(moved);
      const was = new Map(moved.map((folder) => [folder, seenNow(folder)]));
      for (const folder of moved) {
        // Watched anew, the folder that is there now: an event from here on is another change.
        told.delete(folder);
        unwatch(folder);
        follow(folder, was.get(folder).id);
      }
      if (ending.length > 0 || wrong.length > 0) {
        const name = (some) => `${some.slice(0, 5).map((folder) => path.relative(path.dirname(paths.projectsDir), folder)).join(", ")}${some.length > 5 ? ` and ${some.length - 5} more` : ""}`;
        if (wrong.length > 0) log(`Bot folders: safety settings gone or changed, written again: ${name(wrong)}`);
        if (ending.length > 0) log(`Bot folders: .claude moved or replaced, so the open chats start again: ${name(ending)}`);
        const began = performance.now();
        try {
          if (ending.length > 0) endChats();
          await ensure();
          notBefore = Math.max(notBefore, performance.now() + GAP_FACTOR * (performance.now() - began));
        } catch (error) {
          notBefore = performance.now() + FAILED_GAP_MS;
          // Not put right: what is known of these stays as it was, and the next look finds them again.
          for (const folder of moved) told.add(folder);
          throw error;
        }
      }
      // Only now: an ensure that failed ended nothing, so it doesn't count.
      save();
      const after = readRecord();
      for (const folder of moved) {
        if (after?.relinked[folder] !== undefined) relinks.set(folder, after.relinked[folder]);
        const [then, seen] = [was.get(folder), seenNow(folder)];
        follow(folder, seen.id);
        // The ensure makes a folder only where there was none (or no folder). Else what the look saw stays what is
        // known: a folder that is another by now, or was moved and put back meanwhile, is a move of its own.
        const made = then.id === null || !then.id.endsWith(":true");
        known.set(folder, made ? seen : then);
      }
      if (wrong.length > 0) {
        const left = new Set((await compare(wrong)).wrong);
        for (const folder of wrong) {
          if (left.has(folder)) tried.set(folder, { key: keyOf({ ...seenNow(folder), env: envOf(folder) }), at: now() });
        }
      }
      const alone = unwatched(list).length;
      if (alone > 0 && !saidUnwatched) {
        saidUnwatched = true;
        log(`Bot folders: this computer doesn't tell every change of a folder, so ${alone === 1 ? "one of them is" : `${alone} of them are`} looked at every ${everyMs / 1000} s instead. One moved away and put back between two looks, with a command of its Bot after it, is not noticed.`);
      }
      if (timer === null && alone > 0) lookAtUnwatched();
      return { moved, wrong, ended: ending.length > 0 };
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(eventTimer);
      for (const folder of [...watches.keys()]) unwatch(folder);
    },
  };
  function envOf(folder) {
    const file = record.value?.files[folder]?.envFile;
    if (file === undefined) return undefined;
    const env = statOf(file);
    return env === null ? "" : fileVersionOf(env);
  }
}
