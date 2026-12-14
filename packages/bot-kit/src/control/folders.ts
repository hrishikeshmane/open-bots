/** Bots on disk: the listing, stored state, folders, chats, memory files, files and Pages (`/v1/bots…`). */
import type { FileArea, FileEntry } from "../files/index.ts";
import { arrayOf, bool, bytes, decodeWith, int, literal, nullable, optional, shape, str, unknown } from "./decode.ts";
import type { ControlResult, Transport } from "./transport.ts";

/** One of a Bot's Pages (GET /v1/bots/:bot/pages, launcher control/pages.mjs): the latest html_render page with this title. */
export interface PageEntry {
  /** T3's attachment id of the page. */
  readonly id: string;
  readonly title: string;
  /** The chat that rendered it. */
  readonly threadId: string;
  readonly updatedAt: string | null;
  /** How many pages with this title the Bot's newest chats hold. */
  readonly versions: number;
}

export interface BotFolderEntry {
  readonly botId: string;
  /** `<root>/<botId>` is a plain directory holding a regular-file bot.json. */
  readonly folder: boolean;
  /** The stored BotState, undecoded (never read from the Bot folder). */
  readonly state: unknown | null;
  /** Why `state` is null although something is there (a broken stored file, an ignored `.openbots/state.json`). */
  readonly problem: string | null;
  /** The stored state's revision, for `putBotState(…, { ifMatch })`. */
  readonly revision: string | null;
  /**
   * The Bot's delete started (and its folder is still there): once the server has no project for
   * it, what is left is the folder and the launcher's records, and bot-web finishes the delete.
   */
  readonly deleting?: boolean;
}

/** What deleting a Bot folder would remove, and whether it may be (`GET /v1/bots/:botId/folder`). */
export interface BotFolderInfo {
  readonly exists: boolean;
  /** Holds a regular bot.json. */
  readonly bot: boolean;
  /** Created by this API for a Bot that was never saved (a failed create may remove it). */
  readonly createdHere: boolean;
  readonly entries: number;
  readonly bytes: number;
  /** Every `.git` inside: the folder is not deleted while there is one. */
  readonly checkouts: ReadonlyArray<string>;
  /** Subfolders or files the launcher may not read: the folder is not deleted while there are any. Older launchers omit it. */
  readonly unreadable?: ReadonlyArray<string>;
  readonly truncated: boolean;
  /**
   * The Bot's conversation outside the folder, which the delete removes with it: Claude's
   * transcripts of its sessions (`sessions`, `files`: transcript dirs and per-session files),
   * Codex's session logs (`codexSessions`) and T3's logs of its threads (`providerLogs`), `bytes`
   * in all; `kept`: what would stay, and why.
   * Null when the launcher couldn't list it; older launchers omit it.
   */
  readonly transcripts?: BotTranscriptsInfo | null;
}

export interface BotTranscriptsInfo {
  readonly sessions: number;
  readonly files: number;
  readonly providerLogs: number;
  /** Codex's session logs (rollouts) of sessions that ran in the folder; older launchers omit it. */
  readonly codexSessions?: number;
  readonly bytes: number;
  readonly kept: ReadonlyArray<string>;
}

/** What a folder delete removed outside the folder (launcher transcripts.mjs); `kept`: what it couldn't, and why. */
export interface BotTranscriptsRemoval {
  readonly sessions: number;
  readonly removed: number;
  readonly providerLogs: number;
  /** Codex's session logs removed; older launchers omit it. */
  readonly codexSessions?: number;
  readonly bytes: number;
  readonly kept: ReadonlyArray<string>;
}

export interface BotsListing {
  /** Where Bot folders live: bot-web creates `<root>/<slug>`. */
  readonly root: string;
  /** `root` as configured and resolved (a symlinked home has two spellings). */
  readonly roots: ReadonlyArray<string>;
  /** Every name directly under `root`, every stored botId and every connector botId: a new slug must avoid these. */
  readonly taken: ReadonlyArray<string>;
  readonly bots: ReadonlyArray<BotFolderEntry>;
  /** This install's salt for known-destination ids (64 hex), made once by the launcher; absent from an older one. */
  readonly destinationSalt?: string;
}

