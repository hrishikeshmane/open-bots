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

  async function failure(response: Response, method: string, path: string): Promise<Extract<ControlResult<never>, { ok: false }>> {
    const type = response.headers.get("content-type") ?? "";
    const body = type.includes("json") ? ((await response.json().catch(() => null)) as { error?: string; code?: string; reason?: string; detail?: unknown } | null) : null;
    return {
      ok: false,
      status: response.status,
      error: body?.error ?? `${method} ${path} failed (${response.status})`,
      ...(typeof body?.code === "string" ? { code: body.code } : {}),
      ...(typeof body?.reason === "string" ? { reason: body.reason } : {}),
      ...(body?.detail !== null && typeof body?.detail === "object" && !Array.isArray(body.detail) ? { detail: body.detail as Record<string, unknown> } : {}),
    };
  }

  async function call<A>(
    method: string,
    path: string,
    body?: { json: unknown } | { bytes: Uint8Array },
    extraHeaders: Readonly<Record<string, string>> = {},
  ): Promise<ControlResult<A>> {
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
        ...(payload === undefined ? {} : { body: payload as NonNullable<RequestInit["body"]> }),
      });
    } catch {
      // Nothing answered (offline, the computer asleep, the launcher stopped). Never the fetch's own
      // text ("TypeError: Failed to fetch"): it says nothing a person can act on (QA pass 2, B6).
      return { ok: false, status: 0, error: "Can't reach your computer right now.", code: "unreachable" };
    }
    const type = response.headers.get("content-type") ?? "";
    if (!response.ok) return failure(response, method, path);
    if (type.includes("json")) return { ok: true, value: (await response.json()) as A, etag: response.headers.get("etag") };
    return { ok: true, value: new Uint8Array(await response.arrayBuffer()) as A, mime: response.headers.get("x-openbots-mime") };
  }

  const mapped = async <A>(pending: Promise<ControlResult<unknown>>, normalize: (raw: unknown) => A): Promise<ControlResult<A>> => {
    const result = await pending;
    return result.ok ? { ok: true, value: normalize(result.value) } : result;
  };

  return { base, token, doFetch, segment, call, failure, mapped };
}

export type Transport = ReturnType<typeof makeTransport>;
