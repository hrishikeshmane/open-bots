/**
 * A Bot's memory files as the pane and the Memory page see them, one store per Bot (both read
 * the same snapshot): listed through T3 (`projects.listEntries`: regular files only, so a symlink
 * is never offered), read through `projects.readFile`, parsed into entries, and folded into the
 * learned-today ledger (this browser's localStorage, `openbots.memory.v1:<env>/<slug>`).
 *
 * Saves are conflict-safe (bot-kit `checkSave` / `mergeText`; memorySave.ts) and go through the
 * launcher's memory API (`/v1/bots/:botId/memory/…`: no symlink on the way, atomic, If-Match),
 * because T3's write follows symlinks; without a launcher token (or with a launcher older than
 * that API) they fall back to T3 with every folder and the file re-listed right before each
 * write. The user's own entries are recorded as
 * theirs so they never show as "learned".
 */
import {
  compareMemoryPaths,
  decodeLedger,
  MEMORY_DIR,
  MEMORY_DIR_DEPTH,
  MEMORY_ROOT_FILES,
  memoryAccess,
  observeMemory,
  parseMemoryEntries,
  sessionStartMemoryPaths,
  type MemoryAccess,
  type MemoryEntry,
  type MemoryLedger,
} from "@open-bots/bot-kit/memory";
import { memoryApiMissing, MISSING_MEMORY_FILE, type ControlClient } from "@open-bots/bot-kit/control";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { useEffect, useSyncExternalStore } from "react";

import { t3 } from "../../connection/client";
import { useConnectionState } from "../../connection/hooks";
import { isPhoneCredential, launcherControlClient, readLauncherControl } from "../../connection/control";
import { restartSessionsForEdit, type SessionRestartReport } from "../../lib/bots";
import { runCommand } from "../../lib/commands";
import { guardT3Write, saveMemory, type ReadResult, type SaveDeps, type SaveOutcome } from "./memorySave";

export interface MemoryFile {
  readonly path: string;
  readonly access: MemoryAccess;
  readonly contents: string;
  readonly truncated: boolean;
  readonly byteLength: number;
  readonly entries: ReadonlyArray<MemoryEntry>;
}

export interface MemorySnapshot {
  readonly status: "loading" | "ready" | "error";
  readonly error: string | null;
  readonly files: ReadonlyArray<MemoryFile>;
  readonly ledger: MemoryLedger | null;
  /** When this snapshot was read (ms). */
  readonly readAt: number;
}

export interface MemoryTarget {
  readonly environmentId: EnvironmentId;
  readonly slug: string;
  readonly workspaceRoot: string;
}

const LEDGER_PREFIX = "openbots.memory.v1:";
const EMPTY: MemorySnapshot = Object.freeze({ status: "loading", error: null, files: [], ledger: null, readAt: 0 });

function ledgerKey(target: MemoryTarget): string {
  return `${LEDGER_PREFIX}${target.environmentId}/${target.slug}`;
}