/**
 * The 404 error of a missing memory file. A launcher that predates the memory API answers its
 * routes with the router's plain "not found" instead (`memoryApiMissing`).
 */
export const MISSING_MEMORY_FILE = "no such memory file";

/**
 * A memory-file call's 404 came from the router: this launcher has no memory API (older than
 * this client). The memory handlers never answer "not found" themselves.
 */
export const memoryApiMissing = (result: { readonly ok: false; readonly status: number; readonly error: string }) => result.status === 404 && result.error === "not found";

/** A memory file as the control API read it (`GET /v1/bots/:botId/memory/<path>`). */
export interface MemoryFileRead {
  readonly path: string;
  readonly contents: string;
  readonly size: number;
  /** For `putMemoryFile(…, { ifMatch })`. */
  readonly revision: string;
}

export interface MemoryFileWrite {
  readonly path: string;
  readonly size: number;
  readonly revision: string;
}

/** A card, by its ids (the launcher reads it from T3 itself). */

/** A picked file's name as one path segment (the launcher makes the real name): never a separator or a dot segment. */
export function uploadSegment(name: string): string {
  const plain = name.replace(/[/\\\u0000]/gu, "-").trim();
  return plain === "" || plain === "." || plain === ".." ? "file" : plain;
}

// ---------------------------------------------------------------- decoders (Transport.decoded)

const isTranscriptsInfo = shape<BotTranscriptsInfo>()({ sessions: int, files: int, providerLogs: int, codexSessions: optional(int), bytes: int, kept: arrayOf(str) });
const isTranscriptsRemoval = shape<BotTranscriptsRemoval>()({ sessions: int, removed: int, providerLogs: int, codexSessions: optional(int), bytes: int, kept: arrayOf(str) });
const isBotFolderEntry = shape<BotFolderEntry>()({ botId: str, folder: bool, state: unknown, problem: nullable(str), revision: nullable(str), deleting: optional(bool) });
const isFileEntry = shape<FileEntry>()({ name: str, path: str, size: int, modifiedAt: str, mime: str });
const isPageEntry = shape<PageEntry>()({ id: str, title: str, threadId: str, updatedAt: nullable(str), versions: int });
const deleted = decodeWith(shape<{ readonly deleted: boolean }>()({ deleted: bool }));

const folders = {
  listing: decodeWith(shape<BotsListing>()({ root: str, roots: arrayOf(str), taken: arrayOf(str), bots: arrayOf(isBotFolderEntry), destinationSalt: optional(str) })),
  created: decodeWith(shape<{ readonly created: true; readonly path: string; readonly leftovers?: BotTranscriptsRemoval }>()({ created: literal(true), path: str, leftovers: optional(isTranscriptsRemoval) })),
  info: decodeWith(
    shape<BotFolderInfo>()({
      exists: bool,
      bot: bool,
      createdHere: bool,
      entries: int,
      bytes: int,
      checkouts: arrayOf(str),
      unreadable: optional(arrayOf(str)),
      truncated: bool,
      transcripts: optional(nullable(isTranscriptsInfo)),
    }),
  ),
  removed: decodeWith(shape<{ readonly deleted: boolean; readonly transcripts?: BotTranscriptsRemoval }>()({ deleted: bool, transcripts: optional(isTranscriptsRemoval) })),
  captured: decodeWith(shape<{ readonly threads: number }>()({ threads: int })),
  repaired: decodeWith(shape<{ readonly repaired: ReadonlyArray<string>; readonly restarted: string }>()({ repaired: arrayOf(str), restarted: str })),
  chatDeleted: decodeWith(shape<{ readonly deleted: boolean; readonly transcripts: BotTranscriptsRemoval }>()({ deleted: bool, transcripts: isTranscriptsRemoval })),
  spec: decodeWith(shape<{ readonly contents: string }>()({ contents: str })),
  memoryFiles: decodeWith(
    shape<{ readonly files: ReadonlyArray<{ readonly path: string; readonly size: number }> }>()({ files: arrayOf(shape<{ readonly path: string; readonly size: number }>()({ path: str, size: int })) }),
  ),
  memoryFile: decodeWith(shape<MemoryFileRead>()({ path: str, contents: str, size: int, revision: str })),
  memoryWrite: decodeWith(shape<MemoryFileWrite>()({ path: str, size: int, revision: str })),
  file: decodeWith(isFileEntry),
  files: decodeWith(shape<{ readonly files: ReadonlyArray<FileEntry>; readonly truncated?: boolean }>()({ files: arrayOf(isFileEntry), truncated: optional(bool) })),
  pages: decodeWith(shape<{ readonly pages: ReadonlyArray<PageEntry> }>()({ pages: arrayOf(isPageEntry) })),
  pageView: decodeWith(shape<{ readonly path: string }>()({ path: str })),
  upload: decodeWith(shape<{ readonly removed: string }>()({ removed: str })),
};

