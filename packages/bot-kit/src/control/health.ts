/** `GET /v1/health`, any GET path's raw answer, and the launcher's event stream. */
import { record, text } from "./shape.ts";
import type { ControlResult, Transport } from "./transport.ts";

export const CONTROL_API_VERSION = 1 as const;

export interface ControlHealth {
  readonly ok: true;
  /** The launcher's control API version (CONTROL_API_VERSION today); 0 when its answer has none. */
  readonly api: number;
  readonly launcher: string;
  readonly t3Version: string | null;
  readonly dev: boolean;
  /** When the supervisor last started T3 (ISO); null or absent when not known (older launchers). */
  readonly t3StartedAt?: string | null;
  /**
   * The launcher's last word as it stops: "restart" when `openbots restart` will start it again,
   * "stop" otherwise (ISO `at`); null while it runs, absent from older launchers.
   */
  readonly stopping?: { readonly for: "restart" | "stop"; readonly at: string } | null;
  /**
   * The disk holding the server's data: "full" (messages and changes can't be saved), "almost-full",
   * or null (room, or not known). Absent from older launchers.
   */
  readonly disk?: "full" | "almost-full" | null;
}

/**
 * `GET /v1/health` decoded: every client reads it first and on every reconnect, so a launcher one
 * version off (a phone, a second computer, a window left open across an update) or anything else
 * answering on the port gives fields of the right types, never a shape the UI trips over. A field
 * of the wrong type reads as absent; `stopping` is kept only whole.
 */
export function normalizeControlHealth(raw: unknown): ControlHealth {
  const health = record(raw);
  const stopping = record(health.stopping);
  const startedAt = typeof health.t3StartedAt === "string" && !Number.isNaN(Date.parse(health.t3StartedAt)) ? health.t3StartedAt : null;
  return {
    ok: true,
    api: typeof health.api === "number" && Number.isInteger(health.api) ? health.api : 0,
    launcher: text(health.launcher),
    t3Version: typeof health.t3Version === "string" ? health.t3Version : null,
    dev: health.dev === true,
    t3StartedAt: startedAt,
    stopping: (stopping.for === "restart" || stopping.for === "stop") && typeof stopping.at === "string" ? { for: stopping.for, at: stopping.at } : null,
    disk: health.disk === "full" || health.disk === "almost-full" ? health.disk : null,
  };
}

/** The control client's calls for this area (`makeControlClient` composes them). */
export function healthCalls({ base, token, doFetch, call, failure, mapped }: Transport) {
  return {
    health: () => mapped(call("GET", "/v1/health"), normalizeControlHealth),
    /** Any GET path's raw answer (a watched topic read without the stream: bot-web `launcherEvents`). */
    read: (path: string) => call("GET", path),
    /** `GET /v1/stream?topic=…`: the launcher's event stream (docs/design/launcher-events.md), its body to read. */
    stream: async (topics: ReadonlyArray<string>, init: { readonly signal: AbortSignal }): Promise<ControlResult<NonNullable<Response["body"]>>> => {
      const path = `/v1/stream?${topics.map((topic) => `topic=${encodeURIComponent(topic)}`).join("&")}`;
      let response: Response;
      try {
        response = await doFetch(`${base}${path}`, { method: "GET", headers: { authorization: `Bearer ${token}`, accept: "text/event-stream" }, cache: "no-store", signal: init.signal });
      } catch {
        return { ok: false, status: 0, error: "Can't reach your computer right now.", code: "unreachable" };
      }
      if (!response.ok) return failure(response);
      return response.body === null ? { ok: false, status: 502, error: "Couldn't read what your computer sent." } : { ok: true, value: response.body };
    },
  };
}
