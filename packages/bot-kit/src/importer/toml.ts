/**
 * The small part of TOML the two Codex shapes use (`[mcp_servers.<id>]`, `[agents.<name>]` and a
 * role layer's top-level keys): table headers, `key = value` with basic and literal strings (one
 * line or triple-quoted), numbers, booleans, string arrays and inline tables. Anything else is
 * kept as `unknown` and never fails the file: we only need names, a few strings and which keys an
 * inline table has. No values are evaluated or expanded.
 */

export type TomlScalar = string | number | boolean;
export type TomlValue = TomlScalar | ReadonlyArray<TomlValue> | { readonly [key: string]: TomlValue } | { readonly unknown: true };

/** Table path (`["mcp_servers", "docs"]`, `[]` for the top level) → its keys. */
export type TomlTables = ReadonlyMap<string, Readonly<Record<string, TomlValue>>>;

export const tableKey = (path: ReadonlyArray<string>): string => path.join("\u0000");

const BARE = /^[A-Za-z0-9_-]+/u;

class Cursor {
  index = 0;
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
  get done() {
    return this.index >= this.text.length;
  }
  peek(length = 1) {
    return this.text.slice(this.index, this.index + length);
  }
  skipSpace() {
    while (!this.done && (this.peek() === " " || this.peek() === "\t")) this.index += 1;
  }
  skipSpaceAndNewlines() {
    for (;;) {
      this.skipSpace();
      if (this.peek() === "#") this.skipLine();
      else if (this.peek() === "\n" || this.peek() === "\r") this.index += 1;
      else return;
    }
  }
  skipLine() {
    const end = this.text.indexOf("\n", this.index);
    this.index = end === -1 ? this.text.length : end + 1;
  }
}

function readKeyPart(cursor: Cursor): string | null {
  cursor.skipSpace();
  const quote = cursor.peek();
  if (quote === '"' || quote === "'") {
    const value = readString(cursor);
    return typeof value === "string" ? value : null;
  }
  const match = BARE.exec(cursor.text.slice(cursor.index));
  if (match === null) return null;
  cursor.index += match[0].length;
  return match[0];
}

function readKeyPath(cursor: Cursor): Array<string> | null {
  const parts: Array<string> = [];
  for (;;) {
    const part = readKeyPart(cursor);
    if (part === null) return null;
    parts.push(part);
    cursor.skipSpace();
    if (cursor.peek() !== ".") return parts;
    cursor.index += 1;
  }
}

const ESCAPES: Readonly<Record<string, string>> = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\" };

function readString(cursor: Cursor): string | null {
  const triple = cursor.peek(3);
  if (triple === '"""' || triple === "'''") {
    const literal = triple === "'''";
    cursor.index += 3;
    if (cursor.peek() === "\n") cursor.index += 1;
    else if (cursor.peek(2) === "\r\n") cursor.index += 2;
    const end = cursor.text.indexOf(triple, cursor.index);
    if (end === -1) return null;
    let raw = cursor.text.slice(cursor.index, end);
    cursor.index = end + 3;
    // Up to two extra quotes may close a multi-line string ("""a"""" is `a"`).
    while (cursor.peek() === triple[0] && raw.length >= 0) {
      raw += triple[0];
      cursor.index += 1;
    }
    if (literal) return raw;
    return unescapeBasic(raw.replace(/\\\r?\n[\s]*/gu, ""));
  }
  const quote = cursor.peek();
  cursor.index += 1;
  let out = "";
  while (!cursor.done) {
    const char = cursor.peek();
    if (char === "\n") return null;
    if (char === quote) {
      cursor.index += 1;
      return quote === "'" ? out : unescapeBasic(out);
    }
    if (quote === '"' && char === "\\") {
      out += cursor.peek(2);
      cursor.index += 2;
      continue;
    }
    out += char;
    cursor.index += 1;
  }
  return null;
}

function unescapeBasic(raw: string): string {
  return raw.replace(/\\(u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8}|.)/gu, (all, code: string) => {
    if (code.length > 1) {
      const point = Number.parseInt(code.slice(1), 16);
      return point <= 0x10ffff ? String.fromCodePoint(point) : "";
    }
    return ESCAPES[code] ?? all;
  });
}

