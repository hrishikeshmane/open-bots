// Node's own SQLite, without the "experimental" warning a Node before 24.15 prints for it once.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
let DatabaseSync = null;

function load() {
  const { emitWarning } = process;
  process.emitWarning = (warning, ...rest) => {
    if (!/SQLite is an experimental/.test(String(warning?.message ?? warning))) emitWarning.call(process, warning, ...rest);
  };
  try {
    return require("node:sqlite").DatabaseSync;
  } finally {
    process.emitWarning = emitWarning;
  }
}

/** Why there is no SQLite here (a runtime without `node:sqlite`), or null. */
export function sqliteProblem() {
  try {
    DatabaseSync ??= load();
    return null;
  } catch (error) {
    return String(error?.message ?? error);
  }
}

/** An open database (`node:sqlite` DatabaseSync); loaded on first use, so other commands don't pay for it. */
export function openDatabase(file, options = {}) {
  DatabaseSync ??= load();
  return new DatabaseSync(file, options);
}
