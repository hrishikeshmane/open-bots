// Downloads into a quarantine (CONTRACT item 4): what a page downloads lands in
// `<state>/computer/<bot>/downloads/<id>` (0700 dir, 0600 files, never an exec bit), which the box
// writes and the Bot's own shell and tools are denied. `downloads.json` (0600) says what each is.
// The owner saves a file into the Bot folder's `downloads/` or deletes it. The browser names each
// file by its download id (Browser.setDownloadBehavior allowAndName), so a page's suggested name
// is only ever a label, until the owner saves it (then it is sanitized: a plain base name).
import * as fs from "node:fs";
import * as path from "node:path";

/** A single download larger than this is canceled. */
export const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024;
/** The quarantine holds at most this much; a download that would pass it is canceled. */
export const MAX_QUARANTINE_BYTES = 1024 * 1024 * 1024;
/** Records kept in downloads.json (the status shows the newest 50). */
const MAX_RECORDS = 200;
const MAX_NAME = 120;
/** The browser's download ids (GUIDs); anything else is never a file name here. */
export const DOWNLOAD_ID = /^[A-Za-z0-9-]{8,64}$/;
/** Where a saved download went, relative to the Bot folder. */
const SAVED = /^downloads\/[^/\\]{1,200}$/;
export const DOWNLOAD_STATES = Object.freeze(["in_progress", "done", "failed", "canceled"]);

/**
 * A page's suggested file name as a safe label and save name: its base name, without control or
 * direction-changing characters, never starting with "." (or a space), at most 120 characters
 * (the extension kept), "download" when nothing is left.
 */