function readValue(cursor: Cursor, depth: number): TomlValue {
  cursor.skipSpace();
  const char = cursor.peek();
  if (depth > 8) return { unknown: true };
  if (char === '"' || char === "'") return readString(cursor) ?? { unknown: true };
  if (char === "[") {
    cursor.index += 1;
    const items: Array<TomlValue> = [];
    for (;;) {
      cursor.skipSpaceAndNewlines();
      if (cursor.peek() === "]") {
        cursor.index += 1;
        return items;
      }
      if (cursor.done) return { unknown: true };
      const before = cursor.index;
      items.push(readValue(cursor, depth + 1));
      cursor.skipSpaceAndNewlines();
      if (cursor.peek() === ",") cursor.index += 1;
      else if (cursor.peek() !== "]" || cursor.index === before) return { unknown: true };
    }
  }
  if (char === "{") {
    cursor.index += 1;
    const table: Record<string, TomlValue> = {};
    for (;;) {
      cursor.skipSpace();
      if (cursor.peek() === "}") {
        cursor.index += 1;
        return table;
      }
      const key = readKeyPath(cursor);
      cursor.skipSpace();
      if (key === null || cursor.peek() !== "=") return { unknown: true };
      cursor.index += 1;
      const value = readValue(cursor, depth + 1);
      table[key.join(".")] = value;
      cursor.skipSpace();
      if (cursor.peek() === ",") cursor.index += 1;
      else if (cursor.peek() !== "}") return { unknown: true };
    }
  }
  const match = /^[^\s,\]}#]+/u.exec(cursor.text.slice(cursor.index));
  if (match === null) return { unknown: true };
  cursor.index += match[0].length;
  const word = match[0];
  if (word === "true") return true;
  if (word === "false") return false;
  const number = Number(word.replace(/_/gu, ""));
  return Number.isFinite(number) ? number : { unknown: true };
}

/**
 * Every table's own keys. Dotted keys (`a.b = 1`) land in their table; array-of-tables headers
 * (`[[x]]`) are read but kept under one table per path (later entries win). Never throws.
 */
export function readTomlTables(text: string): TomlTables {
  const tables = new Map<string, Record<string, TomlValue>>();
  const tableAt = (path: ReadonlyArray<string>) => {
    const key = tableKey(path);
    let table = tables.get(key);
    if (table === undefined) {
      table = {};
      tables.set(key, table);
    }
    return table;
  };
  const cursor = new Cursor(text.replace(/\r\n/gu, "\n"));
  let current: ReadonlyArray<string> = [];
  tableAt(current);
  while (!cursor.done) {
    cursor.skipSpaceAndNewlines();
    if (cursor.done) break;
    if (cursor.peek() === "[") {
      const array = cursor.peek(2) === "[[";
      cursor.index += array ? 2 : 1;
      const path = readKeyPath(cursor);
      cursor.skipSpace();
      if (path !== null && cursor.peek(array ? 2 : 1) === (array ? "]]" : "]")) {
        current = path;
        tableAt(current);
      }
      cursor.skipLine();
      continue;
    }
    const lineStart = cursor.index;
    const key = readKeyPath(cursor);
    cursor.skipSpace();
    if (key === null || cursor.peek() !== "=") {
      cursor.index = lineStart;
      cursor.skipLine();
      continue;
    }
    cursor.index += 1;
    const value = readValue(cursor, 0);
    const table = tableAt([...current, ...key.slice(0, -1)]);
    table[key.at(-1)!] = value;
    cursor.skipSpace();
    if (cursor.peek() === "#") cursor.skipLine();
    else if (cursor.peek() === "\n") cursor.index += 1;
    else cursor.skipLine();
  }
  return tables;
}

/** The names of the tables directly under `prefix` (`["mcp_servers"]` → `docs`, `remote`). */
export function childTables(tables: TomlTables, prefix: ReadonlyArray<string>): ReadonlyArray<string> {
  const names = new Set<string>();
  const head = prefix.length === 0 ? "" : `${tableKey(prefix)}\u0000`;
  for (const key of tables.keys()) {
    if (!key.startsWith(head) || key === tableKey(prefix)) continue;
    const name = key.slice(head.length).split("\u0000")[0];
    if (name !== undefined && name !== "") names.add(name);
  }
  // Inline tables at the parent: `[mcp_servers] docs = { command = "x" }`.
  for (const [name, value] of Object.entries(tables.get(tableKey(prefix)) ?? {})) {
    if (isTable(value)) names.add(name);
  }
  return [...names];
}

export function isTable(value: TomlValue | undefined): value is { readonly [key: string]: TomlValue } {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !("unknown" in value && value.unknown === true && Object.keys(value).length === 1);
}

/** One table's keys, from its header or as an inline table at its parent. */
export function tableAt(tables: TomlTables, path: ReadonlyArray<string>): Readonly<Record<string, TomlValue>> {
  const own = tables.get(tableKey(path));
  if (own !== undefined) return own;
  const parent = tables.get(tableKey(path.slice(0, -1)));
  const inline = parent?.[path.at(-1) ?? ""];
  return isTable(inline) ? inline : {};
}

export const tomlString = (value: TomlValue | undefined): string | undefined => (typeof value === "string" ? value : undefined);