function loadLedger(target: MemoryTarget): MemoryLedger | null {
  try {
    const raw = window.localStorage.getItem(ledgerKey(target));
    return raw ? decodeLedger(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function persistLedger(target: MemoryTarget, ledger: MemoryLedger): void {
  try {
    window.localStorage.setItem(ledgerKey(target), JSON.stringify(ledger));
  } catch {
    // Storage full or blocked: markers last for this session (the store keeps them).
  }
}

/** The ledger to fold into: the store's (one per Bot, always the newest), else the stored one. */
function currentLedger(target: MemoryTarget): MemoryLedger | null {
  const store = storeOf(target);
  store.ledger ??= loadLedger(target);
  return store.ledger;
}

function setLedger(target: MemoryTarget, ledger: MemoryLedger): void {
  storeOf(target).ledger = ledger;
  persistLedger(target, ledger);
}

interface Store {
  snapshot: MemorySnapshot;
  readonly listeners: Set<() => void>;
  inflight: Promise<void> | null;
  /** The newest ledger (persisted on every change; storage may be blocked). */
  ledger: MemoryLedger | null;
  /** The Bot's latest memory write seen in the chat, so a new one triggers a re-read. */
  lastWrite: string | null;
}

const stores = new Map<string, Store>();
const keyOf = (target: MemoryTarget) => `${target.environmentId}\u0000${target.workspaceRoot}\u0000${target.slug}`;

function storeOf(target: MemoryTarget): Store {
  const key = keyOf(target);
  let store = stores.get(key);
  if (!store) {
    store = { snapshot: EMPTY, listeners: new Set(), inflight: null, lastWrite: null, ledger: null };
    stores.set(key, store);
  }
  return store;
}

function publish(store: Store, snapshot: MemorySnapshot) {
  store.snapshot = snapshot;
  for (const listener of store.listeners) listener();
}

const errorText = (error: string) => error.split("\n")[0]!.slice(0, 240);

async function listMemoryPaths(target: MemoryTarget): Promise<ReadonlyArray<string>> {
  const root = await runCommand(t3.files.list, { environmentId: target.environmentId, workspaceRoot: target.workspaceRoot, directory: "" });
  if (!root.ok) throw new Error(root.error);
  const paths: Array<string> = root.value.entries.filter((entry) => entry.kind === "file" && MEMORY_ROOT_FILES.includes(entry.path)).map((entry) => entry.path);
  // memory/ and its folders, breadth first, a few levels deep.
  let folders = root.value.entries.some((entry) => entry.kind === "directory" && entry.path === MEMORY_DIR) ? [MEMORY_DIR] : [];
  for (let depth = 0; depth < MEMORY_DIR_DEPTH && folders.length > 0; depth += 1) {
    const next: Array<string> = [];
    for (const folder of folders) {
      const listed = await runCommand(t3.files.list, { environmentId: target.environmentId, workspaceRoot: target.workspaceRoot, directory: folder });
      if (!listed.ok) continue;
      for (const entry of listed.value.entries) {
        if (entry.kind === "directory" && !entry.path.split("/").at(-1)!.startsWith(".")) next.push(entry.path);
        else if (entry.kind === "file" && memoryAccess(entry.path) !== "hidden") paths.push(entry.path);
      }
    }
    folders = next;
  }
  return paths.filter((path) => memoryAccess(path) !== "hidden").toSorted(compareMemoryPaths);
}

/**
 * A phone's memory reads (its server session has no `filesystem:read`, Fable r1 change 3): the
 * launcher lists and reads the Bot folder's memory files itself, never through a link.
 */
async function phoneReads(target: MemoryTarget): Promise<{ readonly paths: ReadonlyArray<string>; readonly read: (path: string) => Promise<{ readonly ok: true; readonly value: { readonly contents: string; readonly truncated: boolean; readonly byteLength: number } } | { readonly ok: false }> }> {
  const control = launcherControlClient();
  if (control === null) throw new Error("no launcher");
  const listed = await control.memoryFiles(target.slug);
  if (!listed.ok) throw new Error(listed.error);
  const paths = listed.value.files.map((file) => file.path).filter((path) => memoryAccess(path) !== "hidden").toSorted(compareMemoryPaths);
  return {
    paths,
    read: async (path) => {
      const result = await control.memoryFile(target.slug, path);
      return result.ok ? { ok: true, value: { contents: result.value.contents, truncated: false, byteLength: result.value.size } } : { ok: false };
    },
  };
}

async function readAll(target: MemoryTarget, writes: ReadonlyMap<string, string>): Promise<MemorySnapshot> {
  const phone = isPhoneCredential() ? await phoneReads(target) : null;
  const paths = phone?.paths ?? (await listMemoryPaths(target));
  const files: Array<MemoryFile> = [];
  for (const path of paths) {
    const read = phone ? await phone.read(path) : await runCommand(t3.files.read, { environmentId: target.environmentId, workspaceRoot: target.workspaceRoot, path });
    if (!read.ok) continue; // gone between list and read, or not text
    files.push({
      path,
      access: memoryAccess(path),
      contents: read.value.contents,
      truncated: read.value.truncated,
      byteLength: read.value.byteLength,
      entries: parseMemoryEntries(path, read.value.contents),
    });
  }
  const observed = observeMemory(currentLedger(target), files.flatMap((file) => file.entries), { nowIso: new Date().toISOString(), writes });
  if (observed.changed) setLedger(target, observed.ledger);
  return { status: "ready", error: null, files, ledger: observed.ledger, readAt: Date.now() };
}

/**
 * Re-reads the Bot's memory (deduplicated while one read runs). `fresh`: a read that started
 * earlier may predate a write, so wait for it and read again.
 */
export function refreshMemory(target: MemoryTarget, writes: ReadonlyMap<string, string> = new Map(), options: { readonly fresh?: boolean } = {}): Promise<void> {
  const store = storeOf(target);
  if (store.inflight) return options.fresh ? store.inflight.then(() => refreshMemory(target, writes)) : store.inflight;
  store.inflight = readAll(target, writes)
    .then((snapshot) => publish(store, snapshot))
    .catch((error: unknown) => publish(store, { ...store.snapshot, status: store.snapshot.files.length > 0 ? "ready" : "error", error: errorText(error instanceof Error ? error.message : String(error)) }))
    .finally(() => {
      store.inflight = null;
    });
  return store.inflight;
}

/**
 * The Bot's memory, read on mount, when the tab regains focus, and when the chat shows the Bot
 * writing a memory file (`writes`, from the home chat's file changes). Reads go through the server
 * connection, so on a cold load they wait for it (as useBot's `useBotJson` does): a read before it
 * is up failed with "… is not connected" and stayed failed until a focus or Read again.
 */
export function useMemory(target: MemoryTarget | null, writes: ReadonlyMap<string, string>): MemorySnapshot {
  const store = target ? storeOf(target) : null;
  const snapshot = useSyncExternalStore(
    (listener) => {
      if (!store) return () => {};
      store.listeners.add(listener);
      return () => store.listeners.delete(listener);
    },
    () => store?.snapshot ?? EMPTY,
    () => store?.snapshot ?? EMPTY,
  );
  const latestWrite = [...writes.values()].toSorted().at(-1) ?? null;
  const connected = useConnectionState(target?.environmentId ?? null)?.ready === true || isPhoneCredential();
  useEffect(() => {
    if (!target || !store || !connected) return;
    // On mount (stale after 30 s) and whenever the Bot wrote memory since the last read.
    const stale = store.snapshot.status !== "ready" || Date.now() - store.snapshot.readAt > 30_000 || (latestWrite !== null && latestWrite !== store.lastWrite);
    store.lastWrite = latestWrite;
    if (stale) void refreshMemory(target, writes);
    const onFocus = () => void refreshMemory(target, writes);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
    // `writes` is read through latestWrite; target fields identify the Bot.
  }, [target?.environmentId, target?.workspaceRoot, target?.slug, latestWrite, connected]); // eslint-disable-line react-hooks/exhaustive-deps
  return snapshot;
}

export type { SaveOutcome } from "./memorySave";

const MISSING = /not found|no such file|enoent|does not exist/i;

/**
 * Launchers seen without the memory API (older than this bot-web), by environment, with when that
 * was seen. It is asked again after RECHECK_MS, so an upgraded launcher is picked up without a reload.
 */
const launchersWithoutMemory = new Map<string, number>();
const RECHECK_MS = 3 * 60_000;

/**
 * Reads and writes through the launcher's memory API (no symlink on the way, If-Match). A
 * launcher that predates it (its router answers "not found") hands the save to `fallback`.
 * A save decides once, at its first read, and keeps that path for its write.
 */
function launcherIo(control: ControlClient, target: MemoryTarget, fallback: Pick<SaveDeps, "read" | "write">): Pick<SaveDeps, "read" | "write"> {
  const seen = launchersWithoutMemory.get(target.environmentId);
  let old = seen !== undefined && Date.now() - seen < RECHECK_MS;
  return {
    read: async (file) => {
      if (old) return fallback.read(file);
      const result = await control.memoryFile(target.slug, file);
      if (result.ok) {
        launchersWithoutMemory.delete(target.environmentId);
        return { ok: true, contents: result.value.contents, truncated: false, revision: result.value.revision };
      }
      if (memoryApiMissing(result)) {
        launchersWithoutMemory.set(target.environmentId, Date.now());
        old = true;
        return fallback.read(file);
      }
      return { ok: false, missing: result.status === 404 && result.error === MISSING_MEMORY_FILE, error: errorText(result.error) };
    },
    write: async (file, contents, revision) => {
      if (old) return fallback.write(file, contents, revision);
      const result = await control.putMemoryFile(target.slug, file, contents, { ifMatch: revision });
      return result.ok ? { ok: true } : { ok: false, changed: result.status === 412 || result.status === 428, error: errorText(result.error) };
    },
  };
}

/** The fallback without a launcher token: T3, with every folder and the file re-listed right before each write. */
function t3Io(target: MemoryTarget): Pick<SaveDeps, "read" | "write"> {
  const ref = { environmentId: target.environmentId, workspaceRoot: target.workspaceRoot };
  const read = async (file: string): Promise<ReadResult> => {
    const result = await runCommand(t3.files.read, { ...ref, path: file });
    return result.ok
      ? { ok: true, contents: result.value.contents, truncated: result.value.truncated, revision: null }
      : { ok: false, missing: MISSING.test(result.error), error: errorText(result.error) };
  };
  return {
    read,
    write: async (file, contents) => {
      const refused = await guardT3Write(
        file,
        async (directory) => {
          const listed = await runCommand(t3.files.list, { ...ref, directory });
          return listed.ok ? listed.value.entries : null;
        },
        async (name) => {
          const found = await read(name);
          return found.ok || !found.missing;
        },
      );
      if (refused !== null) return { ok: false, changed: false, error: refused };
      const result = await runCommand(t3.files.write, { ...ref, path: file, contents });
      return result.ok ? { ok: true } : { ok: false, changed: false, error: errorText(result.error) };
    },
  };
}

/**
 * Saves one memory file conflict-safely (memorySave.ts) through the launcher when this browser has
 * its token (T3's write follows symlinks), else through guarded T3; then re-reads the Bot's memory.
 */
/**
 * Saves a memory file (launcher API, else T3 with its guard). A saved USER.md or MEMORY.md (which
 * CLAUDE.md imports, so a session loads them when it starts), or a note one of them imports, also
 * restarts the Bot's sessions, so its next turn reads the edit: `sessions` says how that went
 * (null: not a session-start file).
 */
export async function saveMemoryFile(
  target: MemoryTarget,
  path: string,
  loaded: string,
  mine: string,
  options: { readonly force?: boolean; readonly writes?: ReadonlyMap<string, string> } = {},
): Promise<SaveOutcome & { readonly sessions?: SessionRestartReport | null }> {
  const control = launcherControlClient(readLauncherControl(target.environmentId));
  const io = control ? launcherIo(control, target, t3Io(target)) : t3Io(target);
  const outcome = await saveMemory(
    { ...io, getLedger: () => currentLedger(target), setLedger: (ledger) => setLedger(target, ledger), nowIso: () => new Date().toISOString() },
    path,
    loaded,
    mine,
    options,
  );
  if (outcome.kind !== "saved") return outcome;
  await refreshMemory(target, options.writes, { fresh: true });
  // The notes MEMORY.md and USER.md import load at session start too: as read now, the saved file included.
  const files = new Map(storeOf(target).snapshot.files.map((file) => [file.path, file.contents] as const));
  files.set(path, outcome.contents);
  const atStart = sessionStartMemoryPaths((candidate) => files.get(candidate) ?? null);
  return { ...outcome, sessions: await restartSessionsForEdit(target.slug, path, target.environmentId, atStart) };
}
