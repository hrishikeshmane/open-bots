// Just enough TOML for the codex-bots config.toml (docs/hld/codex-bots.md §5.2), with no
// dependency: rendering our own values, and a section-level editor for the file Codex and the
// wrappers also write (trust entries, a wrapper's model provider and telemetry).
//
// The editor never interprets values. It splits a file into the top-level key lines before the
// first table header and the table blocks after it (a header line and everything up to the next
// header), tracking multi-line arrays, inline tables and multi-line strings so a `[` inside a
// value is never taken for a header. Each top-level entry and each block is kept or dropped as
// a whole by its key path. What it cannot split cleanly is reported, and the caller rewrites the
// file from its own values only.

/** A bare TOML key (anything else is quoted). */
const BARE_KEY = /^[A-Za-z0-9_-]+$/;
/** Characters a TOML basic string must not hold raw, and that we never write at all. */
const FORBIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f]/;

export class TomlError extends Error {
  constructor(message) {
    super(message);
    this.name = "TomlError";
  }
}

/** A TOML basic string. Refuses control characters (none of our values may hold one). */
export function tomlString(value) {
  if (typeof value !== "string") throw new TomlError(`not a string: ${typeof value}`);
  if (FORBIDDEN.test(value) || value.includes("\n") || value.includes("\r") || value.includes("\t")) {
    throw new TomlError(`refusing a control character in ${JSON.stringify(value).slice(0, 80)}`);
  }
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function tomlKey(key) {
  return BARE_KEY.test(key) ? key : tomlString(key);
}

/** A value we write: string, boolean, finite integer, or an array of those. */
export function tomlValue(value) {
  if (typeof value === "string") return tomlString(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new TomlError(`not an integer: ${value}`);
    return String(value);
  }
  if (Array.isArray(value)) return value.length === 0 ? "[]" : `[${value.map(tomlValue).join(", ")}]`;
  throw new TomlError(`unsupported value type ${value === null ? "null" : typeof value}`);
}

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Renders a nested object as TOML: the top level's own values first, then one `[a.b]` table per
 * nested object, depth first. `arrayTables` lists the key paths (e.g. "skills.config") whose
 * value is an array of tables (`[[skills.config]]`). Keys keep their insertion order.
 */
export function renderToml(doc, { comment = [], arrayTables = [] } = {}) {
  const arraySet = new Set(arrayTables);
  const isArrayTable = (keyPath) => arraySet.has(keyPath.join("."));
  const own = (obj, prefix) => Object.entries(obj).filter(([key, value]) => !isRecord(value) && !isArrayTable([...prefix, key]));
  const header = (keyPath) => keyPath.map(tomlKey).join(".");
  const out = comment.map((line) => (line === "" ? "#" : `# ${line}`));
  for (const [key, value] of own(doc, [])) out.push(`${tomlKey(key)} = ${tomlValue(value)}`);
  const walk = (obj, prefix) => {
    for (const [key, value] of Object.entries(obj)) {
      const keyPath = [...prefix, key];
      if (isArrayTable(keyPath)) {
        if (!Array.isArray(value)) throw new TomlError(`array table ${keyPath.join(".")} is not an array`);
        for (const entry of value) {
          if (!isRecord(entry)) throw new TomlError(`array table ${keyPath.join(".")} holds a non-table`);
          out.push("", `[[${header(keyPath)}]]`);
          for (const [k, v] of Object.entries(entry)) out.push(`${tomlKey(k)} = ${tomlValue(v)}`);
        }
        continue;
      }
      if (!isRecord(value)) continue;
      const leaves = own(value, keyPath);
      const hasChildren = Object.entries(value).some(([k, v]) => isRecord(v) || isArrayTable([...keyPath, k]));
      if (leaves.length > 0 || !hasChildren) {
        out.push("", `[${header(keyPath)}]`);
        for (const [k, v] of leaves) out.push(`${tomlKey(k)} = ${tomlValue(v)}`);
      }
      walk(value, keyPath);
    }
  };
  walk(doc, []);
  return `${out.join("\n").replace(/^\n+/, "")}\n`;
}

/**
 * The key path of a dotted key (`a."b.c".d` → ["a", "b.c", "d"]). Basic strings with the common
 * escapes and literal strings; null for anything else (the caller treats it as unparseable).
 */
export function parseKeyPath(text) {
  const parts = [];
  let i = 0;
  const s = text.trim();
  while (i < s.length) {
    while (s[i] === " " || s[i] === "\t") i += 1;
    if (s[i] === '"') {
      let value = "";
      i += 1;
      for (;;) {
        if (i >= s.length) return null;
        const ch = s[i];
        if (ch === '"') break;
        if (ch === "\\") {
          const next = s[i + 1];
          const simple = { '"': '"', "\\": "\\", n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" }[next];
          if (simple !== undefined) {
            value += simple;
            i += 2;
            continue;
          }
          if (next === "u" && /^[0-9a-fA-F]{4}$/.test(s.slice(i + 2, i + 6))) {
            value += String.fromCharCode(parseInt(s.slice(i + 2, i + 6), 16));
            i += 6;
            continue;
          }
          return null;
        }
        value += ch;
        i += 1;
      }
      i += 1;
      parts.push(value);
    } else if (s[i] === "'") {
      const end = s.indexOf("'", i + 1);
      if (end === -1) return null;
      parts.push(s.slice(i + 1, end));
      i = end + 1;
    } else {
      const match = /^[A-Za-z0-9_-]+/.exec(s.slice(i));
      if (!match) return null;
      parts.push(match[0]);
      i += match[0].length;
    }
    while (s[i] === " " || s[i] === "\t") i += 1;
    if (i >= s.length) break;
    if (s[i] !== ".") return null;
    i += 1;
  }
  return parts.length > 0 ? parts : null;
}

/**
 * How a value continues across lines: scans one line's text (outside comments) and returns the
 * new bracket depth and whether a multi-line string is still open.
 */
function scanValue(text, state) {
  let { depth, multi } = state;
  for (let i = 0; i < text.length; i += 1) {
    if (multi !== null) {
      if (text.startsWith(multi, i)) {
        multi = null;
        i += 2;
      } else if (multi === '"""' && text[i] === "\\") {
        i += 1;
      }
      continue;
    }
    const ch = text[i];
    if (ch === "#") break;
    if (text.startsWith('"""', i) || text.startsWith("'''", i)) {
      multi = text.slice(i, i + 3);
      i += 2;
      continue;
    }
    if (ch === '"') {
      i += 1;
      while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
      continue;
    }
    if (ch === "'") {
      const end = text.indexOf("'", i + 1);
      i = end === -1 ? text.length : end;
      continue;
    }
    if (ch === "[" || ch === "{") depth += 1;
    else if (ch === "]" || ch === "}") depth -= 1;
  }
  return { depth, multi };
}

const HEADER = /^\s*(\[\[?)\s*(.+?)\s*(\]\]?)\s*(?:#.*)?$/;

/**
 * Splits a config.toml into entries: `{ kind: "key", path, lines }` for a top-level key (its
 * value may span lines), `{ kind: "table" | "array", path, lines }` for a header and its body,
 * and `{ kind: "trivia", lines }` for comments and blank lines before the first key or header.
 * Body lines (keys under a header) belong to their block. `problems` lists what could not be
 * read; with any, the caller must not trust the split.
 */
export function splitToml(text) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const entries = [];
  const problems = [];
  let block = null;
  let value = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (value !== null) {
      value.entry.lines.push(line);
      value.state = scanValue(line, value.state);
      if (value.state.depth <= 0 && value.state.multi === null) value = null;
      continue;
    }
    const looksLikeHeader = line.trimStart().startsWith("[");
    const header = looksLikeHeader ? HEADER.exec(line) : null;
    if (looksLikeHeader && !header) {
      problems.push(`line ${index + 1}: malformed table header`);
      block = { kind: "table", path: null, lines: [line] };
      entries.push(block);
      continue;
    }
    if (header) {
      const array = header[1] === "[[";
      if ((array && header[3] !== "]]") || (!array && header[3] !== "]")) {
        problems.push(`line ${index + 1}: malformed table header`);
        continue;
      }
      const keyPath = parseKeyPath(header[2]);
      if (keyPath === null) {
        problems.push(`line ${index + 1}: unreadable table name`);
        block = { kind: "table", path: null, lines: [line] };
      } else {
        block = { kind: array ? "array" : "table", path: keyPath, lines: [line] };
      }
      entries.push(block);
      continue;
    }
    const trimmed = line.trim();
    if (block !== null) {
      block.lines.push(line);
      if (trimmed !== "" && !trimmed.startsWith("#")) {
        const eq = splitKeyValue(trimmed);
        if (eq === null) problems.push(`line ${index + 1}: not a key = value line`);
        else {
          const state = scanValue(eq.value, { depth: 0, multi: null });
          if (state.depth > 0 || state.multi !== null) value = { entry: block, state };
        }
      }
      continue;
    }
    if (trimmed === "" || trimmed.startsWith("#")) {
      entries.push({ kind: "trivia", lines: [line] });
      continue;
    }
    const eq = splitKeyValue(trimmed);
    if (eq === null) {
      problems.push(`line ${index + 1}: not a key = value line`);
      continue;
    }
    const keyPath = parseKeyPath(eq.key);
    if (keyPath === null) problems.push(`line ${index + 1}: unreadable key`);
    const entry = { kind: "key", path: keyPath, lines: [line] };
    entries.push(entry);
    const state = scanValue(eq.value, { depth: 0, multi: null });
    if (state.depth > 0 || state.multi !== null) value = { entry, state };
  }
  if (value !== null) problems.push("a value is not closed at the end of the file");
  return { entries, problems };
}

/** `key = value` with the key's own quoting respected; null when there is no `=` outside quotes. */
function splitKeyValue(trimmed) {
  let i = 0;
  while (i < trimmed.length) {
    const ch = trimmed[i];
    if (ch === '"') {
      i += 1;
      while (i < trimmed.length && trimmed[i] !== '"') i += trimmed[i] === "\\" ? 2 : 1;
      i += 1;
      continue;
    }
    if (ch === "'") {
      const end = trimmed.indexOf("'", i + 1);
      if (end === -1) return null;
      i = end + 1;
      continue;
    }
    if (ch === "=") return { key: trimmed.slice(0, i).trim(), value: trimmed.slice(i + 1) };
    i += 1;
  }
  return null;
}

/** The text of a set of entries, in order. */
export function joinEntries(entries) {
  const lines = entries.flatMap((entry) => entry.lines);
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
  return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
}