/** The control client's calls for this area (`makeControlClient` composes them). */
export function foldersCalls({ base, segment, call, decoded }: Transport) {
  return {
    /** Every Bot (stored state and/or folder) and the names a new slug must avoid. */
    listBots: () => decoded(call("GET", "/v1/bots"), folders.listing),
    /** The stored BotState (404 when there is none), with its revision as `etag`; botId is the Bot's local slug. */
    botState: (botId: string) => call("GET", `/v1/bots/${segment(botId)}/state`),
    /**
     * Stores an encoded BotState (its `slug` must equal botId); returns what was stored, with the
     * new revision as `etag`. A stored state is only replaced over the revision it was read at:
     * `ifMatch` (412 when it changed since, 428 without one). `create`: only when there is no
     * stored state yet (412 for an `ifMatch` then: nothing to match).
     */
    putBotState: (botId: string, state: unknown, conditions: { readonly ifMatch?: string | null; readonly create?: boolean } = {}) =>
      call("PUT", `/v1/bots/${segment(botId)}/state`, { json: state }, {
        ...(conditions.ifMatch ? { "if-match": conditions.ifMatch.startsWith('"') ? conditions.ifMatch : `"${conditions.ifMatch}"` } : {}),
        ...(conditions.create ? { "if-none-match": "*" } : {}),
      }),
    /** Removes the stored state. */
    removeBotState: (botId: string) => decoded(call("DELETE", `/v1/bots/${segment(botId)}/state`), deleted),
    /**
     * Creates `<root>/<botId>` exclusively (409 when the name is in use) for a new Bot, after
     * removing an earlier Bot's Claude transcripts filed under that path (`leftovers`). 409 with
     * `code: "transcripts_kept"` (and nothing created) when some of them can't be removed: the new
     * Bot would see them (another folder's sessions that Claude names alike, a symlink…).
     */
    createBotFolder: (botId: string) =>
      decoded(call("POST", `/v1/bots/${segment(botId)}/folder`, { json: {} }), folders.created),
    /** What deleting `<root>/<botId>` would remove (git checkouts inside block it). */
    botFolder: (botId: string) => decoded(call("GET", `/v1/bots/${segment(botId)}/folder`), folders.info),
    /**
     * Deletes `<root>/<botId>`: a plain folder with a bot.json (or made here for a create that
     * failed), no .git anywhere; then, with no folder left there, Claude's transcripts of its
     * sessions and T3's logs of the threads its stored state names (`transcripts`; older
     * launchers omit it). Call it before removing the state.
     */
    removeBotFolder: (botId: string) => decoded(call("DELETE", `/v1/bots/${segment(botId)}/folder`), folders.removed),
    /**
     * Deletes one of the Bot's side chats (docs/hld/side-chats.md): the launcher reads the thread
     * from the server (it must be in the Bot's folder, and not its home chat or an earlier one),
     * deletes it, then removes its sessions' transcripts and its log (`transcripts`).
     */
    /**
     * Right before a Bot's delete: the launcher lists every thread of its project from the server
     * (side chats, routines' fresh-chat runs, archived ones) for the folder delete to sweep.
     */
    captureBotChats: (botId: string) => decoded(call("POST", `/v1/bots/${segment(botId)}/chats/capture`, { json: {} }), folders.captured),
    /**
     * Before a send to a Claude Bot's chat whose last Claude run failed (CP-05): an empty transcript
     * for each native session T3 would resume that Claude never saved, so T3 starts a fresh one.
     */
    repairClaudeSession: (botId: string, threadId: string) => decoded(call("POST", `/v1/bots/${segment(botId)}/chats/${segment(threadId)}/claude-session`, { json: {} }), folders.repaired),
    deleteBotChat: (botId: string, threadId: string) =>
      decoded(call("DELETE", `/v1/bots/${segment(botId)}/chats/${segment(threadId)}`), folders.chatDeleted),
    /**
     * A memory file of the Bot's folder (`MEMORY.md`, `memory/…/<name>.md`), never through a
     * symlink: its contents and revision (404 when missing, 403 when a link is on the way).
     */
    /** The Bot's bot.json as the launcher reads it (a phone's server session can't read files). */
    botSpec: (botId: string) => decoded(call("GET", `/v1/bots/${segment(botId)}/spec`), folders.spec),
    /** The Bot's memory files (MEMORY.md, USER.md, memory/**.md), for a phone. */
    memoryFiles: (botId: string) => decoded(call("GET", `/v1/bots/${segment(botId)}/memory`), folders.memoryFiles),
    memoryFile: (botId: string, file: string) => decoded(call("GET", `/v1/bots/${segment(botId)}/memory/${file.split("/").map(segment).join("/")}`), folders.memoryFile),
    /**
     * Writes a memory file atomically. Over an existing file it needs the `ifMatch` revision it
     * was read at (412 when it changed since, 428 without); a new file takes none.
     */
    putMemoryFile: (botId: string, file: string, contents: string, conditions: { readonly ifMatch?: string | null } = {}) =>
      decoded(
        call("PUT", `/v1/bots/${segment(botId)}/memory/${file.split("/").map(segment).join("/")}`, { json: { contents } }, {
          ...(conditions.ifMatch ? { "if-match": conditions.ifMatch.startsWith('"') ? conditions.ifMatch : `"${conditions.ifMatch}"` } : {}),
        }),
        folders.memoryWrite,
      ),
    /**
     * PUT /v1/bots/:botId/files/inbox/:name: one upload (25 MB at most) into the Bot's inbox/. The
     * launcher makes the name (a taken one gets " (2)") and answers the entry; 413 `inbox_full`.
     */
    uploadFile: (botId: string, name: string, bytes: Uint8Array) =>
      decoded(call("PUT", `/v1/bots/${segment(botId)}/files/inbox/${segment(uploadSegment(name))}`, { bytes }), folders.file),
    /**
     * GET /v1/bots/:botId/files/inbox|out: newest first, at most 500 under one work budget
     * (`truncated`: there is more). `paths` (at most 50, `out/…` or `inbox/…`): just those files.
     */
    listFiles: (botId: string, area: FileArea, options: { readonly paths?: ReadonlyArray<string> } = {}) =>
      decoded(
        call("GET", `/v1/bots/${segment(botId)}/files/${area}${options.paths && options.paths.length > 0 ? `?${options.paths.map((path) => `path=${encodeURIComponent(path)}`).join("&")}` : ""}`),
        folders.files,
      ),
    /** GET /v1/bots/:botId/files/<path>: the bytes and the type the launcher sniffed (`mime`). */
    downloadFile: (botId: string, path: string) => decoded(call("GET", `/v1/bots/${segment(botId)}/files/${path.split("/").map(segment).join("/")}`), bytes),
    /** A Bot's Pages: the latest per title, and a short-lived link that shows one with no network. */
    pages: {
      list: (botId: string) => decoded(call("GET", `/v1/bots/${segment(botId)}/pages`), folders.pages),
      viewUrl: async (botId: string, pageId: string): Promise<ControlResult<string>> => {
        const result = await decoded(call("POST", `/v1/bots/${segment(botId)}/pages/${segment(pageId)}/view`, { json: {} }), folders.pageView);
        if (!result.ok) return result;
        return result.value.path.startsWith("/v1/page-view/") ? { ok: true, value: `${base}${result.value.path}` } : { ok: false, status: 502, error: "The launcher's page link didn't read." };
      },
    },
    /** DELETE /v1/bots/:botId/files/inbox/:name. */
    removeUpload: (botId: string, name: string) => decoded(call("DELETE", `/v1/bots/${segment(botId)}/files/inbox/${segment(name)}`), folders.upload),
  };
}