export function sanitizeDownloadName(value) {
  let name = String(value ?? "")
    .split(/[\\/]/)
    .pop()
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
    .replace(/[<>:"|?*]/g, "_")
    .trim()
    .replace(/^[.\s]+/, "")
    .replace(/[.\s]+$/, "");
  if (name.length > MAX_NAME) {
    const ext = path.extname(name);
    name = ext.length > 0 && ext.length <= 16 ? `${name.slice(0, MAX_NAME - ext.length).trimEnd()}${ext}` : name.slice(0, MAX_NAME);
  }
  return name === "" ? "download" : name;
}

/** 200 MB, 1 GB, 1000 B: a cap as a person reads it. */
export function formatSize(bytes) {
  if (bytes >= 1024 ** 3 && bytes % 1024 ** 3 === 0) return `${bytes / 1024 ** 3} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function lstat(file) {
  try {
    return fs.lstatSync(file);
  } catch {
    return null;
  }
}

/**
 * One Bot's downloads (`cp`: computerPaths). Records are `{ id, name, url, site, size, state, at,
 * note?, saved? }`, newest last in the file. A record left `in_progress` by an earlier launcher run is
 * `failed` (its browser is gone).
 */
export function createDownloadStore(cp, { now = () => new Date(), maxFile = MAX_DOWNLOAD_BYTES, maxTotal = MAX_QUARANTINE_BYTES } = {}) {
  let records = load();
  const tooLarge = `Canceled: larger than ${formatSize(maxFile)}.`;
  const full = `Canceled: the downloads are full (${formatSize(maxTotal)}). Delete some first.`;

  function load() {
    try {
      const list = JSON.parse(fs.readFileSync(cp.downloadsJson, "utf8"));
      if (!Array.isArray(list)) return [];
      return list
        .filter((row) => isObject(row) && typeof row.id === "string" && DOWNLOAD_ID.test(row.id) && DOWNLOAD_STATES.includes(row.state))
        .map((row) => ({ id: row.id, name: sanitizeDownloadName(row.name), url: String(row.url ?? "").slice(0, 2048), site: String(row.site ?? ""), size: Number.isFinite(row.size) && row.size >= 0 ? row.size : 0, state: row.state === "in_progress" ? "failed" : row.state, at: String(row.at ?? ""), ...(typeof row.note === "string" ? { note: row.note.slice(0, 200) } : {}), ...(typeof row.saved === "string" && SAVED.test(row.saved) ? { saved: row.saved } : {}) }))
        .slice(-MAX_RECORDS);
    } catch {
      return [];
    }
  }

  function save() {
    // Old records whose files went go first.
    if (records.length > MAX_RECORDS) {
      for (const old of records.slice(0, records.length - MAX_RECORDS)) fs.rmSync(fileOf(old.id), { force: true });
      records = records.slice(-MAX_RECORDS);
    }
    try {
      const tmp = `${cp.downloadsJson}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, `${JSON.stringify(records)}\n`, { mode: 0o600 });
      fs.renameSync(tmp, cp.downloadsJson);
    } catch {
      // best effort: the files are still where they are
    }
  }

  const fileOf = (id) => path.join(cp.downloads, id);
  const find = (id) => (typeof id === "string" && DOWNLOAD_ID.test(id) ? records.find((row) => row.id === id) ?? null : null);
  /** Bytes the quarantine holds or is getting (done and in-progress downloads). */
  const held = (except = null) => records.filter((row) => row.id !== except && (row.state === "done" || row.state === "in_progress")).reduce((sum, row) => sum + row.size, 0);

  /** A done file as it should be: a regular file, 0600 (an exec bit or group/other bits are taken away). */
  function checkFile(row) {
    const st = lstat(fileOf(row.id));
    if (!st || !st.isFile()) return false;
    if ((st.mode & 0o777) !== 0o600) {
      try {
        fs.chmodSync(fileOf(row.id), 0o600);
      } catch {
        return false;
      }
    }
    row.size = st.size;
    return true;
  }

  return {
    fileOf,
    get(id) {
      return find(id);
    },
    /** The browser began one (Browser.downloadWillBegin): its record, or null for an id this store won't take. */
    begin({ guid, url, suggestedFilename, site }) {
      if (typeof guid !== "string" || !DOWNLOAD_ID.test(guid) || find(guid)) return null;
      const row = { id: guid, name: sanitizeDownloadName(suggestedFilename), url: String(url ?? "").slice(0, 2048), site: String(site ?? ""), size: 0, state: "in_progress", at: now().toISOString() };
      records.push(row);
      save();
      return row;
    },
    /**
     * Browser.downloadProgress: `{ row, cancel: why|null, finished: boolean }`. `cancel` asks the
     * host to cancel it (over a cap); `finished` is the first done/canceled report.
     */
    progress({ guid, totalBytes, receivedBytes, state }) {
      const row = find(guid);
      if (!row || row.state !== "in_progress") return { row, cancel: null, finished: false };
      const size = Math.max(Number(receivedBytes) || 0, 0);
      const total = Math.max(Number(totalBytes) || 0, 0);
      row.size = size;
      if (state === "completed") {
        if (!checkFile(row)) {
          row.state = "failed";
          row.note = "The file didn't arrive.";
        } else if (row.size > maxFile || held(row.id) + row.size > maxTotal) {
          // A file that grew past a cap between progress reports.
          fs.rmSync(fileOf(row.id), { force: true });
          row.state = "canceled";
          row.note = row.size > maxFile ? tooLarge : full;
        } else row.state = "done";
        save();
        return { row, cancel: null, finished: true };
      }
      if (state === "canceled") {
        fs.rmSync(fileOf(row.id), { force: true });
        row.state = row.note ? "canceled" : "failed";
        row.note ??= "The download stopped.";
        save();
        return { row, cancel: null, finished: true };
      }
      const over = Math.max(size, total) > maxFile ? tooLarge : held(row.id) + Math.max(size, total) > maxTotal ? full : null;
      if (over && !row.note) {
        row.note = over;
        save();
        return { row, cancel: over, finished: false };
      }
      return { row, cancel: null, finished: false };
    },
    /** The browser went: whatever was still coming failed. */
    browserGone() {
      let changed = false;
      for (const row of records) {
        if (row.state !== "in_progress") continue;
        fs.rmSync(fileOf(row.id), { force: true });
        row.state = "failed";
        row.note ??= "The browser closed before it finished.";
        changed = true;
      }
      if (changed) save();
    },
    /** Newest first, at most `limit`, never a file path; done files are checked again (0600, still there). */
    list(limit = 50) {
      let changed = false;
      const out = [];
      for (const row of records.slice().reverse()) {
        if (out.length >= limit) break;
        if (row.state === "done" && !checkFile(row)) {
          row.state = "failed";
          row.note = "The file is gone.";
          changed = true;
        }
        out.push({ id: row.id, name: row.name, url: row.url, site: row.site, size: row.size, state: row.state, at: row.at, ...(row.note ? { note: row.note } : {}), ...(row.saved ? { saved: row.saved } : {}) });
      }
      if (changed) save();
      return out;
    },
    /** Remembers where the owner last saved it (`downloads/<name>`, the Bot folder's). */
    markSaved(id, saved) {
      const row = find(id);
      if (!row || typeof saved !== "string" || !SAVED.test(saved)) return;
      row.saved = saved;
      save();
    },
    /** Forgets one and deletes its file. */
    remove(id) {
      const row = find(id);
      if (!row) return false;
      fs.rmSync(fileOf(row.id), { force: true });
      records = records.filter((other) => other !== row);
      save();
      return true;
    },
    /** Every file and record (Sign out). */
    wipe() {
      records = [];
      fs.rmSync(cp.downloads, { recursive: true, force: true });
      fs.rmSync(cp.downloadsJson, { force: true });
    },
  };
}

