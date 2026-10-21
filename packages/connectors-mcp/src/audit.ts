/**
 * Audit log: one JSON line per tool call. Inputs are never written, only a SHA-256 of their
 * canonical JSON, so the log can sit beside other state without holding message bodies or tokens.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { appendFileSync, closeSync, constants, fchmodSync, fstatSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ConnectorMode, ToolClass } from "./types.ts";

/** JSON with object keys sorted at every level, so equal inputs always hash the same. */
export const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item === undefined ? null : item)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
};

export const inputHash = (input: unknown): string =>
  `sha256:${createHash("sha256").update(canonicalJson(input ?? {})).digest("hex")}`;

/**
 * Keyed variant: a plain SHA-256 of a short input (a phone number, "yes") can be brute-forced from
 * the log, an HMAC cannot without the key. The key file lives outside the Bot folder.
 */
export const hmacInputHash = (key: Buffer) => (input: unknown): string =>
  `hmac-sha256:${createHmac("sha256", key).update(canonicalJson(input ?? {})).digest("hex")}`;

export const readHmacKey = (path: string): Buffer => {
  const key = readFileSync(path);
  if (key.length < 32) throw new Error("The audit HMAC key file must hold at least 32 bytes");
  return key;
};

/**
 * Open an append-only log: create 0600, never follow a symlink, must be a regular file.
 * `O_NONBLOCK` so a FIFO planted at the path is refused at once (ENXIO with no reader, else the
 * regular-file check) instead of the open hanging; it changes nothing for a regular file.
 */
export const openAppendOnly = (path: string): number => {
  const fd = openSync(path, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  if (!fstatSync(fd).isFile()) {
    closeSync(fd);
    throw new Error("Log path is not a regular file");
  }
  // `mode` only applies on creation; tighten an existing file too.
  fchmodSync(fd, 0o600);
  return fd;
};

/**
 * - `auto`: read tool, run without asking (it is on the CLI allow list).
 * - `approved`: non-read tool that reached the adapter, so the CLI's permission gate let it through.
 * - `proposed`: unattended mode turned a non-read call into a proposal; nothing ran.
 * - `refused`: the adapter refused (unknown tool, stale rules, account mismatch, ungated approval…).
 */
export type AuditDecision = "auto" | "approved" | "proposed" | "refused";
/** `ok`, `tool_error` (the tool reported a failure), `error` (the call failed), `denied` (the app's
 * policy or approval said no), `proposal` (not executed), `refused` (not sent to the backend),
 * `pending` (an intent line: about to be sent; its outcome line follows). */
export type AuditResult = "ok" | "tool_error" | "error" | "denied" | "proposal" | "refused" | "pending";

export interface AuditEntry {
  readonly ts: string;
  readonly bot: string;
  /**
   * `intent`: written before an acting (non-read) call is sent, and the call is refused if it
   * can't be; `outcome` (or absent): how a call ended. The two share `callId`.
   */
  readonly phase?: "intent" | "outcome";
  readonly callId?: string;
  /** Who asked: the MCP client (e.g. claude-code), as it introduced itself. */
  readonly client?: string;
  readonly tool: string;
  readonly app?: string;
  readonly appTool?: string;
  readonly class?: ToolClass;
  readonly inputHash: string;
  /**
   * The owner edited the call's text before it went (edits.ts): the hash of the Bot's ORIGINAL
   * arguments; `inputHash` is then the hash of what was sent.
   */
  readonly editedFrom?: string;
  readonly decision: AuditDecision;
  readonly result: AuditResult;
  readonly mode: ConnectorMode;
  /** Whether the backend asked for approval and how the adapter answered. */
  readonly backendApproval?: "none" | "accepted" | "declined";
  readonly errorCode?: string;
  readonly proposalId?: string;
  readonly durationMs: number;
}

/** Writes one entry; throws when it could not (the gateway decides whether that stops the call). */
export interface AuditSink {
  write(entry: AuditEntry): void;
}

/** The hash a line's successor carries as `prev`: SHA-256 of the line's exact JSON text. */
export const lineHash = (line: string): string => `sha256:${createHash("sha256").update(line).digest("hex")}`;

/** Collects entries in memory (tests). */
export class MemoryAuditSink implements AuditSink {
  readonly entries: AuditEntry[] = [];
  write(entry: AuditEntry): void {
    this.entries.push(entry);
  }
}

/**
 * Appends to a JSONL file opened once with O_APPEND|O_NOFOLLOW and mode 0600. Each line is written with a
 * single `write`, so concurrent adapters (several sessions of one Bot) can share one file.
 *
 * Hash chain: every line carries `seg` (this process's segment, random), `seq` (0, 1, 2… within
 * it) and `prev` (`lineHash` of the segment's previous line; null for its first). There is no
 * file lock across adapters, so each process chains only its own lines; the launcher records each
 * segment's latest head and verifies the chain when it serves the log. It shows edits by an agent
 * or by accident, not by a process of the same Unix user (which can rewrite both).
 * `write` throws when the line could not be written.
 */
export class FileAuditSink implements AuditSink {
  readonly #fd: number;
  readonly path: string;
  readonly segment = randomBytes(6).toString("hex");
  #seq = 0;
  #prev: string | null = null;
  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.#fd = openAppendOnly(path);
    this.path = path;
  }
  write(entry: AuditEntry): void {
    const line = JSON.stringify({ ...entry, seg: this.segment, seq: this.#seq, prev: this.#prev });
    appendFileSync(this.#fd, `${line}\n`);
    this.#prev = lineHash(line);
    this.#seq += 1;
  }
  close(): void {
    closeSync(this.#fd);
  }
}
