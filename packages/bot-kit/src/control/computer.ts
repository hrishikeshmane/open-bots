/**
 * A Bot's computer (docs/hld/computer-use.md "Control API"; the launcher's computerApi.mjs): its own
 * browser's status, frames, Take over, screenshots, On/Off and Sign out, as the control client
 * returns them. Pure.
 */
export type ComputerController = "agent" | "you" | "unclaimed";

/** One audit row of what the Bot did in its browser (the host's, newest last). */
export interface ComputerStepRow {
  readonly ts: number | string | null;
  readonly tool: string | null;
  readonly site: string | null;
  /** "allowed", "asked", "refused"… as the host says. */
  readonly decision: string | null;
  /** "bot" or "you". */
  readonly by: string | null;
  readonly text: string | null;
  /** The tool call's id (Claude's tool_use id = the chat item's native id), when the host knows it. */
  readonly callId: string | null;
  /** The screenshot this step saved (`<callId>.jpg`), or null. */
  readonly shot: string | null;
}

/** An act the host is waiting on the owner for (a `preview_confirm`): never its token. */
export interface ComputerPendingAsk {
  readonly summary: string | null;
  readonly site: string | null;
  readonly method: string | null;
  readonly url: string | null;
  readonly issuedAt: number | string | null;
}

/** A file the Bot's browser downloaded, kept apart from the Bot until the owner saves it (newest first). */
export interface ComputerDownload {
  readonly id: string;
  /** The file's name as the host sanitized it (never a path). */
  readonly name: string;
  readonly url: string | null;
  readonly site: string | null;
  /** Bytes, when the host knows them. */
  readonly size: number | null;
  readonly state: "in_progress" | "done" | "failed" | "canceled";
  readonly at: number | string | null;
  /** Why it stopped, in the host's words ("Over 200 MB, so it was stopped."), or null. */
  readonly note: string | null;
  /** Where the owner saved it in the Bot's folder ("downloads/<name>"), once saved; null otherwise. */
  readonly saved: string | null;
}

/** One of the browser's tabs: the Bot's own, and any a page opened for the owner to see. */
export interface ComputerTab {
  readonly id: string;
  readonly url: string | null;
  readonly site: string | null;
  readonly title: string | null;
  /** The Bot's tab (it acts here only; it can't be closed). */
  readonly bot: boolean;
  /** The tab the frames show. */
  readonly viewing: boolean;
}

/**
 * What the owner can send besides T3's stream input: open an address, back, forward, reload (while
 * holding control), which tab to watch or close (`closeTab` while holding; never the Bot's tab), and
 * close the browser (any time: as its idle stop does; the Bot's next call opens it again).
 */
export type ComputerOwnerInput =
  | { readonly type: "navigate"; readonly url: string }
  | { readonly type: "back" }
  | { readonly type: "forward" }
  | { readonly type: "reload" }
  | { readonly type: "closeBrowser" }
  | { readonly type: "viewTab"; readonly tabId: string }
  | { readonly type: "closeTab"; readonly tabId: string };

/** The longest address the launcher takes. */
export const MAX_ADDRESS_LENGTH = 2048;

/** Why a Bot's browser can't start on this computer: the first part missing, and the next step, in one message. */
export interface ComputerUnready {
  /** "no_sandbox_tools", "no_browser", "no_driver", or one a newer launcher adds. */
  readonly code: string;
  readonly message: string;
  /** `no_browser` only: the browser's install, when this launcher can install it (null from an older one). */
  readonly install?: ComputerBrowserInstall | null;
}

export type ComputerBrowserInstallPhase = "idle" | "downloading" | "unpacking" | "ready" | "failed";

/** Installing the browser every Bot's computer runs (`POST /v1/computer/browser/install`). */
export interface ComputerBrowserInstall {
  readonly phase: ComputerBrowserInstallPhase;
  readonly receivedBytes: number;
  /** The download's size (null when the launcher doesn't say). */
  readonly totalBytes: number | null;
  /** While `failed`: what went wrong and the next step, each one sentence. */
  readonly failure: { readonly message: string; readonly next: string | null } | null;
}

const INSTALL_PHASES: ReadonlyArray<ComputerBrowserInstallPhase> = ["idle", "downloading", "unpacking", "ready", "failed"];

/** The launcher's install state, read defensively; null when it isn't one. */
export function normalizeBrowserInstall(raw: unknown): ComputerBrowserInstall | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  const phase = INSTALL_PHASES.find((value) => value === body.phase) ?? "idle";
  const failure = body.failure !== null && typeof body.failure === "object" ? (body.failure as Record<string, unknown>) : null;
  const total = typeof body.totalBytes === "number" && Number.isFinite(body.totalBytes) && body.totalBytes > 0 ? body.totalBytes : null;
  return {
    phase,
    receivedBytes: typeof body.receivedBytes === "number" && Number.isFinite(body.receivedBytes) && body.receivedBytes >= 0 ? body.receivedBytes : 0,
    totalBytes: total,
    failure: phase === "failed" && failure !== null && typeof failure.message === "string" ? { message: failure.message, next: typeof failure.next === "string" ? failure.next : null } : null,
  };
}