/** A refusal the API answers with its status (409: the save can't go there). */
export class SaveRefused extends Error {
  constructor(message, status = 409, code = "refused") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * Copies a quarantined download into `<folder>/downloads/<name>` (the Bot folder; created 0700
 * when missing): a unique name (`name (2).ext`, …), 0600, never an exec bit, never through a
 * symlink (a symlinked or non-directory `downloads/` is refused; the target is created
 * exclusively, so an existing file or link is never written). Returns the folder-relative path.
 */
export function saveDownloadTo({ source, name, folder }) {
  const folderStat = lstat(folder);
  if (!folderStat || folderStat.isSymbolicLink() || !folderStat.isDirectory()) throw new SaveRefused("The Bot's folder isn't there.", 404, "not_found");
  const dir = path.join(folder, "downloads");
  let st = lstat(dir);
  if (!st) {
    try {
      fs.mkdirSync(dir, { mode: 0o700 });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    st = lstat(dir);
  }
  if (!st || st.isSymbolicLink() || !st.isDirectory()) throw new SaveRefused("The Bot's downloads folder is a link or not a folder, so nothing was saved there.");
  const { O_RDONLY, O_WRONLY, O_CREAT, O_EXCL, O_NOFOLLOW } = fs.constants;
  let input;
  try {
    input = fs.openSync(source, O_RDONLY | O_NOFOLLOW);
  } catch {
    throw new SaveRefused("That download's file is gone.", 404, "not_found");
  }
  try {
    if (!fs.fstatSync(input).isFile()) throw new SaveRefused("That download isn't a file.");
    const safe = sanitizeDownloadName(name);
    const ext = path.extname(safe);
    const stem = ext && ext !== safe ? safe.slice(0, -ext.length) : safe;
    for (let n = 1; n <= 100; n += 1) {
      const candidate = n === 1 ? safe : `${stem} (${n})${ext && ext !== safe ? ext : ""}`;
      const target = path.join(dir, candidate);
      if (lstat(target)) continue;
      let output;
      try {
        output = fs.openSync(target, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600);
      } catch (error) {
        if (error.code === "EEXIST") throw new SaveRefused(`downloads/${candidate} appeared while saving; nothing was overwritten.`);
        throw error;
      }
      try {
        fs.fchmodSync(output, 0o600);
        const buffer = Buffer.alloc(1 << 20);
        for (;;) {
          const read = fs.readSync(input, buffer, 0, buffer.length, null);
          if (read === 0) break;
          let written = 0;
          while (written < read) written += fs.writeSync(output, buffer, written, read - written);
        }
      } catch (error) {
        fs.closeSync(output);
        fs.rmSync(target, { force: true });
        throw error;
      }
      fs.closeSync(output);
      return `downloads/${candidate}`;
    }
    throw new SaveRefused("The Bot's downloads folder already has 100 files of that name.");
  } finally {
    fs.closeSync(input);
  }
}
