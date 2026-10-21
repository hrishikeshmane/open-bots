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

/** `GET /v1/bots/:bot/computer`. */
export interface ComputerInfo {
  /** The owner's On/Off for this Bot. */
  readonly enabled: boolean;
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
const stamp = (value: unknown): number | string | null => (typeof value === "number" || typeof value === "string" ? value : null);

export function controllerOf(value: unknown): ComputerController {
  return value === "agent" || value === "you" ? value : "unclaimed";
}

/** The launcher's answer, read defensively (an older or newer launcher). */
export function normalizeComputerInfo(raw: unknown): ComputerInfo {
  const body = record(raw);
  return {
    enabled: body.enabled === true,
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