/** `GET /v1/bots/:bot/computer`. */
export interface ComputerInfo {
  /** The owner's On/Off for this Bot. */
  readonly enabled: boolean;
  /** When the owner turned it off (ISO), while it is off; null while on, or from a launcher that doesn't say. */
  readonly offSince: string | null;
  /** Its browser is open (it starts when the Bot first opens a page, and stops when idle). */
  readonly running: boolean;
  readonly url: string | null;
  /** The site, from the browser's own address (not the page's title). */
  readonly site: string | null;
  readonly title: string | null;
  readonly controller: ComputerController;
  /** Sites with cookies in the Bot's browser. */
  readonly signedIn: ReadonlyArray<string>;
  readonly pending: ReadonlyArray<ComputerPendingAsk>;
  readonly lastStepAt: number | string | null;
  readonly steps: ReadonlyArray<ComputerStepRow>;
  /** Files the browser downloaded (empty from an older launcher). */
  readonly downloads: ReadonlyArray<ComputerDownload>;
  /** The browser's tabs (empty from an older launcher: one tab, the Bot's). */
  readonly tabs: ReadonlyArray<ComputerTab>;
  /** While it isn't running: why it couldn't start here, or null (also from an older launcher). */
  readonly unready: ComputerUnready | null;
}

/** One frame of the screencast (`GET …/computer/frame`): JPEG bytes and what the headers said. */
export interface ComputerFrame {
  readonly seq: number;
  readonly width: number;
  readonly height: number;
  readonly controller: ComputerController;
  readonly jpeg: Uint8Array;
}

const record = (value: unknown): Record<string, unknown> => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);
/** A saved download's place in the Bot's folder: only `downloads/<name>`, never another path. */
const savedPath = (value: unknown): string | null => (typeof value === "string" && /^downloads\/[^/\\]+$/.test(value) && !value.includes("..") ? value : null);
const DOWNLOAD_STATES = new Set(["in_progress", "done", "failed", "canceled"]);
const stamp = (value: unknown): number | string | null => (typeof value === "number" || typeof value === "string" ? value : null);

export function controllerOf(value: unknown): ComputerController {
  return value === "agent" || value === "you" ? value : "unclaimed";
}

/** The launcher's answer, read defensively (an older or newer launcher). */
export function normalizeComputerInfo(raw: unknown): ComputerInfo {
  const body = record(raw);
  return {
    enabled: body.enabled === true,
    offSince: body.enabled === true ? null : str(body.offSince),
    running: body.running === true,
    url: str(body.url),
    site: str(body.site),
    title: str(body.title),
    controller: controllerOf(body.controller),
    signedIn: Array.isArray(body.signedIn) ? body.signedIn.filter((site): site is string => typeof site === "string") : [],
    pending: (Array.isArray(body.pending) ? body.pending : []).map((entry) => {
      const item = record(entry);
      return { summary: str(item.summary), site: str(item.site), method: str(item.method), url: str(item.url), issuedAt: stamp(item.issuedAt) };
    }),
    lastStepAt: stamp(body.lastStepAt),
    steps: (Array.isArray(body.steps) ? body.steps : []).map((entry) => {
      const item = record(entry);
      return { ts: stamp(item.ts), tool: str(item.tool), site: str(item.site), decision: str(item.decision), by: str(item.by), text: str(item.text), callId: str(item.callId), shot: str(item.shot) };
    }),
    downloads: (Array.isArray(body.downloads) ? body.downloads : []).flatMap((entry): ReadonlyArray<ComputerDownload> => {
      const item = record(entry);
      const id = str(item.id);
      const name = str(item.name);
      if (!id || !name) return [];
      const state = typeof item.state === "string" && DOWNLOAD_STATES.has(item.state) ? (item.state as ComputerDownload["state"]) : "failed";
      return [{ id, name, url: str(item.url), site: str(item.site), size: num(item.size), state, at: stamp(item.at), note: str(item.note), saved: savedPath(item.saved) }];
    }),
    unready: (() => {
      const item = record(body.unready);
      const code = str(item.code);
      const message = str(item.message);
      return code && message ? { code, message, install: code === "no_browser" ? normalizeBrowserInstall(item.install) : null } : null;
    })(),
    tabs: (Array.isArray(body.tabs) ? body.tabs : []).flatMap((entry): ReadonlyArray<ComputerTab> => {
      const item = record(entry);
      const id = str(item.id);
      if (!id) return [];
      return [{ id, url: str(item.url), site: str(item.site), title: str(item.title), bot: item.bot === true, viewing: item.viewing === true }];
    }),
  };
}

/** A frame from its response headers and bytes, or null when the headers don't read. */
export function frameFromHeaders(headers: { readonly get: (name: string) => string | null }, jpeg: Uint8Array): ComputerFrame | null {
  const seq = Number(headers.get("x-frame-seq"));
  const width = Number(headers.get("x-frame-width"));
  const height = Number(headers.get("x-frame-height"));
  if (!Number.isInteger(seq) || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return { seq, width, height, controller: controllerOf(headers.get("x-controller")), jpeg };
}
