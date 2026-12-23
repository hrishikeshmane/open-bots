/** The control client's transport: one request with the bearer, its answer as a `ControlResult`. */

export type ControlResult<A> =
  | {
      readonly ok: true;
      readonly value: A;
      readonly etag?: string | null;
      /** A download's type as the launcher sniffed it from the bytes (`X-OpenBots-Mime`). */
      readonly mime?: string | null;
    }
  | {
      readonly ok: false;
      readonly status: number;
      readonly error: string;
      /** A machine-readable reason, e.g. `sandbox_required` (a grant that acts while Bash runs unsandboxed). */
      readonly code?: string;
      /** Which refusal of that code, when the launcher says (push: `metadata`, `launcher_port`, `loopback`…). */
      readonly reason?: string;
      /** What was done before the refusal, when the launcher says (Remove's `{ app, bots, failed }`). */
      readonly detail?: Readonly<Record<string, unknown>>;
    };

/**
 * A refusal with no words of its own (a proxy's error page in front of a stopped launcher, another
 * program on the port): what happened and what to do, never the request's method and route.
 */
export function unworded(status: number): string {
  return status >= 500 ? `Your computer answered with an error (${status}). Try again in a moment.` : `Your computer refused this (${status}). Reload the page, then try again.`;
}

/** What a client sees when the launcher's answer is not the shape its route promises (or not JSON at all). */
export const UNREADABLE: Extract<ControlResult<never>, { ok: false }> = Object.freeze({ ok: false, status: 502, error: "Couldn't read what your computer sent." });

export interface ControlClientOptions {
  /** e.g. http://127.0.0.1:4779 */
  readonly url: string;
  readonly token: string;
  readonly fetch?: typeof globalThis.fetch;
}

/** One control API connection: the base URL, the bearer, and `call`, which every area's calls go through (`doFetch`: index.ts makes it). */
export function makeTransport(options: ControlClientOptions, doFetch: (input: string, init?: RequestInit) => Promise<Response>) {
  const base = options.url.replace(/\/+$/, "");
  const token = options.token;
  const segment = (value: string) => encodeURIComponent(value);

  async function failure(response: Response): Promise<Extract<ControlResult<never>, { ok: false }>> {
    const type = response.headers.get("content-type") ?? "";
    const body = type.includes("json") ? ((await response.json().catch(() => null)) as { error?: string; code?: string; reason?: string; detail?: unknown } | null) : null;
    return {
      ok: false,
      status: response.status,
      error: body?.error ?? unworded(response.status),
      ...(typeof body?.code === "string" ? { code: body.code } : {}),
      ...(typeof body?.reason === "string" ? { reason: body.reason } : {}),
      ...(body?.detail !== null && typeof body?.detail === "object" && !Array.isArray(body.detail) ? { detail: body.detail as Record<string, unknown> } : {}),
    };
  }

  /**
   * One request; its answer undecoded (`unknown`: JSON, or the bytes of a download). A route hands
   * it to `decoded` (or `mapped`, for a normalizer that fills defaults) before a caller sees it.
   */
  async function call(
    method: string,
    path: string,
    body?: { json: unknown } | { bytes: Uint8Array },
    extraHeaders: Readonly<Record<string, string>> = {},
    /** Hangs up: the launcher sees its caller gone, and this answers as when nothing did. */
    signal?: AbortSignal,
  ): Promise<ControlResult<unknown>> {
    const headers: Record<string, string> = { authorization: `Bearer ${options.token}`, ...extraHeaders };
    let payload: string | Uint8Array | undefined;
    if (body && "json" in body) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body.json);
    } else if (body) {
      headers["content-type"] = "application/octet-stream";
      payload = body.bytes;
    }
    let response: Response;
    try {
      response = await doFetch(`${base}${path}`, {
        method,
        headers,
        ...(signal === undefined ? {} : { signal }),
        ...(payload === undefined ? {} : { body: payload as NonNullable<RequestInit["body"]> }),
      });
    } catch {
      // Nothing answered (offline, the computer asleep, the launcher stopped). Never the fetch's own
      // text ("TypeError: Failed to fetch"): it says nothing a person can act on (QA pass 2, B6).
      return { ok: false, status: 0, error: "Can't reach your computer right now.", code: "unreachable" };
    }
    const type = response.headers.get("content-type") ?? "";
    if (!response.ok) return failure(response);
    if (type.includes("json")) {
      // A body that is not JSON (cut off, or something else on the port) is the same refusal as a wrong shape.
      const value: unknown = await response.json().catch(() => UNREADABLE);
      return value === UNREADABLE ? UNREADABLE : { ok: true, value, etag: response.headers.get("etag") };
    }
    return { ok: true, value: new Uint8Array(await response.arrayBuffer()), mime: response.headers.get("x-openbots-mime") };
  }

  const mapped = async <A>(pending: Promise<ControlResult<unknown>>, normalize: (raw: unknown) => A): Promise<ControlResult<A>> => {
    const result = await pending;
    return result.ok ? { ok: true, value: normalize(result.value) } : result;
  };

  /** The answer checked by `decode` (the value, or null when its shape is wrong: the 502 refusal); its `etag` and `mime` kept. */
  const decoded = async <A>(pending: Promise<ControlResult<unknown>>, decode: (raw: unknown) => A | null): Promise<ControlResult<A>> => {
    const result = await pending;
    if (!result.ok) return result;
    const value = decode(result.value);
    return value === null ? UNREADABLE : { ...result, value };
  };

  return { base, token, doFetch, segment, call, failure, mapped, decoded };
}

export type Transport = ReturnType<typeof makeTransport>;
